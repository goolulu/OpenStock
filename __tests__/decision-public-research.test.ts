import {describe,it,expect,vi} from 'vitest';
vi.mock('server-only',()=>({}));
import {researchPrompt,collectResearch,publicUrl} from '@/lib/decision-public-research';
import {runDecisionCommittee,runCodexSeat} from '@/lib/services/decision-codex';
import type {CommitteeInput} from '@/lib/decision-committee';
const input:CommitteeInput={symbol:'V',revision:1,asOf:'2026-12-28T01:00:00Z',thesis:'crypto private account SECRET123',invalidation:'PRIVATE',assumptions:'rate',valuation:'PRIVATE',evidence:[{id:'P1',label:'secret position',date:'2026-12-24',detail:'PRIVATE POSITION'}],researchEnabled:true};
const source={title:'Official statement',url:'https://www.federalreserve.gov/example.htm',publishedOn:'2026-12-23',finding:'Public fact from actual source'};
const trace={webCalls:2,webUrls:[source.url],mcpEvidence:[]};
const config={url:'ws://100.64.0.1:4500',token:'x'.repeat(40),cwd:'/private/work',owner:'owner',activeResearch:true};
const opinion={summary:'Evidence limited',claims:[{statement:'Public fact',kind:'evidence',evidenceIds:['W1']}],risks:[],whatChangesView:[]};
const chair={conclusion:'Unknown',bias:'insufficient-evidence',claims:opinion.claims,disagreements:[],nextChecks:['Check data'],suggestedThesis:'Proposed thesis'};
describe('public evidence isolation and provenance',()=>{
 it('does not pass private context to the searchable seat, includes fixed public topics',()=>{
  const p=researchPrompt(input);expect(p).toContain('稳定币');expect(p).toContain('公开研究对象：V');expect(p).not.toContain('SECRET123');expect(p).not.toContain('PRIVATE');expect(p).not.toContain('P1');
 });
 it('requires observed source URLs and valid dates, handles missing publication date without inventing one',()=>{
  const r=collectResearch({sources:[source,{...source,url:'https://unknown.example/a'},{...source,publishedOn:'2027-01-01'},{...source,publishedOn:'2026-02-30'},{...source,publishedOn:null,finding:'Another source fact'}],gaps:[]},trace,input,input.asOf);
  expect(r.evidence.map(e=>e.id)).toEqual(['P1','W1','W2']);expect(r.evidence[2].date).toBe('发布日期未核实');expect(r.research?.status).toBe('partial');
  expect(publicUrl('http://127.0.0.1/a')).toBeNull();expect(publicUrl('https://user:secret@example.org/a')).toBeNull();expect(publicUrl('https://10.0.0.1/a')).toBeNull();
 });
 it('records no evidence as unavailable, not a successful search',()=>{
  const r=collectResearch({sources:[source],gaps:[]},{webCalls:0,webUrls:[],mcpEvidence:[]},input,input.asOf);expect(r.research?.status).toBe('unavailable');expect(r.evidence).toEqual(input.evidence);
 });
 it('first collects public data, persists it before analysis, then keeps the 3+chair seats tool-free and reuses evidence on retry',async()=>{
  let persisted:CommitteeInput|undefined;const calls:string[]=[];
  const seat=vi.fn(async(_cfg,prompt,schema,_timeout,_signal,publicResearch)=>{calls.push(publicResearch?'research':prompt.includes('你是主席')?'chair':'analyst');if(publicResearch)return {value:schema.parse({sources:[source],gaps:[]}),model:'fixture',trace};expect(persisted?.evidence.some(e=>e.id==='W1')).toBe(true);expect(prompt).toContain('W1');return {value:schema.parse(prompt.includes('你是主席')?chair:opinion),model:'fixture'};}) as unknown as typeof runCodexSeat;
  const result=await runDecisionCommittee(config,input,async()=>{},seat,{saveResearch:async value=>{persisted=value;}});
  expect(calls).toEqual(['research','analyst','analyst','analyst','chair']);expect(result.chair.claims[0].evidenceIds).toEqual(['W1']);calls.length=0;
  await runDecisionCommittee(config,persisted!,async()=>{},seat);expect(calls).toEqual(['analyst','analyst','analyst','chair']);
 });
});
