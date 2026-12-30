// @vitest-environment jsdom
import React from 'react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import ResearchWorkspace from '@/components/research/ResearchWorkspace';
import type {ResearchRiskCoverage} from '@/lib/research-coverage';
import {emptyResearch,brief,RESEARCH_SECTIONS,type ResearchRecord,type ResearchJobView} from '@/lib/investment-research';
vi.mock('next/link',()=>({default:({href,children,...props}:React.ComponentProps<'a'>)=><a href={href} {...props}>{children}</a>}));
const id='3fd1e075-bad7-468c-a5ae-05acb91db965',at='2026-12-28T06:00:00Z';
let row:ResearchRecord|undefined,job:ResearchJobView|null;
const fetchMock=vi.fn(async(path:string,init?:RequestInit)=>{
 if(init?.method==='POST'){
 const b=JSON.parse(init.body as string);
 if(b.action==='create')row={id,symbol:b.symbol,revision:1,createdAt:at,updatedAt:at,draft:emptyResearch(b.company,b.industry),reviewed:null,versions:[]};
 if(b.action==='save')row={...row!,revision:row!.revision+1,draft:b.draft};
 if(b.action==='apply')row={...row!,revision:row!.revision+1,draft:{...row!.draft,asOf:job!.asOf,chapters:{...row!.draft.chapters,...job!.chapters},riskCoverage:job!.coverage}};
 if(b.action==='generate'){job={id:'job',researchId:id,symbol:row!.symbol,revision:row!.revision,asOf:'2026-12-28',status:'queued',createdAt:at,updatedAt:at,attempt:1,chapters:{},models:{}};return Response.json(job);}
 if(b.action==='review'){const v={version:1,at,draft:row!.draft};row={...row!,revision:row!.revision+1,reviewed:v,versions:[v]};}
 return Response.json(row);
 }
 return Response.json(path.includes('?id=')?{record:row,job,enabled:true}:{items:row?[brief(row,'2026-12-28')]:[],jobs:[],enabled:true});
});
beforeEach(()=>{row=undefined;job=null;fetchMock.mockClear();vi.stubGlobal('fetch',fetchMock);});
afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.restoreAllMocks();});
it('native research library creates dossier, edits chapter and saves, reviews immutable version, submits distinct async AI job',async()=>{
 vi.spyOn(window,'confirm').mockReturnValue(true);
 render(<ResearchWorkspace/>);await screen.findByText('还没有匹配的研究。点击 New research 开始。');
 fireEvent.click(screen.getByRole('button',{name:'New research'}));
 fireEvent.change(screen.getByLabelText('股票代码'),{target:{value:'V'}});
 fireEvent.change(screen.getByLabelText('公司名称（可选）'),{target:{value:'Visa'}});
 fireEvent.click(screen.getByRole('button',{name:'Create / open'}));
 await screen.findByText('V · Visa');
 fireEvent.click(screen.getByRole('button',{name:'Edit'}));
 fireEvent.change(screen.getByLabelText('资料截止日'),{target:{value:'2026-12-28'}});
 fireEvent.change(screen.getByLabelText('研究摘要'),{target:{value:'Core research'}});
 fireEvent.click(screen.getByRole('button',{name:'Business model'}));
 fireEvent.change(screen.getByLabelText('章节摘要'),{target:{value:'Business model thesis'}});
 expect((screen.getByRole('button',{name:'AI Research'}) as HTMLButtonElement).disabled).toBe(true);
 fireEvent.click(screen.getByRole('button',{name:'保存草稿'}));
 await waitFor(()=>expect(row?.draft.chapters.business.summary).toBe('Business model thesis'));
 await waitFor(()=>expect((screen.getByRole('button',{name:'审阅并保存版本'}) as HTMLButtonElement).disabled).toBe(false));
 fireEvent.click(screen.getByRole('button',{name:'审阅并保存版本'}));
 await screen.findByText(/引用 v1/);
 fireEvent.click(screen.getByRole('button',{name:'版本历史'}));
 fireEvent.click(screen.getByRole('button',{name:/v1 ·/}));
 expect((screen.getByRole('button',{name:'AI Research'}) as HTMLButtonElement).disabled).toBe(true);
 fireEvent.click(screen.getByRole('button',{name:/当前草稿 r/}));
 fireEvent.click(screen.getByRole('button',{name:'AI Research'}));
 await screen.findByText('AI Research Queue · queued');
 const posts=fetchMock.mock.calls.filter(c=>c[1]?.method==='POST').map(c=>JSON.parse(c[1]!.body as string).action);
 expect(posts).toEqual(['create','save','review','generate']);expect(row?.versions).toHaveLength(1);
});
it('renders separate six topic sections and evidence preview, without auto applying generation',async()=>{
 row={id,symbol:'V',revision:1,createdAt:at,updatedAt:at,draft:emptyResearch('Visa'),reviewed:null,versions:[]};
 job={id:'job',researchId:id,symbol:'V',revision:1,asOf:'2026-12-28',status:'complete',createdAt:at,updatedAt:at,attempt:1,chapters:Object.fromEntries(RESEARCH_SECTIONS.map(k=>[k,{summary:'Generated '+k,claims:[],evidence:[],gaps:[],checks:[]}])),models:{}};
 render(<ResearchWorkspace initialId={id}/>);
 await screen.findByText('AI Research Queue · complete');
 fireEvent.click(screen.getByRole('button',{name:'查看 AI 草稿'}));
 expect(screen.getByText('Generated business')).toBeTruthy();
 expect(row!.draft.chapters.business.summary).toBe('');
 expect(fetchMock.mock.calls.some(c=>c[1]?.method==='POST')).toBe(false);
});

