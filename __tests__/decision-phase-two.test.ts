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
    const calls:string[]=[];const seat=vi.fn(async(_config,prompt,schema)=>{calls.push(prompt);return {value:schema.parse(calls.length===4?chair:opinion),model:'fixture-model'};}) as unknown as Parameters<typeof runDecisionCommittee>[3];
    const input:CommitteeInput={symbol:'AMAT',revision:3,asOf:at.toISOString(),thesis:'hypothesis',invalidation:'test',assumptions:'[]',valuation:'{}',evidence:[]};
    const stages:string[]=[];const result=await runDecisionCommittee(config,input,async s=>{stages.push(s);},seat);
    expect(stages).toEqual(['bull','base','bear','chair']);expect(new Set(calls.slice(0,3)).size).toBe(3);expect(calls.slice(0,3).every(p=>!p.includes('Evidence limited'))).toBe(true);expect(calls[3]).toContain('Evidence limited');expect(result.models).toHaveLength(4);
 });
 it('allows every seat two minutes and keeps the lease past the former five-minute deadline',async()=>{
    expect(COMMITTEE_SEAT_TIMEOUT_MS).toBe(120_000);expect(COMMITTEE_DEADLINE_MS).toBeGreaterThan(4*COMMITTEE_SEAT_TIMEOUT_MS);
    const {r}=await approved();let clock=at;
    const service=createCommitteeService(db,config,async()=>{throw Error('codex_timeout');},()=>clock);
    await service.start('a',r);
    clock=new Date(at.getTime()+5*60_000+1);
    expect((await service.view('a',r.id)).runs[0].status).toBe('running');
    await expect(service.start('a',r)).rejects.toMatchObject({code:'committee_busy'});
    clock=new Date(at.getTime()+COMMITTEE_DEADLINE_MS+1);
    expect((await service.view('a',r.id)).runs[0]).toMatchObject({status:'failed',error:'run_interrupted',failedStage:'queued'});
    expect((await service.start('a',r)).status).toBe('running');
 });
 it('persists evidence, isolates owners, serializes runs and preserves failures/success without approving',async()=>{
    const {s,r}=await approved();await db.collection('analyst_eps_observations').insertOne({ticker:'AMAT',period:'annual',periodEnd:'2027-10-31',consensus:19,observedOn:'2026-12-22'});
    const runner=vi.fn(async(_config,_input,stage)=>{await stage('bull');return {bull:opinion,base:opinion,bear:opinion,chair,models:['a','b','c','d']};}) as unknown as typeof runDecisionCommittee;
    const svc=createCommitteeService(db,config,runner,()=>at);expect((await svc.view('b',r.id)).enabled).toBe(false);await expect(svc.start('b',r)).rejects.toMatchObject({code:'committee_not_configured'});
    const job=await svc.start('a',r);expect(job.input.evidence[0].detail).toContain('19');expect(JSON.stringify(job)).not.toContain(config.token);
    await expect(svc.start('a',r)).rejects.toMatchObject({code:'committee_busy'});
    await Promise.all([svc.run('a',job),svc.run('a',job)]);
    expect(runner).toHaveBeenCalledTimes(1);expect((await svc.view('b',r.id)).runs).toEqual([]);expect((await svc.view('a',r.id)).runs[0]).toMatchObject({status:'complete',result:{chair}});
    expect(await s.read('a',r.id)).toEqual(r);
    const failure=createCommitteeService(db,config,async(_c,_i,stage)=>{await stage('bear');throw Error('codex_timeout');},()=>at);
    const second=await failure.start('a',r);await failure.run('a',second);
    expect((await failure.view('a',r.id)).runs.some(x=>x.status==='failed'&&x.error==='codex_timeout'&&x.failedStage==='bear')).toBe(true);
 });
});
