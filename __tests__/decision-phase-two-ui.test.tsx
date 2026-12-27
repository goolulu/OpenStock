// @vitest-environment jsdom
import React from 'react';
import {afterEach,beforeEach,describe,it,expect,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {ExecutionPanel,CommitteePanel} from '@/components/decision/DecisionPhaseTwo';
import {emptyDecision,type DecisionRecord} from '@/lib/investment-decision';
import type {CommitteeRun} from '@/lib/decision-committee';
import type {ExecutionReview} from '@/lib/decision-executions';
const id='3fd1e075-bad7-468c-a5ae-05acb91db965',at='2026-12-22T00:00:00Z';
const draft=emptyDecision();const record:DecisionRecord={id,symbol:'AMAT',revision:3,createdAt:at,updatedAt:at,draft,approved:{revision:3,at,draft},history:[]};
const opinion={summary:'Synthetic opinion',claims:[{statement:'A claim',kind:'unknown' as const,evidenceIds:[]}],risks:[],whatChangesView:[]};
const completed:CommitteeRun={id:'job',decisionId:id,revision:3,createdAt:at,finishedAt:at,stage:'complete',status:'complete',input:{symbol:'AMAT',revision:3,asOf:at,thesis:'',invalidation:'',assumptions:'[]',valuation:'{}',evidence:[]},result:{bull:opinion,base:opinion,bear:opinion,chair:{conclusion:'Fixture conclusion',bias:'insufficient-evidence',claims:opinion.claims,disagreements:[],nextChecks:[],suggestedThesis:'Suggested thesis'},models:['fixture']}};
const fills:ExecutionReview={approvals:[{revision:3,at,entries:['Entry A']}],links:[],executions:[{key:'e1',date:'2026-12-23',time:'10:15',symbol:'AMAT',side:'BUY',currency:'USD',quantity:5,price:280,openClose:'open'}],reports:[{revision:3,at,tranches:[{leg:'entry0',label:'Entry A',planned:10,filled:0,average:null,reference:280,slippage:null,outsideRange:false}],exitQuantity:0}]};
let fetchMock:ReturnType<typeof vi.fn>;
beforeEach(()=>{fetchMock=vi.fn(async(path:string,init?:RequestInit)=>{
 if(init?.method==='POST'){const b=JSON.parse(init.body as string);return Response.json(b.action==='committee'?completed:{...record,revision:4});}
 return Response.json(path.includes('view=executions')?fills:{enabled:true,runs:[completed]});
});vi.stubGlobal('fetch',fetchMock);});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
describe('Phase two panels',()=>{
 it('links the selected fill to the historical approved tranche only after explicit click',async()=>{
    const update=vi.fn();render(<ExecutionPanel record={record} disabled={false} onUpdated={update}/>);await screen.findByRole('button',{name:'Link fill'});expect(screen.getByText('0 / 10')).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:'Link fill'}));await waitFor(()=>expect(update).toHaveBeenCalledWith(expect.objectContaining({revision:4})));
    const post=fetchMock.mock.calls.find((c)=>c[1]?.method==='POST')!;expect(JSON.parse(post[1].body)).toEqual({action:'link-execution',id,revision:3,executionKey:'e1',leg:'entry0',approvalRevision:3});
 });
 it('resumes a persisted running job upon returning to the panel, without sending another request',async()=>{
    fetchMock.mockResolvedValue(Response.json({enabled:true,runs:[{...completed,result:undefined,status:'running',stage:'analysts:2/3'}]}));
    const copy=vi.fn();const first=render(<CommitteePanel record={record} dirty={false} onCopy={copy}/>);
    expect((await screen.findByRole('status')).textContent).toContain('2/3');expect((screen.getByRole('button',{name:'Run committee'}) as HTMLButtonElement).disabled).toBe(true);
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
 it('shows the failed seat and a readable timeout, without changing the plan',async()=>{
    fetchMock.mockResolvedValue(Response.json({enabled:true,runs:[{...completed,result:undefined,status:'failed',stage:'failed',failedStage:'bear',error:'codex_timeout'}]}));
    render(<CommitteePanel record={record} dirty={false} onCopy={vi.fn()}/>);
    const error=await screen.findByRole('alert');expect(error.textContent).toContain('bear');expect(error.textContent).toContain('模型响应超时');expect(error.textContent).toContain('投资计划不受影响');
 });
 it('displays three independent results and copies suggestion into editable draft, not approval',async()=>{
    const copy=vi.fn();render(<CommitteePanel record={record} dirty={false} onCopy={copy}/>);await screen.findByText('Fixture conclusion');expect(screen.getByText('Bull / 多头')).toBeTruthy();expect(screen.getByText('Chair / 主席裁决')).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:'Copy suggested thesis to draft'}));expect(copy).toHaveBeenCalledWith('Suggested thesis','job');expect(fetchMock.mock.calls.some(c=>c[1]?.method==='POST')).toBe(false);
    fireEvent.click(screen.getByRole('button',{name:'Run committee'}));await waitFor(()=>expect(fetchMock.mock.calls.some(c=>c[1]?.method==='POST')).toBe(true));const post=fetchMock.mock.calls.find(c=>c[1]?.method==='POST')!;expect(JSON.parse(post[1].body)).toEqual({action:'committee',id,revision:3});
 });
});