it('shows one autonomous research task, six returned report sections and unverified candidate sources without claiming fake chapter progress',async()=>{
 row={id,symbol:'V',revision:1,createdAt:at,updatedAt:at,draft:emptyResearch('Visa'),reviewed:null,versions:[]};
 job={id:'job',researchId:id,symbol:'V',revision:1,asOf:'2026-12-28',status:'running',createdAt:at,updatedAt:at,attempt:1,chapters:{},models:{},workflowVersion:3,phase:'agent'};
 const {unmount}=render(<ResearchWorkspace initialId={id}/>);await screen.findByText(/Agent 正在自主规划/);expect(screen.queryByText(/0\/6 ·/)).toBeNull();expect(screen.getByRole('button',{name:'取消'})).toBeTruthy();unmount();
 job={...job,status:'complete',agentSummary:'Autonomous overview',chapters:Object.fromEntries(RESEARCH_SECTIONS.map(k=>[k,{summary:'Generated '+k,claims:[],evidence:[],gaps:[],checks:[]}])),discovery:{evidence:[],questions:[],gaps:[],model:'fixture',diagnostics:{webCalls:5,openedPages:1,acceptedWeb:1,webCandidates:2,rejected:{unopened:1,future:0,duplicate:0,invalid:0,undated:0},acceptedMcp:0,mcpResults:0},unverifiedSources:[{id:'W2',title:'Candidate annual note',url:'https://example.com/candidate',publishedOn:'2026-12-01',period:'FY26',reason:'no_open_receipt',finding:'Not verified'}]}};
 render(<ResearchWorkspace initialId={id}/>);await screen.findByText(/自主研究 · 证据校验/);expect(screen.getByText(/未通过校验的候选来源/)).toBeTruthy();fireEvent.click(screen.getByRole('button',{name:'查看 AI 草稿'}));expect(screen.getByText('Autonomous overview')).toBeTruthy();expect(screen.getByText('Generated business')).toBeTruthy();expect(row.draft.summary).toBe('');
});

