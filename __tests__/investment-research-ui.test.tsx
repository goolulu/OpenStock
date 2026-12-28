// @vitest-environment jsdom
import React from 'react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import ResearchWorkspace from '@/components/research/ResearchWorkspace';
import {emptyResearch,brief,RESEARCH_SECTIONS,type ResearchRecord,type ResearchJobView} from '@/lib/investment-research';
vi.mock('next/link',()=>({default:({href,children,...props}:React.ComponentProps<'a'>)=><a href={href} {...props}>{children}</a>}));
const id='3fd1e075-bad7-468c-a5ae-05acb91db965',at='2026-12-28T06:00:00Z';
let row:ResearchRecord|undefined,job:ResearchJobView|null;
const fetchMock=vi.fn(async(path:string,init?:RequestInit)=>{
 if(init?.method==='POST'){
 const b=JSON.parse(init.body as string);
 if(b.action==='create')row={id,symbol:b.symbol,revision:1,createdAt:at,updatedAt:at,draft:emptyResearch(b.company,b.industry),reviewed:null,versions:[]};
 if(b.action==='save')row={...row!,revision:row!.revision+1,draft:b.draft};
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
