// @vitest-environment jsdom
import React from 'react';
import {afterEach,beforeEach,it,expect,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import ReviewWorkspace from '@/components/review/ReviewWorkspace';
import {emptyReviewMemo,reviewMetrics,type ReviewGroup,type ReviewFill} from '@/lib/trade-review';
const fill:ReviewFill={key:'e1',date:'2026-12-03',time:'2026-12-03T12:00:00Z',conid:'1',symbol:'DEMO',underlying:'DEMO',appSymbol:'DEMO',asset:'STK',currency:'USD',fx:1,multiplier:1,side:'BUY',quantity:1,price:100,openClose:'open',commission:-1,commissionCurrency:'USD',realizedBase:0};
const g:ReviewGroup={id:'demo',revision:1,title:'Demo review',createdAt:'2026-12-15',updatedAt:'2026-12-15',fillKeys:['e1'],fills:[fill],approval:null,mode:'unplanned',retrospectiveReason:'Retrospective explanation',memo:emptyReviewMemo(),memoAt:null,closedConfirmed:false,currency:'USD',history:[]};
const overview={groups:[],candidates:[{fill,classification:'candidate',potentialApprovals:[]}],coverage:{from:'2026-12-01',to:'2026-12-15'},currency:'USD',truncated:false,count:1,aiEnabled:false};
let fetchMock:ReturnType<typeof vi.fn>;
beforeEach(()=>{fetchMock=vi.fn(async(path:string,init?:RequestInit)=>Response.json(init?.method==='POST'?g:path.includes('?id=')?{group:g,metrics:reviewMetrics(g,[fill]),job:null}:overview));vi.stubGlobal('fetch',fetchMock);});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
it('requires manual selection and retrospective reason, then creates only a group; shows no plan as unknown',async()=>{
 render(<ReviewWorkspace/>);
 await screen.findByText('待关联成交 1 →');
 fireEvent.click(screen.getByRole('button',{name:'New review'}));
 fireEvent.click(screen.getByRole('checkbox',{name:/选择 DEMO/}));
 expect((screen.getByRole('button',{name:'确认建立交易组'}) as HTMLButtonElement).disabled).toBe(true);
 fireEvent.change(screen.getByLabelText('组名称'),{target:{value:'Demo review'}});
 fireEvent.change(screen.getByLabelText(/当时为什么交易/),{target:{value:'Retrospective explanation'}});
 fireEvent.click(screen.getByRole('button',{name:'确认建立交易组'}));
 await screen.findByText('无可归属的事前批准计划；这是事后回忆，不追溯批准。');
 await waitFor(()=>expect(fetchMock.mock.calls.some(c=>c[1]?.method==='POST')).toBe(true));
 const body=JSON.parse(fetchMock.mock.calls.find(c=>c[1]?.method==='POST')![1].body);
 expect(body).toMatchObject({action:'create',keys:['e1'],approval:null,retrospectiveReason:'Retrospective explanation',closedConfirmed:false});
 expect((screen.getByLabelText('执行纪律（事前计划才能评判）') as HTMLSelectElement).disabled).toBe(true);
});

it('shows AI lessons, rules, dated citations and options separately and applies an evidence-supported unplanned draft without approval',async()=>{
 const metrics=reviewMetrics(g,[fill]),job={id:'job',groupId:g.id,revision:1,status:'succeeded',createdAt:'2026-12-28T03:00:00Z',processRecord:'unplanned',marketContexts:[{id:'M1',symbol:'DEMO',currency:'USD',date:'2026-12-03',source:'FMP',barDate:'2026-12-02',priorClose:100,sma20:99,sma50:95,return20Pct:3,realizedVol20Pct:20,drawdown60Pct:-4,bars:60,limitation:'Prior close'}],research:{status:'complete',searchedAt:'2026-12-28T03:00:00Z',webCalls:1,gaps:[],sources:[{id:'W1',symbol:'DEMO',cutoff:'2026-12-03',kind:'earnings',title:'Prior report',url:'https://ir.example.com/fixture',publishedOn:'2026-12-02',dataAsOf:'2026-11-30',finding:'Fixture fact'}]},result:{decisionQuality:'supported',decisionBasis:'Historical rationale supported',executionReview:'Execution',outcomeReview:'Outcome',unknowns:['Unknown IV'],lessons:['A lesson'],nextRules:['A rule'],suggestedTags:['Timing'],stages:[{symbol:'DEMO',date:'2026-12-03',type:'entry',assessment:'supported',evidenceIds:['W1','M1'],reasoning:'Prior source',risk:'Risk detail',alternative:'Alternative'}]}};
 fetchMock.mockImplementation(async(path:string)=>Response.json(path.includes('?id=')?{group:g,metrics,job}:{...overview,aiEnabled:true,groups:[{...g,metrics}],candidates:[]}));
 render(<ReviewWorkspace/>);fireEvent.click(await screen.findByRole('button',{name:'Demo review →'}));
 await screen.findByText('A lesson');expect(screen.getByText('A rule')).toBeTruthy();expect(screen.getByText('决策逻辑质量 · 证据支持')).toBeTruthy();
 expect(screen.getByRole('link',{name:'W1 · Prior report ↗'}).getAttribute('href')).toBe('https://ir.example.com/fixture');
 expect(screen.getByText('风险：')).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'应用到可编辑复盘草稿'}));
 expect((screen.getByLabelText('决策质量（仅以成交前可获证据评判）') as HTMLSelectElement).value).toBe('supported');
 expect((screen.getByLabelText('执行纪律（事前计划才能评判）') as HTMLSelectElement).disabled).toBe(true);
 expect((screen.getByRole('checkbox',{name:/人工确认复盘结论/}) as HTMLInputElement).checked).toBe(false);
 expect(fetchMock.mock.calls.some(c=>c[1]?.method==='POST')).toBe(false);
});
