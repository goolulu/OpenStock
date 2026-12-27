// @vitest-environment jsdom
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import React from 'react';
import DecisionWorkspace from '@/components/decision/DecisionWorkspace';
import {emptyDecision,type DecisionRecord,type DecisionList,type DecisionContext,type DeletedDecision} from '@/lib/investment-decision';
vi.mock('next/link',()=>({default:({href,children,...props}:React.ComponentProps<'a'>)=><a href={href} {...props}>{children}</a>}));
const id='3fd1e075-bad7-468c-a5ae-05acb91db965',at='2026-12-24T00:00:00Z';
let record:DecisionRecord|undefined;let archived:DecisionRecord|undefined;let trash:DeletedDecision[]=[];
const context:DecisionContext={nav:150000,cash:52500,currency:'USD',reportDate:'2026-12-24',positionDate:'2026-12-24',positionNav:150000,positionsComplete:true,weights:{AMAT:2},assets:[],optionExpiries:[],drawdown:0};
const mockFetch=vi.fn(async(input:string,init?:RequestInit)=>{
    if(input.startsWith('/api/quotes'))return Response.json({AMAT:{c:300,t:Date.parse('2026-12-24T00:00:00Z')/1000}});
    const q=new URL(input,'https://fixture.test').searchParams;
    if(init?.method==='POST'){const body=JSON.parse(init.body as string);
        if(body.action==='create'){const draft=emptyDecision();record={id,symbol:body.symbol,revision:1,createdAt:at,updatedAt:at,draft,approved:null,history:[{revision:1,at,kind:'created',text:'Decision created',snapshot:draft}]};}
        if(body.action==='save'){record={...record!,revision:record!.revision+1,draft:body.draft,history:[...record!.history,{revision:record!.revision+1,at,kind:'saved',text:'Draft revised',snapshot:body.draft}]};}
        if(body.action==='committee')return Response.json({id:'job',status:'running'});
        if(body.action==='delete'){archived=record;const item={id,symbol:record!.symbol,revision:record!.revision+1,deletedAt:at,title:record!.draft.title,approvedRevision:record!.approved?.revision??null};trash=[item];record=undefined;return Response.json(item);}
        if(body.action==='restore'){record={...archived!,revision:trash[0].revision+1};trash=[];return Response.json(record);}
        if(body.action==='approve'){record={...record!,revision:record!.revision+1,approved:{revision:record!.revision+1,at,draft:record!.draft},history:[...record!.history,{revision:record!.revision+1,at,kind:'approved',text:'Approved',snapshot:record!.draft}]};}
        return Response.json(record);
    }
    if(q.get('view')==='context')return Response.json(context);
    if(q.get('view')==='executions')return Response.json({approvals:[],executions:[],links:[],reports:[]});
    if(q.get('view')==='committee')return Response.json({enabled:false,runs:[]});
    if(q.get('view')==='evidence')return Response.json({fundamentals:[],signals:[]});
    if(q.get('id'))return Response.json(record);
    const list:DecisionList={decisions:record?[record]:[],riskLimit:3,journal:record?record.history.map(e=>({...e,id,symbol:record!.symbol})).reverse():[],epsObservations:{},trash};return Response.json(list);
});
beforeEach(()=>{record=undefined;archived=undefined;trash=[];mockFetch.mockClear();vi.stubGlobal('fetch',mockFetch);});
afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.restoreAllMocks();});
describe('Decision workspace',()=>{
 it('creates research draft, saves, approves explicitly, and preserves plan & journal tabs',async()=>{
    render(<DecisionWorkspace/>);await screen.findByText('Decision Overview');
    expect(screen.getByText('$150,000.00')).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:'New decision'}));fireEvent.change(screen.getByRole('textbox',{name:'Stock symbol'}),{target:{value:'AMAT'}});fireEvent.click(screen.getByRole('button',{name:'Create / open'}));
    await screen.findByText('AMAT · Investment decision');
    const approve=()=>screen.getByRole('button',{name:'Review & approve'}) as HTMLButtonElement;
    expect(approve().disabled).toBe(true);
    fireEvent.change(screen.getByRole('textbox',{name:'Investment thesis'}),{target:{value:'Test thesis'}});
    fireEvent.change(screen.getByRole('textbox',{name:'Invalidation criteria'}),{target:{value:'EPS below threshold'}});
    fireEvent.click(screen.getByRole('button',{name:'Save draft'}));await waitFor(()=>expect(approve().disabled).toBe(false));
    fireEvent.click(approve());await screen.findByText('Revision 3 · Approved v3');
    fireEvent.click(screen.getByRole('button',{name:'Trade Plan'}));expect(screen.getByText('Trade plan zones')).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:'Evidence & Journal'}));await screen.findByText('Decision journal');expect(screen.getAllByText('Approved').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button',{name:/Decision \/ Opportunities/}));await screen.findByText('Decision Overview');
    fireEvent.click(screen.getByRole('button',{name:'Opportunities'}));await screen.findByRole('button',{name:'AMAT'});
    fireEvent.click(screen.getByRole('button',{name:'Board view'}));expect(screen.getByRole('button',{name:/AMAT/})).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:'Risk'}));await screen.findByText('Risk settings');
 });
 it('saves the core thesis and enqueues an AI draft without requiring other fields or approving',async()=>{
    render(<DecisionWorkspace/>);await screen.findByText('Decision Overview');
    fireEvent.click(screen.getByRole('button',{name:'New decision'}));fireEvent.change(screen.getByRole('textbox',{name:'Stock symbol'}),{target:{value:'V'}});fireEvent.click(screen.getByRole('button',{name:'Create / open'}));
    await screen.findByText('V · Investment decision');fireEvent.change(screen.getByRole('textbox',{name:'Investment thesis'}),{target:{value:'Core logic'}});
    fireEvent.click(screen.getByRole('button',{name:/Generate decision draft/}));await screen.findByText('AI Investment Committee');
    const posts=mockFetch.mock.calls.filter(c=>c[1]?.method==='POST').map(c=>JSON.parse(c[1]!.body as string));expect(posts.map(p=>p.action)).toEqual(['create','save','committee']);expect(posts[2]).toEqual({action:'committee',id,revision:2,generateDraft:true});expect(record?.draft.thesis).toBe('Core logic');expect(record?.approved).toBeNull();
 });
 it('offers Delete in detail and the Journal, confirms the whole decision, then restores it from Trash',async()=>{
    const confirm=vi.spyOn(window,'confirm').mockReturnValue(false);
    render(<DecisionWorkspace/>);await screen.findByText('Decision Overview');
    fireEvent.click(screen.getByRole('button',{name:'New decision'}));fireEvent.change(screen.getByRole('textbox',{name:'Stock symbol'}),{target:{value:'HOOD'}});fireEvent.click(screen.getByRole('button',{name:'Create / open'}));
    await screen.findByText('HOOD · Investment decision');expect(screen.getByRole('button',{name:/^Delete$/})).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:/Decision \/ Opportunities/}));await screen.findByText('Decision Overview');fireEvent.click(screen.getByRole('button',{name:/^Journal$/}));
    const del=await screen.findByRole('button',{name:'Delete decision'});fireEvent.click(del);expect(confirm).toHaveBeenCalled();expect(mockFetch.mock.calls.some(c=>c[1]?.method==='POST'&&JSON.parse(c[1].body as string).action==='delete')).toBe(false);
    confirm.mockReturnValue(true);fireEvent.click(del);await screen.findByText('No journal entries yet.');
    fireEvent.click(screen.getByRole('button',{name:'Trash (1)'}));await screen.findByText('Deleted decisions');fireEvent.click(screen.getByRole('button',{name:'Restore'}));await screen.findByText('Trash is empty.');
    fireEvent.click(screen.getByRole('button',{name:/^Journal$/}));await screen.findByRole('button',{name:'HOOD'});expect(screen.getByText('Decision created')).toBeTruthy();
 });

});