const coverageFixture=(status:ResearchRiskCoverage['status']):ResearchRiskCoverage=>({
 asOf:'2026-12-28',checkedAt:at,status,
 exposures:[{id:'E1',kind:'country',name:'Example market exposure',basis:'Filed disclosure supports exposure.',sourceIds:['R1']}],
 rows:[{category:'law_regulation',window:'90d',status:status==='checked'?'found':'inconclusive',exposureIds:['E1'],sourceIds:['R1'],eventIds:['T1'],receiptIds:['M1'],reason:'Fixture coverage reasoning'}],
 events:[{id:'T1',identity:'Illustrative licence review',category:'law_regulation',direction:'negative',status:'proposed',disclosedOn:'2026-12-15',occurrenceOn:null,effectiveOn:null,relativeDeadline:{baseEvent:'Final approval',offsetDays:90,baseDate:null,sourceIds:['R1']},sourceIds:['R1','R2'],materiality:'Potential licensing friction',trigger:'Verify official approval'}],
 sources:[{id:'R1',title:'Verified regulatory filing',url:'https://example.org/filing',publisher:'Example regulator',publishedOn:'2026-12-15',documentId:'D-1',finding:'Filing supports the event',retrievedAt:at},{id:'R2',title:'Unopened candidate',url:'https://example.org/candidate',publisher:'Example news',publishedOn:'2026-12-15',documentId:'D-2',finding:'Not verified',retrievedAt:at}],
 receipts:[{id:'M1',phase:'main',kind:'openPage',queries:[],url:'https://example.org/filing',at},{id:'M2',phase:'recall',kind:'search',queries:[],url:null,at}],
 recall:{status:status==='checked'?'no-new-candidate':'partial',reason:'Second strategy checked official source',candidateIds:[]}
});
it('shows partial V4 job without falsely marking completion; explicit application keeps risk coverage with the new draft and versions separate',async()=>{
 const confirm=vi.spyOn(window,'confirm').mockReturnValue(false);
 const old=emptyResearch('Visa');old.asOf='2026-11-30';
 const oldVersion={version:1,at,draft:old};
 row={id,symbol:'V',revision:2,createdAt:at,updatedAt:at,draft:emptyResearch('Visa'),reviewed:oldVersion,versions:[oldVersion]};
 job={id:'job4',researchId:id,symbol:'V',revision:2,asOf:'2026-12-28',status:'partial',createdAt:at,updatedAt:at,attempt:1,chapters:Object.fromEntries(RESEARCH_SECTIONS.map(k=>[k,{summary:'Partial '+k,claims:[],evidence:[],gaps:[],checks:[]}])),models:{},workflowVersion:4,phase:'recall',coverage:coverageFixture('partial')};
 render(<ResearchWorkspace initialId={id}/>);
 await screen.findByText('AI Research Queue · partial');
 expect(screen.getByRole('alert').textContent).toContain('风险覆盖不完整');
 expect(screen.getByRole('button',{name:'重试独立遗漏复查'})).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'查看 AI 草稿'}));
 expect(screen.getByText('风险与催化剂覆盖检查')).toBeTruthy();
 expect(screen.getByText('Partial business')).toBeTruthy();
 expect(screen.getByText('基准日未确认，不推定日历日期。',{exact:false})).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'应用不完整草稿'}));
 expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining('覆盖不完整'));
 expect(fetchMock.mock.calls.filter(c=>c[1]?.method==='POST')).toHaveLength(0);
 confirm.mockReturnValue(true);fireEvent.click(screen.getByRole('button',{name:'应用不完整草稿'}));
 await waitFor(()=>expect(row!.draft.riskCoverage?.status).toBe('partial'));
 fireEvent.click(screen.getByRole('button',{name:'收起 AI 草稿'}));
 fireEvent.click(screen.getByRole('button',{name:'Risks & questions'}));
 expect(screen.getByText('当前草稿 · AI 覆盖快照',{exact:false})).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'版本历史'}));fireEvent.click(screen.getByRole('button',{name:/v1 ·/}));
 expect(screen.getByText('本版本尚无风险覆盖检查快照。旧版研究与人工内容保持原样。')).toBeTruthy();
 expect(screen.queryByText('风险与催化剂覆盖检查')).toBeNull();
 expect(row!.versions[0].draft.riskCoverage).toBeUndefined();
});
it('shows checked coverage as non-exhaustive and reveals only verified source links, genuine trace and missing query disclosure',async()=>{
 const draft=emptyResearch('Visa');draft.asOf='2026-12-28';draft.riskCoverage=coverageFixture('checked');
 row={id,symbol:'V',revision:1,createdAt:at,updatedAt:at,draft,reviewed:null,versions:[]};
 render(<ResearchWorkspace initialId={id}/>);
 await screen.findByText(/已执行覆盖检查（非穷尽保证）/);
 fireEvent.click(screen.getByRole('button',{name:'查看风险与催化剂覆盖 →'}));
 expect(screen.getByText('已完成覆盖检查')).toBeTruthy();
 expect(screen.getByText('Illustrative licence review')).toBeTruthy();
 const sourceSummary=screen.getByText(/原文来源与真实工具回执/);
 fireEvent.click(sourceSummary);
 expect(screen.getByText('Verified regulatory filing ↗').closest('a')?.href).toBe('https://example.org/filing');
 expect(screen.getByText('Unopened candidate（无已核实原文链接）').closest('a')).toBeNull();
 expect(screen.getByText('工具未返回实际查询文本，无法核实检索词。')).toBeTruthy();
 expect(screen.getByText('Second strategy checked official source')).toBeTruthy();
});

