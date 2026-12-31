// @vitest-environment jsdom
import React from 'react';
import {afterEach,beforeEach,describe,it,expect,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {ExecutionPanel,CommitteePanel} from '@/components/decision/DecisionPhaseTwo';
import {emptyDecision,type DecisionRecord} from '@/lib/investment-decision';
import type {CommitteeRun} from '@/lib/decision-committee';
import type {ExecutionReview} from '@/lib/decision-executions';
const id='3fd1e075-bad7-468c-a5ae-05acb91db965',at='2026-12-22T00:00:00Z';
const draft=emptyDecision();draft.thesis="Core investment logic";const record:DecisionRecord={id,symbol:'AMAT',revision:3,createdAt:at,updatedAt:at,draft,approved:{revision:3,at,draft},history:[]};
const opinion={summary:'Synthetic opinion',claims:[{statement:'A claim',kind:'unknown' as const,evidenceIds:[]}],risks:[],whatChangesView:[]};
const completed:CommitteeRun={id:'job',decisionId:id,revision:3,createdAt:at,finishedAt:at,stage:'complete',status:'complete',input:{symbol:'AMAT',revision:3,asOf:at,thesis:'',invalidation:'',assumptions:'[]',valuation:'{}',evidence:[]},result:{bull:opinion,base:opinion,bear:opinion,chair:{conclusion:'Fixture conclusion',bias:'insufficient-evidence',claims:opinion.claims,disagreements:[],nextChecks:[],suggestedThesis:'Suggested thesis'},models:['fixture']}};
const fills:ExecutionReview={approvals:[{revision:3,at,entries:['Entry A']}],links:[],executions:[{key:'e1',date:'2026-12-23',time:'10:15',symbol:'AMAT',side:'BUY',currency:'USD',quantity:5,price:280,openClose:'open'}],reports:[{revision:3,at,tranches:[{leg:'entry0',label:'Entry A',planned:10,filled:0,average:null,reference:280,slippage:null,outsideRange:false}],exitQuantity:0}]};
let fetchMock:ReturnType<typeof vi.fn>;
beforeEach(()=>{fetchMock=vi.fn(async(path:string,init?:RequestInit)=>{
 if(init?.method==='POST'){const b=JSON.parse(init.body as string);return Response.json(b.action==='committee'?completed:{...record,revision:4});}
 return Response.json(path.includes('view=executions')?fills:{enabled:true,runs:[completed]});
});vi.stubGlobal('fetch',fetchMock);});
afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.restoreAllMocks();});
describe('Phase two panels',()=>{
 it('links the selected fill to the historical approved tranche only after explicit click',async()=>{
    const update=vi.fn();render(<ExecutionPanel record={record} disabled={false} onUpdated={update}/>);await screen.findByRole('button',{name:'Link fill'});expect(screen.getByText('0 / 10')).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:'Link fill'}));await waitFor(()=>expect(update).toHaveBeenCalledWith(expect.objectContaining({revision:4})));
    const post=fetchMock.mock.calls.find((c)=>c[1]?.method==='POST')!;expect(JSON.parse(post[1].body)).toEqual({action:'link-execution',id,revision:3,executionKey:'e1',leg:'entry0',approvalRevision:3});
 });
 it('resumes a persisted running job upon returning to the panel, without sending another request',async()=>{
    fetchMock.mockResolvedValue(Response.json({enabled:true,runs:[{...completed,result:undefined,status:'running',stage:'analysts:2/3'}]}));
    const copy=vi.fn();const first=render(<CommitteePanel record={record} dirty={false} onCopy={copy}/>);
    expect((await screen.findByRole('status')).textContent).toContain('2/3');expect((screen.getByRole('button',{name:'Run committee · Full draft'}) as HTMLButtonElement).disabled).toBe(true);
    first.unmount();fetchMock.mockResolvedValue(Response.json({enabled:true,runs:[completed]}));
    render(<CommitteePanel record={record} dirty={false} onCopy={copy}/>);await screen.findByText('Fixture conclusion');
    expect(fetchMock.mock.calls.some(c=>c[1]?.method==='POST')).toBe(false);
 });
 it('shows saved independent results before completion and allows retry of the same failed run',async()=>{
    const failed={...completed,result:undefined,status:'failed',stage:'failed',failedStage:'base',error:'codex_timeout',partial:{bull:{value:opinion,model:'fixture'}}};
    fetchMock.mockImplementation(async(_path:string,init?:RequestInit)=>Response.json(init?.method==='POST'?{...failed,status:'running',stage:'queued',attempt:2}:{enabled:true,runs:[failed]}));
    render(<CommitteePanel record={record} dirty={false} onCopy={vi.fn()}/>);await screen.findByText('Bull / 多头（已保存）');
    fireEvent.click(screen.getByRole('button',{name:'Retry unfinished seats / 重试未完成席位'}));await waitFor(()=>expect(fetchMock.mock.calls.some(c=>c[1]?.method==='POST')).toBe(true));
    const post=fetchMock.mock.calls.find(c=>c[1]?.method==='POST')!;expect(JSON.parse(post[1].body)).toEqual({action:'committee-retry',id,revision:3,jobId:'job'});
 });
 it('shows other-symbol queue without blocking a new submission, and allows cancelling it',async()=>{
    const q={id:'waiting',decisionId:'other-decision',symbol:'V',revision:2,status:'queued',stage:'queued',enqueuedAt:at,asOf:at,position:1};
    fetchMock.mockImplementation(async(_path:string,init?:RequestInit)=>Response.json(init?.method==='POST'?{...completed,id:q.id,status:'cancelled'}:{enabled:true,runs:[completed],queue:[q],concurrency:1}));
    render(<CommitteePanel record={record} dirty={false} onCopy={vi.fn()}/>);
    expect(await screen.findByText('Committee queue / 分析队列')).toBeTruthy();
    expect((screen.getByRole('button',{name:'Run committee · Full draft'}) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole('button',{name:'取消排队'}));
    await waitFor(()=>expect(fetchMock.mock.calls.some(c=>c[1]?.method==='POST')).toBe(true));
    const call=fetchMock.mock.calls.find(c=>c[1]?.method==='POST')!;
    expect(JSON.parse(call[1].body)).toEqual({action:'committee-cancel',id:q.decisionId,revision:2,jobId:q.id});
 });
 it('requires a saved thesis before starting the full committee',async()=>{
    render(<CommitteePanel record={{...record,draft:{...record.draft,thesis:'  '}}} dirty={false} onCopy={vi.fn()}/>);await screen.findByText('Fixture conclusion');
    expect((screen.getByRole('button',{name:'Run committee · Full draft'}) as HTMLButtonElement).disabled).toBe(true);expect(screen.getByText('先填写并保存核心投资逻辑。')).toBeTruthy();
    expect(fetchMock.mock.calls.some(c=>c[1]?.method==='POST')).toBe(false);
 });
 it('displays the full generated valuation and trade plan while preserving historical committee-only reports',async()=>{
    const full:CommitteeRun={...completed,id:'full-job',input:{...completed.input,thesis:draft.thesis,draftContext:{market:{price:100,currency:'USD',date:'2026-12-22',source:'fixture',bars:[]},forecasts:[{periodEnd:'2027-12-31',consensus:6}],financials:[],holding:null,maxTargetWeight:5,maxRiskPct:.5,instrument:'equity',currency:'USD',horizon:'12m'}},result:{...completed.result!,decisionDraft:{invalidation:'Fixture falsification',catalysts:'Fixture checks',valuation:{scenarios:[{name:'bear',probability:20,eps:5,pe:15,basis:'Bear assumption'},{name:'base',probability:60,eps:6,pe:20,basis:'Base assumption'},{name:'bull',probability:20,eps:7,pe:25,basis:'Bull assumption'}],rationale:'Fixture valuation'},tradePlan:{targetWeight:null,riskPct:.5,entries:[{label:'Fixture entry',low:90,high:95,weightPct:null,condition:'Fixture confirmation'}],stop:85,targets:[{price:120,action:'Review'}],exitRule:'Fixture exit',rationale:'Fixture trade plan'},limitations:[]}}};
    fetchMock.mockImplementation(async(_path:string,init?:RequestInit)=>Response.json(init?.method==='POST'?full:{enabled:true,runs:[full,completed]}));
    const apply=vi.fn();render(<CommitteePanel record={record} dirty={false} onCopy={vi.fn()} onApplyGenerated={apply}/>);
    await screen.findByText('Valuation · AI 建议');expect(screen.getByText('Trade Plan · AI 建议')).toBeTruthy();expect(screen.getByText('Fixture entry')).toBeTruthy();
    expect(apply).not.toHaveBeenCalled();expect(screen.getByRole('option',{name:/Full draft/})).toBeTruthy();
    fireEvent.change(screen.getByRole('combobox',{name:'Committee run'}),{target:{value:'job'}});expect(screen.queryByText('Valuation · AI 建议')).toBeNull();expect(screen.getByRole('option',{name:/Committee only/})).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:'Run committee · Full draft'}));await screen.findByText('Valuation · AI 建议');expect(apply).not.toHaveBeenCalled();
    const post=fetchMock.mock.calls.find(c=>c[1]?.method==='POST')!;expect(JSON.parse(post[1].body)).toEqual({action:'committee',id,revision:3,generateDraft:true});
 });
 it('shows the failed seat and a readable timeout, without changing the plan',async()=>{
    fetchMock.mockResolvedValue(Response.json({enabled:true,runs:[{...completed,result:undefined,status:'failed',stage:'failed',failedStage:'bear',error:'codex_timeout'}]}));
    render(<CommitteePanel record={record} dirty={false} onCopy={vi.fn()}/>);
    const error=await screen.findByRole('alert');expect(error.textContent).toContain('bear');expect(error.textContent).toContain('模型响应超时');expect(error.textContent).toContain('投资计划不受影响');
 });
 it('displays three independent results and copies suggestion into editable draft, not approval',async()=>{
    const copy=vi.fn();vi.spyOn(window,'confirm').mockReturnValue(true);render(<CommitteePanel record={record} dirty={false} onCopy={copy}/>);await screen.findByText('Fixture conclusion');expect(screen.getByText('Bull / 多头')).toBeTruthy();expect(screen.getByText('Chair / 主席裁决')).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:'Copy suggested thesis to draft'}));expect(copy).toHaveBeenCalledWith('Suggested thesis','job');expect(fetchMock.mock.calls.some(c=>c[1]?.method==='POST')).toBe(false);
    fireEvent.click(screen.getByRole('button',{name:'Run committee · Full draft'}));await waitFor(()=>expect(fetchMock.mock.calls.some(c=>c[1]?.method==='POST')).toBe(true));const post=fetchMock.mock.calls.find(c=>c[1]?.method==='POST')!;expect(JSON.parse(post[1].body)).toEqual({action:'committee',id,revision:3,generateDraft:true});
 });
});
