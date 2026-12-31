import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {MongoMemoryServer} from 'mongodb-memory-server-core';
import {MongoClient,type Db} from 'mongodb';
vi.mock('server-only',()=>({}));
import {createDecisionService} from '@/lib/services/investment-decisions';
import {createCommitteeService} from '@/lib/services/decision-committee';
import {codexSettings,runDecisionCommittee} from '@/lib/services/decision-codex';
import {confirmedExecutions,decisionApprovals,executionReview,eligibleExecution} from '@/lib/decision-executions';
import {COMMITTEE_DEADLINE_MS,COMMITTEE_SEAT_TIMEOUT_MS,checkedOpinion,type AnalystOpinion,type ChairOpinion,type CommitteeInput} from '@/lib/decision-committee';
import type {FlexTrade} from '@/lib/ibkr-flex-core';
let mongo:MongoMemoryServer,client:MongoClient,db:Db;
beforeAll(async()=>{mongo=await MongoMemoryServer.create();client=new MongoClient(mongo.getUri());await client.connect();db=client.db('decision_phase2');},30000);
afterAll(async()=>{await client?.close();await mongo?.stop();});
beforeEach(async()=>{await db.dropDatabase();});
const at=new Date('2026-12-23T14:00:00Z');
const config={url:'ws://100.64.0.1:4500',token:'x'.repeat(40),cwd:'/private/work',owner:'a'};
const fill=(patch:Partial<FlexTrade>={}):FlexTrade=>({key:'e1',date:'2026-12-24',time:'10:15',symbol:'AMAT',underlying:'AMAT',appSymbol:'AMAT',asset:'STK',currency:'USD',exchange:'NASDAQ',conid:'1',fx:1,multiplier:1,description:'fixture',side:'BUY',quantity:5,price:282,commission:1,commissionCurrency:'USD',realizedBase:0,netCashBase:-1410,tradeID:'t1',execID:'e1',origTradeID:'',source:'activity',openClose:'open',...patch});
const opinion:AnalystOpinion={summary:'Evidence limited',claims:[{statement:'Unverified',kind:'unknown',evidenceIds:[]}],risks:[],whatChangesView:[]};
const chair:ChairOpinion={conclusion:'Unknown',bias:'insufficient-evidence',claims:opinion.claims,disagreements:[],nextChecks:['Check data'],suggestedThesis:'Proposed thesis'};
async function approved(){const s=createDecisionService(db,()=>at);let r=await s.create('a','AMAT');r=await s.save('a',r.id,r.revision,{...r.draft,thesis:'User hypothesis',invalidation:'Earnings decline',stage:'waiting',plan:{...r.draft.plan,stop:260,entries:[{label:'Entry 1',low:270,high:285,limit:280,quantity:10,condition:''}]}});return {s,r:await s.approve('a',r.id,r.revision)};}
describe('execution association',()=>{
 it('accepts only official stable stock fills, excludes replacements and rejects wrong side, earlier day and currency',async()=>{
    const {r}=await approved();const a=decisionApprovals(r)[0];
    const rows=confirmedExecutions([fill(),fill({key:'e2',execID:'e2',tradeID:'t2',asset:'OPT'}),fill({key:'e3',execID:'',tradeID:''}),fill({key:'e4',execID:'e4',source:'confirmation'}),fill({key:'e5',execID:'e5',tradeID:'t5',tradeStatus:'cancelled'}),fill({key:'e6',execID:'e6',tradeID:'t6',currency:'HKD'}),fill({key:'e7',execID:'e7',tradeID:'t7',date:'2026-12-23'}),fill({key:'e9',execID:'e9',tradeID:'t9',openClose:'close'})],'AMAT');
    expect(rows.map(x=>x.key)).toEqual(['e1','e7']);expect(eligibleExecution(a,rows[1],'entry0')).toBe(true);expect(eligibleExecution(a,{...rows[1],date:'2026-12-22'},'entry0')).toBe(false);expect(eligibleExecution(a,rows[0],'exit')).toBe(false);expect(eligibleExecution(a,rows[0],'entry0')).toBe(true);
    expect(confirmedExecutions([fill(),fill({key:'e8',execID:'e8',tradeID:'t8',origTradeID:'t1',tradeStatus:'corrected'})],'AMAT')).toEqual([]);
 });
 it('records actual fills separately from immutable approvals; no double counting and correction is visible',async()=>{
    const {s,r}=await approved();const rows=confirmedExecutions([fill()],'AMAT');const linked=await s.linkExecution('a',r,r.approved!.revision,rows[0],'entry0');
    await expect(s.linkExecution('a',linked,linked.approved!.revision,{...rows[0],key:'same-day',date:'2026-12-23'},'entry0')).rejects.toMatchObject({code:'execution_timing_unverified'});
    expect(linked.approved).toEqual(r.approved);expect(linked.draft).toEqual(r.draft);expect(linked.history.at(-1)?.kind).toBe('execution_linked');
    expect(executionReview(linked,rows).reports[0].tranches[0]).toMatchObject({planned:10,filled:5,average:282,reference:280});expect(executionReview(linked,rows).reports[0].tranches[0].slippage).toBeCloseTo(.7142857);
    expect(executionReview(linked,[{...rows[0],price:283}]).links[0].valid).toBe(false);expect(executionReview(linked,[]).reports[0].tranches[0].filled).toBe(0);
    await expect(s.linkExecution('a',linked,linked.approved!.revision,rows[0],'entry0')).rejects.toMatchObject({code:'execution_already_linked'});
    await expect(s.unlinkExecution('b',linked,'e1')).rejects.toMatchObject({code:'revision_conflict'});expect((await s.list('a')).decisions[0]).not.toHaveProperty('executionLinks');
    const unlinked=await s.unlinkExecution('a',linked,'e1');expect(unlinked.executionLinks).toEqual([]);expect(unlinked.approved).toEqual(r.approved);
 });
});
describe('committee data and job safety',()=>{
 it('requires private configuration and real evidence references',()=>{
    expect(codexSettings({DECISION_CODEX_URL:'ws://8.8.8.8:4500',DECISION_CODEX_TOKEN:config.token,DECISION_CODEX_CWD:config.cwd,DECISION_CODEX_OWNER_ID:'a'})).toBeNull();
    expect(codexSettings({DECISION_CODEX_URL:config.url,DECISION_CODEX_TOKEN:config.token,DECISION_CODEX_CWD:config.cwd,DECISION_CODEX_OWNER_ID:'a'})).toMatchObject({owner:'a'});
    expect(()=>checkedOpinion({...opinion,claims:[{statement:'fabricated',kind:'evidence',evidenceIds:['N99']}]},['N1'])).toThrow('invalid_citations');
    expect(()=>checkedOpinion({...opinion,claims:[{statement:'fabricated',kind:'evidence',evidenceIds:[]}]},[])).toThrow('invalid_citations');
 });
 it('separate seat prompts; the chair alone sees analyst outputs',async()=>{
    const calls:string[]=[];let inFlight=0,peak=0;const release:(()=>void)[]=[];
    const seat=vi.fn(async(_config,prompt,schema)=>{const index=calls.length;calls.push(prompt);inFlight++;peak=Math.max(peak,inFlight);if(index<3)await new Promise<void>(resolve=>release.push(resolve));inFlight--;return {value:schema.parse(index===3?chair:opinion),model:'fixture-model-'+index};}) as unknown as Parameters<typeof runDecisionCommittee>[3];
    const input:CommitteeInput={symbol:'AMAT',revision:3,asOf:at.toISOString(),thesis:'hypothesis',invalidation:'test',assumptions:'[]',valuation:'{}',evidence:[]};
    const stages:string[]=[];const work=runDecisionCommittee(config,input,async s=>{stages.push(s);},seat);
    await vi.waitFor(()=>expect(release).toHaveLength(3));expect(peak).toBe(3);expect(calls).toHaveLength(3);
    release[2]();await vi.waitFor(()=>expect(stages).toContain('analysts:1/3'));expect(calls).toHaveLength(3);
    release[0]();await vi.waitFor(()=>expect(stages).toContain('analysts:2/3'));expect(calls).toHaveLength(3);
    release[1]();const result=await work;
    expect(stages).toEqual(['analysts:0/3','analysts:1/3','analysts:2/3','analysts:3/3','chair']);expect(new Set(calls.slice(0,3)).size).toBe(3);expect(calls.slice(0,3).every(p=>!p.includes('Evidence limited'))).toBe(true);expect(calls[3]).toContain('Evidence limited');expect(result.models).toEqual(['fixture-model-0','fixture-model-1','fixture-model-2','fixture-model-3']);
 });
 it('waits for the other parallel seats before freeing the global lease after a failed seat',async()=>{
    const {r}=await approved();const release:(()=>void)[]=[];let calls=0;
    const seat=vi.fn(async(_cfg,_prompt,schema)=>{const index=calls++;if(index===1)throw Error('codex_timeout');await new Promise<void>(resolve=>release.push(resolve));return {value:schema.parse(opinion),model:'fixture'};}) as unknown as Parameters<typeof runDecisionCommittee>[3];
    const service=createCommitteeService(db,config,(cfg,input,stage)=>runDecisionCommittee(cfg,input,stage,seat),()=>at);
    const job=await service.start('a',r);const work=service.run('a',job);
    await vi.waitFor(()=>expect(release).toHaveLength(2));expect(calls).toBe(3);
    expect(await service.start('a',r)).toMatchObject({id:job.id,deduplicated:true});
    release[0]();release[1]();await work;
    expect((await service.view('a',r.id)).runs[0]).toMatchObject({status:'failed',error:'codex_timeout',failedStage:'base'});expect(calls).toBe(3);
    expect((await service.start('a',r)).status).toBe('queued');
 });
 it('persists completed seats independently and retries via a new immutable run',async()=>{
    const {s,r}=await approved();let clock=at;let failBase=true;const calls:string[]=[];
    const seat=vi.fn(async(_cfg,prompt,schema)=>{const role=prompt.includes('角色：多头')?'bull':prompt.includes('角色：中性')?'base':prompt.includes('角色：空头')?'bear':'chair';calls.push(role);if(role==='base'&&failBase)throw Error('codex_timeout');return {value:schema.parse(role==='chair'?chair:opinion),model:'fixture'};}) as unknown as Parameters<typeof runDecisionCommittee>[3];
    const service=createCommitteeService(db,config,(cfg,input,stage,_seat,checkpoint)=>runDecisionCommittee(cfg,input,stage,seat,checkpoint),()=>clock);
    const job=await service.start('a',r);expect(calls).toEqual([]);await service.runNext();
    const failed=(await service.view('a',r.id)).runs[0];expect(failed).toMatchObject({status:'failed',failedStage:'base',partial:{bull:{value:opinion},bear:{value:opinion}}});expect(failed.partial?.base).toBeUndefined();
    await expect(service.retry('b',r,job.id)).rejects.toMatchObject({code:'committee_not_configured'});
    await expect(service.retry('a',r,job.id,true)).rejects.toMatchObject({code:'committee_unknown_dispatch'});clock=new Date(at.getTime()+COMMITTEE_DEADLINE_MS+1);failBase=false;calls.length=0;const retried=await service.retry('a',r,job.id,true);expect(retried.id).not.toBe(job.id);expect(retried.retryOf).toBe(job.id);expect(retried.attempt).toBe(2);expect(retried.input).toEqual(job.input);
    await service.runNext();expect(calls).toEqual(['base','chair']);expect((await service.view('a',r.id)).runs.find(x=>x.id===retried.id)).toMatchObject({status:'complete',result:{chair}});expect((await service.view('a',r.id)).runs.find(x=>x.id===job.id)?.status).toBe('failed');expect(await s.read('a',r.id)).toEqual(r);
 });
 it('recovers a lost worker heartbeat without rerunning an uncertain remote turn',async()=>{
    const {r}=await approved();let time=at;const runner=vi.fn(async()=>{throw Error('unexpected');}) as unknown as typeof runDecisionCommittee;
    const service=createCommitteeService(db,config,runner,()=>time);const job=await service.start('a',r);
    await db.collection('investment_committee_runs').updateOne({_id:job.id as never},{$set:{status:'running',deadline:new Date(at.getTime()+COMMITTEE_DEADLINE_MS),stage:'analysts:1/3',workerToken:'dead',slotEpoch:1,workerLeaseUntil:new Date(at.getTime()+90_000),dispatch:{base:{state:'dispatched',at:at.toISOString()}},partial:{bull:{value:opinion,model:'fixture'}}}});
    time=new Date(at.getTime()+91_000);expect(await service.runNext()).toBe(false);expect(runner).not.toHaveBeenCalled();
    expect((await service.view('a',r.id)).runs[0]).toMatchObject({status:'failed',error:'run_interrupted',partial:{bull:{value:opinion}}});
    await expect(service.retry('a',r,job.id,true)).rejects.toMatchObject({code:'committee_unknown_dispatch'});time=new Date(at.getTime()+COMMITTEE_DEADLINE_MS+1);expect((await service.retry('a',r,job.id,true)).status).toBe('queued');
 });
 it('queues a full decision with authoritative snapshot, generates a separate structured draft, and never updates the source plan',async()=>{
    const {s,r}=await approved();const context={market:{price:300,currency:'USD',date:'2026-12-23',source:'FMP',bars:[{date:'2026-12-23',close:300,high:302,low:298}]},forecasts:[{periodEnd:'2027-10-31',consensus:19}],financials:[],holding:{date:'2026-12-23',currency:'USD',quantity:10,costPrice:280,weight:2},maxTargetWeight:5,maxRiskPct:.5,instrument:'equity' as const,currency:'USD',horizon:'12 months'};
    const suggestion={invalidation:'New falsification',catalysts:'Check EPS',valuation:{scenarios:[{name:'bear',probability:25,eps:15,pe:15,basis:'Estimate'},{name:'base',probability:50,eps:19,pe:17,basis:'Estimate'},{name:'bull',probability:25,eps:21,pe:20,basis:'Estimate'}],rationale:'Model assumptions'},tradePlan:{targetWeight:4,riskPct:.5,entries:[{label:'Entry',low:270,high:280,weightPct:2,condition:'Confirm'}],stop:260,targets:[{price:323,action:'Review'}],exitRule:'Review',rationale:'Hypothesis'},limitations:[]};
    let calls=0;const seat=vi.fn(async(_cfg,prompt,schema)=>{calls++;expect(prompt).toContain('draftContext');return {value:schema.parse(prompt.includes('你是主席')?{...chair,decisionDraft:suggestion}:opinion),model:'fixture'};}) as unknown as Parameters<typeof runDecisionCommittee>[3];
    const service=createCommitteeService(db,config,(cfg,input,stage,_seat,checkpoint)=>runDecisionCommittee(cfg,input,stage,seat,checkpoint),()=>at,async(_db,owner,record)=>{expect(owner).toBe('a');expect(record.id).toBe(r.id);return context;});
    const job=await service.start('a',r,true);expect(calls).toBe(0);expect(job.input.draftContext).toEqual(context);expect(job.input.evidence.map(e=>e.id)).toEqual(['M1','EF1','P1']);expect(JSON.stringify(job)).not.toContain(config.token);await service.runNext();
    const result=(await service.view('a',r.id)).runs[0];expect(result.status).toBe('complete');expect(result.result?.decisionDraft).toMatchObject({invalidation:'New falsification',valuation:suggestion.valuation});expect(calls).toBe(4);expect(await s.read('a',r.id)).toEqual(r);
 });
 it('does not consume deadline while queued, and starts the deadline at claim',async()=>{
    expect(COMMITTEE_SEAT_TIMEOUT_MS).toBe(45*60_000);
    const {r}=await approved();let clock=at;
    const service=createCommitteeService(db,config,async()=>{throw Error('codex_timeout');},()=>clock);
    const job=await service.start('a',r);clock=new Date(at.getTime()+COMMITTEE_DEADLINE_MS*3);
    expect((await service.view('a',r.id)).runs[0].status).toBe('queued');
    expect(await service.start('a',r)).toMatchObject({id:job.id,deduplicated:true});
    await service.runNext();const stored=await db.collection('investment_committee_runs').findOne({_id:job.id as never});
    expect(stored?.startedAt).toBe(clock.toISOString());expect(stored?.deadline).toEqual(new Date(clock.getTime()+COMMITTEE_DEADLINE_MS));
 });
 it('persists evidence, isolates owners, serializes runs and preserves failures/success without approving',async()=>{
    const {s,r}=await approved();await db.collection('analyst_eps_observations').insertOne({ticker:'AMAT',period:'annual',periodEnd:'2027-10-31',consensus:19,observedOn:'2026-12-22'});
    const runner=vi.fn(async(_config,_input,stage)=>{await stage('bull');return {bull:opinion,base:opinion,bear:opinion,chair,models:['a','b','c','d']};}) as unknown as typeof runDecisionCommittee;
    const svc=createCommitteeService(db,config,runner,()=>at);expect((await svc.view('b',r.id)).enabled).toBe(false);await expect(svc.start('b',r)).rejects.toMatchObject({code:'committee_not_configured'});
    const job=await svc.start('a',r);expect(job.input.evidence[0].detail).toContain('19');expect(JSON.stringify(job)).not.toContain(config.token);
    expect(await svc.start('a',r)).toMatchObject({id:job.id,deduplicated:true});
    await Promise.all([svc.run('a',job),svc.run('a',job)]);
    expect(runner).toHaveBeenCalledTimes(1);expect((await svc.view('b',r.id)).runs).toEqual([]);expect((await svc.view('a',r.id)).runs[0]).toMatchObject({status:'complete',result:{chair}});
    expect(await s.read('a',r.id)).toEqual(r);
    const failure=createCommitteeService(db,config,async(_c,_i,stage)=>{await stage('bear');throw Error('codex_timeout');},()=>at);
    const second=await failure.start('a',r);await failure.run('a',second);
    expect((await failure.view('a',r.id)).runs.some(x=>x.status==='failed'&&x.error==='codex_timeout'&&x.failedStage==='bear')).toBe(true);
 });
});