it('offers checkpoint retry for failed reconciliation but new research for an already reconciled partial result',async()=>{
 row={id,symbol:'V',revision:1,createdAt:at,updatedAt:at,draft:emptyResearch('Visa'),reviewed:null,versions:[]};
 const fixture=coverageFixture('partial');fixture.recall.candidateIds=['T1'];
 job={id:'job4',researchId:id,symbol:'V',revision:1,asOf:'2026-12-28',status:'partial',createdAt:at,updatedAt:at,attempt:1,chapters:{},models:{},workflowVersion:4,phase:'reconcile',coverage:fixture};
 const {unmount}=render(<ResearchWorkspace initialId={id}/>);
 await screen.findByRole('button',{name:'重试遗漏补充分析'});unmount();
 job={...job,coverage:{...fixture,reconciliation:{overviewAddendum:'Checked one additional event',riskClaims:[{kind:'evidence',statement:'Verified fact',evidenceIds:['R1'],eventIds:['T1']}],checks:['Follow official notice']}}};
 render(<ResearchWorkspace initialId={id}/>);await screen.findByText(/本次已结束/);
 expect(screen.queryByRole('button',{name:'重试遗漏补充分析'})).toBeNull();
 expect((screen.getByRole('button',{name:'AI Research'}) as HTMLButtonElement).disabled).toBe(false);
});
it('links to recorded source alias only when the actual openPage receipt matches it',async()=>{
 const draft=emptyResearch('Visa');draft.asOf='2026-12-28';draft.riskCoverage=coverageFixture('checked');
 draft.riskCoverage.sources[0].url='https://example.org/canonical';
 draft.riskCoverage.sources[0].aliases=['https://example.org/filing','https://example.org/unopened'];
 row={id,symbol:'V',revision:1,createdAt:at,updatedAt:at,draft,reviewed:null,versions:[]};
 render(<ResearchWorkspace initialId={id}/>);await screen.findByText(/已执行覆盖检查（非穷尽保证）/);
 fireEvent.click(screen.getByRole('button',{name:'查看风险与催化剂覆盖 →'}));
 fireEvent.click(screen.getByText(/原文来源与真实工具回执/));
 expect(screen.getByText('Verified regulatory filing ↗').closest('a')?.href).toBe('https://example.org/filing');
 expect(document.querySelector('a[href="https://example.org/canonical"]')).toBeNull();
 expect(document.querySelector('a[href="https://example.org/unopened"]')).toBeNull();
});
