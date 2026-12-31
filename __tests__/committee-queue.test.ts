import {beforeAll,afterAll,beforeEach,it,expect,vi} from 'vitest';
import {MongoMemoryServer} from 'mongodb-memory-server-core';
import {MongoClient,type Db} from 'mongodb';
vi.mock('server-only',()=>({}));
import {createDecisionService} from '@/lib/services/investment-decisions';
import {createCommitteeService} from '@/lib/services/decision-committee';
import {createCommitteeWorker,type CommitteeRow} from '@/lib/services/decision-committee-worker';
import type {runDecisionCommittee} from '@/lib/services/decision-codex';
import {COMMITTEE_DEADLINE_MS} from '@/lib/decision-committee';
let m:MongoMemoryServer,c:MongoClient,db:Db,t:Date;
const config={url:'ws://100.64.0.1:4500',token:'x'.repeat(40),cwd:'/fixture',owner:'a'};
const output={bull:{summary:'fixture',claims:[],risks:[],whatChangesView:[]},base:{summary:'fixture',claims:[],risks:[],whatChangesView:[]},bear:{summary:'fixture',claims:[],risks:[],whatChangesView:[]},chair:{conclusion:'fixture',bias:'neutral' as const,claims:[],disagreements:[],nextChecks:[],suggestedThesis:'fixture'},models:['fixture']};
beforeAll(async()=>{m=await MongoMemoryServer.create();c=new MongoClient(m.getUri());await c.connect();db=c.db('committee_queue');},30000);
afterAll(async()=>{await c?.close();await m?.stop();});
beforeEach(async()=>{await db.dropDatabase();t=new Date('2026-12-31T01:00:00Z');});
const now=()=>t;
async function fixture(symbol:string){const svc=createDecisionService(db,now);const r=await svc.create('a',symbol);return r;}
it('accepts five symbols and deduplicates ten concurrent same-revision submissions; FIFO and two slots across independent workers',async()=>{
    const seen:string[]=[],release:Array<()=>void>=[];let active=0,peak=0;
    const runner=vi.fn(async(_cfg,input,_stage,_seat,cp)=>{await cp?.dispatch?.('research');seen.push(input.symbol);active++;peak=Math.max(peak,active);await new Promise<void>(resolve=>release.push(resolve));active--;await cp?.settled?.('research');return output;}) as unknown as typeof runDecisionCommittee;
    const svc=createCommitteeService(db,config,runner,now);const a=await fixture('AMZN');
    const duplicate=await Promise.all(Array.from({length:10},()=>svc.start('a',a)));expect(new Set(duplicate.map(j=>j.id)).size).toBe(1);
    const symbols=['V','AMAT','MSFT','NVDA'];for(const symbol of symbols){t=new Date(t.getTime()+1000);await svc.start('a',await fixture(symbol));}
    expect((await svc.view('a',a.id)).queue?.map(j=>j.symbol)).toEqual(['AMZN',...symbols]);
    const workers=Array.from({length:4},()=>createCommitteeWorker(db,config,runner,now,2));
    const work=workers.map(w=>w.runNext());await vi.waitFor(()=>expect(release.length).toBe(2));expect(peak).toBe(2);expect(new Set(seen)).toEqual(new Set(['AMZN','V']));
    release.splice(0).forEach(r=>r());await Promise.all(work);expect(await db.collection('investment_committee_runs').countDocuments({status:'complete'})).toBe(2);
    const next=workers[0].runNext();await vi.waitFor(()=>expect(release.length).toBe(1));expect(seen.at(-1)).toBe('AMAT');release.pop()!();await next;
});
it('cancels queued jobs, rejects another owner, and supersedes stale versions before dispatch',async()=>{
    const runner=vi.fn(async()=>output) as unknown as typeof runDecisionCommittee;
    const svc=createCommitteeService(db,config,runner,now);const a=await fixture('V');const b=await fixture('AMAT');
    const j=await svc.start('a',a),k=await svc.start('a',b);
    await expect(svc.cancel('b',a.id,j.id)).rejects.toMatchObject({code:'committee_not_configured'});
    expect((await svc.cancel('a',a.id,j.id)).status).toBe('cancelled');
    await createDecisionService(db,now).save('a',b.id,b.revision,{...b.draft,thesis:'new version'});
    expect(await svc.runNext()).toBe(false);expect(runner).not.toHaveBeenCalled();
    expect((await svc.view('a',b.id)).runs.find(x=>x.id===k.id)).toMatchObject({status:'cancelled',error:'superseded'});
});
it('expired unbound reservation and un-dispatched stale claim are recovered without losing the task',async()=>{
    const runner=vi.fn(async()=>output) as unknown as typeof runDecisionCommittee;
    const svc=createCommitteeService(db,config,runner,now);const a=await fixture('V'),j=await svc.start('a',a);
    const jobs=db.collection<CommitteeRow>('investment_committee_runs');
    await jobs.updateOne({_id:j.id},{$set:{status:'running',stage:'preparing',workerToken:'orphan',slotEpoch:1,slotId:'committee-slot:0',deadline:new Date(t.getTime()+COMMITTEE_DEADLINE_MS),workerLeaseUntil:t}});
    await db.collection('investment_committee_leases').updateOne({_id:'committee-slot:0' as never},{$set:{reservationId:'orphan',epoch:1,jobId:null,until:t}});
    t=new Date(t.getTime()+1000);expect(await svc.runNext()).toBe(true);
    expect(runner).toHaveBeenCalledTimes(1);expect((await svc.view('a',a.id)).runs[0].status).toBe('complete');
});
it('classified safe rate-limit rejection defers, preserves completed checkpoints, and does not retry before notBefore',async()=>{
    let calls=0;
    const runner=vi.fn(async(_cfg,_input,_stage,_seat,cp)=>{calls++;await cp?.dispatch?.('research');await cp?.settled?.('research');if(calls===1)throw Error('codex_rate_limited');return output;}) as unknown as typeof runDecisionCommittee;
    const svc=createCommitteeService(db,config,runner,now);const a=await fixture('V'),j=await svc.start('a',a);
    await svc.runNext();expect((await svc.view('a',a.id)).runs[0]).toMatchObject({id:j.id,status:'queued',waitingReason:'codex_rate_limited'});
    expect(await svc.runNext()).toBe(false);expect(calls).toBe(1);t=new Date(t.getTime()+62_000);await svc.runNext();expect(calls).toBe(2);expect((await svc.view('a',a.id)).runs[0].status).toBe('complete');
});
it('fences a stale worker after dispatch and blocks fresh-submission bypass of unknown retry',async()=>{
    let resume:()=>void;
    const runner=vi.fn(async(_cfg,_input,_stage,_seat,cp)=>{await cp?.dispatch?.('research');await new Promise<void>(r=>{resume=r;});await cp?.settled?.('research');return output;}) as unknown as typeof runDecisionCommittee;
    const svc=createCommitteeService(db,config,runner,now);const a=await fixture('V'),job=await svc.start('a',a);
    const work=svc.runNext();await vi.waitFor(()=>expect(resume).toBeTypeOf('function'));
    t=new Date(t.getTime()+91_000);
    const other=createCommitteeWorker(db,config,runner,now,1);await other.recover();
    expect((await svc.view('a',a.id)).runs[0]).toMatchObject({status:'failed',unknownDispatch:true});
    await expect(svc.start('a',a)).rejects.toMatchObject({code:'committee_unknown_dispatch'});
    await expect(svc.retry('a',a,job.id,true)).rejects.toMatchObject({code:'committee_unknown_dispatch'});
    resume!();await work;
    expect((await svc.view('a',a.id)).runs[0]).toMatchObject({status:'failed',error:'run_interrupted'});
    expect(runner).toHaveBeenCalledTimes(1);
});
it('recovers a deferred claim with settled history without resetting its execution budget',async()=>{
    let calls=0;
    const runner=vi.fn(async(_cfg,_input,_stage,_seat,cp)=>{
        calls++;if(calls===1){await cp?.dispatch?.('research');await cp?.settled?.('research');throw Error('codex_rate_limited');}
        return output;
    }) as unknown as typeof runDecisionCommittee;
    const svc=createCommitteeService(db,config,runner,now),a=await fixture('V'),j=await svc.start('a',a);
    await svc.runNext();
    const jobs=db.collection<CommitteeRow>('investment_committee_runs');
    const deferred=(await jobs.findOne({_id:j.id}))!;
    expect(deferred.dispatch?.research?.state).toBe('settled');
    t=new Date(t.getTime()+62_000);
    const startedAt=deferred.startedAt;
    const budget=deferred.remainingExecutionMs!;
    // Second claim crashed before recording any new dispatch.
    await jobs.updateOne({_id:j.id},{$set:{status:'running',stage:'preparing',workerToken:'orphan',slotEpoch:2,slotId:'committee-slot:0',deadline:new Date(t.getTime()+budget),workerLeaseUntil:new Date(t.getTime()+90_000)},$unset:{notBefore:''}});
    await db.collection('investment_committee_leases').updateOne({_id:'committee-slot:0' as never},{$set:{reservationId:'orphan',epoch:2,jobId:j.id,until:new Date(t.getTime()+90_000)}});
    t=new Date(t.getTime()+91_000);
    const worker=createCommitteeWorker(db,config,runner,now,1);await worker.recover();
    expect(await jobs.findOne({_id:j.id})).toMatchObject({status:'queued',startedAt,remainingExecutionMs:budget-91_000,waitingReason:'worker_recovered'});
    expect(await worker.runNext()).toBe(true);expect(calls).toBe(2);
    expect(await jobs.findOne({_id:j.id})).toMatchObject({status:'complete',startedAt});
});
it.each([3*3600_000,1e100])('stops rather than auto-deferring an excessive retryAfterMs %s',async(hint)=>{
    const runner=vi.fn(async(_cfg,_input,_stage,_seat,cp)=>{
        await cp?.dispatch?.('research');await cp?.settled?.('research');
        throw Object.assign(Error('codex_rate_limited'),{retryAfterMs:hint});
    }) as unknown as typeof runDecisionCommittee;
    const svc=createCommitteeService(db,config,runner,now),a=await fixture('V'),j=await svc.start('a',a);
    await svc.runNext();
    const r=(await svc.view('a',a.id)).runs[0];
    expect(r).toMatchObject({status:'failed',error:hint>30*86400_000?'codex_retry_hint_invalid':'codex_rate_limited',unknownDispatch:false});
    expect(Date.parse(r.retryNotBefore!)).toBe(t.getTime()+Math.min(hint,hint>30*86400_000?900_000:hint));
    expect(await svc.runNext()).toBe(false);
    await expect(svc.retry('a',a,j.id)).rejects.toMatchObject({code:'committee_retry_not_before'});
    await expect(svc.start('a',a)).rejects.toMatchObject({code:'committee_retry_not_before'});
    if(hint<1e10){t=new Date(t.getTime()+hint);expect((await svc.retry('a',a,j.id)).status).toBe('queued');}
});
it('advances a cancelled retry lineage with preserved input and deduplicates concurrent retries',async()=>{
    const runner=vi.fn(async()=>{throw Error('research_failed');}) as unknown as typeof runDecisionCommittee;
    const svc=createCommitteeService(db,config,runner,now),a=await fixture('V'),first=await svc.start('a',a);
    await svc.runNext();t=new Date(t.getTime()+1000);
    const second=await svc.retry('a',a,first.id);expect(second.attempt).toBe(2);
    await svc.cancel('a',a.id,second.id);t=new Date(t.getTime()+1000);
    const next=await Promise.all([svc.retry('a',a,first.id),svc.retry('a',a,second.id)]);
    expect(new Set(next.map(r=>r.id)).size).toBe(1);
    expect(next[0]).toMatchObject({status:'queued',attempt:3,rootRunId:first.id,retryOf:second.id,input:first.input});
    expect((await svc.view('a',a.id)).runs.find(r=>r.id===second.id)?.status).toBe('cancelled');
    await svc.cancel('a',a.id,next[0].id);
    await expect(svc.retry('a',a,first.id)).rejects.toMatchObject({code:'committee_retry_limit'});
});
