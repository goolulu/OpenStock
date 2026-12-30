import {describe,it,expect} from 'vitest';
import {requiredCoverage,validateCoverage,mergeCoverage,finalizeCoverage,markCoveragePartial,riskCoverageInputSchema,researchRiskCoverageSchema,recallPrompt,coveragePrompt} from '@/lib/research-coverage';
import {captureWebSearch,type ResearchTrace} from '@/lib/decision-public-research';
import {autonomousResearchV4Schema,autonomousResearchV4Prompt} from '@/lib/research-agent';
import {z} from 'zod';
const asOf='2026-12-29',at='2026-12-30T10:00:00Z';
const url='https://example.com/filing',source={id:'R1',title:'Official disclosure',publisher:'Agency',publishedOn:'2026-12-22',documentId:'A-1',finding:'Disclosed public fact',url};
const exp={id:'E1',kind:'country',name:'Region A',basis:'Published exposure basis',sourceIds:['R1']};
const event:z.infer<typeof riskCoverageInputSchema>['events'][number]={id:'T1',identity:'Public rule A-1',category:'law_regulation',direction:'negative',status:'enrolled',disclosedOn:'2026-12-22',occurrenceOn:'2026-12-22',effectiveOn:null,relativeDeadline:{baseEvent:'Enactment',offsetDays:90,baseDate:null,sourceIds:['R1']},sourceIds:['R1'],materiality:'Potential market access and earnings effect',trigger:'Verify enactment'};
const rows=requiredCoverage.map(r=>({...r,status:'none-found',exposureIds:['E1'],sourceIds:['R1'],eventIds:[],queries:['verified '+r.category+' '+r.window],reason:'Checked public source, no additional verified item'}));
const raw=()=>structuredClone({sources:[source],exposures:[exp],events:[event],rows:rows.map(r=>r.category==='law_regulation'?{...r,status:'found',eventIds:['T1']}:r)});
const trace=():ResearchTrace=>({webUrls:[url],openedWebUrls:[url],webCalls:12,mcpEvidence:[],webReceipts:[{id:'open',kind:'openPage',queries:[],url,at},...rows.map((r,i)=>({id:'search'+i,kind:'search' as const,queries:r.queries,url:null,at}))]});
const valid=()=>validateCoverage(raw(),trace(),asOf,at,'main');
describe('risk exposure coverage receipts',()=>{
 it('bounded provider schemas avoid unsupported allOf, preserve autonomous research and no ticker-specific search terms',()=>{
    const json=JSON.stringify(z.toJSONSchema(autonomousResearchV4Schema,{target:'draft-7'}));expect(json).not.toContain('"allOf"');expect(autonomousResearchV4Prompt('TEST',asOf)).toContain('自主');expect(coveragePrompt('TEST',asOf)).not.toMatch(/AMAT|PRAX|MATCH Act/);
 });
 it('records search query strictly from completed tool events, including started metadata, not pending actions or model queries',()=>{
    const t:ResearchTrace={webUrls:[],openedWebUrls:[],webCalls:0,mcpEvidence:[]},seen=new Set<string>(),started=new Map<string,Record<string,unknown>>();
    captureWebSearch(t,{id:'s',action:{type:'search',query:'real query'}},false,seen,started);expect(t.webReceipts).toBeUndefined();
    captureWebSearch(t,{id:'s',action:null},true,seen,started);captureWebSearch(t,{id:'s',action:{type:'search',queries:['real query','real second']}},true,seen,started);
    expect(t.webCalls).toBe(1);expect(t.webReceipts).toMatchObject([{kind:'search',queries:['real query','real second']}]);
 });
 it('maps real queries and opened source receipts, distinguishes a bounded search from semantic proof',()=>{
    const c=valid();expect(c.status).toBe('pending');expect(c.events[0]).toMatchObject({status:'enrolled',effectiveOn:null,relativeDeadline:{baseDate:null,offsetDays:90}});
    expect(c.rows.filter(r=>r.status==='found')).toHaveLength(2);expect(c.rows.filter(r=>r.status==='none-found')).toHaveLength(9);expect(c.rows.every(r=>r.receiptIds.length===2)).toBe(true);
    expect(researchRiskCoverageSchema.safeParse(c).success).toBe(true);
 });
 it('missing categories, none-found without actual query/open, and unsupported not-applicable are inconclusive',()=>{
    const r=raw(),t=trace();r.rows=r.rows.slice(0,3);r.rows[0]={...r.rows[0],status:'not-applicable',exposureIds:[]};r.rows[1]={...r.rows[1],queries:['invented query']};
    const c=validateCoverage(r,t,asOf,at,'main');expect(c.status).toBe('partial');expect(c.rows).toHaveLength(11);expect(c.rows[0].status).toBe('inconclusive');expect(c.rows[1].status).toBe('inconclusive');expect(c.rows[1].receiptIds).toEqual(['main_1']);
    const noMetadata=validateCoverage(raw(),{...t,webReceipts:[]},asOf,at,'main');expect(noMetadata.rows.every(r=>r.status==='inconclusive')).toBe(true);expect(noMetadata.events).toHaveLength(1);
 });
 it('rejects an identical generic query/open pair reused by every negative row and preserves a distinct actual query',()=>{
    const r=raw(),t=trace();r.rows=r.rows.map(x=>({...x,queries:['generic query']}));t.webReceipts=[{id:'search',kind:'search',queries:['generic query'],url:null,at},{id:'open',kind:'openPage',queries:[],url,at}];
    let c=validateCoverage(r,t,asOf,at,'main');expect(c.rows.filter(x=>x.status==='none-found')).toHaveLength(0);expect(c.rows.filter(x=>x.status==='inconclusive')).toHaveLength(9);
    r.rows[0].queries.push('distinct company 30d query');t.webReceipts.push({id:'distinct',kind:'search',queries:['distinct company 30d query'],url:null,at});
    c=validateCoverage(r,t,asOf,at,'main');expect(c.rows.filter(x=>x.status==='none-found')).toHaveLength(1);expect(c.rows[0].status).toBe('none-found');
 });
 it('allows old disclosure with recent occurrence or effective date, rejects all-old dates and future statuses',()=>{
    const r=raw();r.events=[
      {...event,id:'T1',status:'effective',disclosedOn:'2026-01-01',occurrenceOn:'2026-01-01',effectiveOn:'2026-12-22',relativeDeadline:null},
      {...event,id:'T2',identity:'Old announcement recent occurrence',status:'occurred',disclosedOn:'2026-01-01',occurrenceOn:'2026-12-20',relativeDeadline:null},
      {...event,id:'T3',identity:'All-old event',disclosedOn:'2026-01-01',occurrenceOn:'2026-01-02',relativeDeadline:null},
      {...event,id:'T4',identity:'Impossible future passed',status:'passed',occurrenceOn:'2027-01-01',relativeDeadline:null}];
    r.rows=r.rows.map(x=>x.category==='law_regulation'?{...x,eventIds:['T1','T2']}:x);
    const c=validateCoverage(r,trace(),asOf,at,'main');expect(c.events.map(e=>e.id)).toEqual(['T1','T2']);expect(c.rows.filter(x=>x.category==='law_regulation').every(x=>x.status==='found')).toBe(true);expect(c.rejectedEvents?.map(x=>x.identity)).toEqual(['All-old event','Impossible future passed']);
 });
 it('retains inconclusive independent recall for negative main coverage rather than showing a false negative',()=>{
    const main=valid(),r=raw();r.rows[0].queries=['unverified recall query'];r.rows[1].status='not-applicable';const mainNA={...main,rows:main.rows.map((x,i)=>i===0?{...x,status:'not-applicable' as const}:x)};
    const recall=validateCoverage(r,trace(),asOf,at,'recall');expect(recall.rows[0].status).toBe('inconclusive');
    expect(mergeCoverage(main,recall,'partial','fixture',100).rows[0].status).toBe('inconclusive');expect(mergeCoverage(mainNA,recall,'partial','fixture',100).rows[0].status).toBe('inconclusive');
 });
 it('rejects invalid, future/unopened sources, stale/invalid event dates and fabricated conditional dates',()=>{
    const r=raw();r.sources.push({...source,id:'R2',publishedOn:'2026-02-30'},{...source,id:'R3',publishedOn:'2027-01-01'},{...source,id:'R4',url:'https://example.com/unopened'});r.events.push({...event,id:'T2',sourceIds:['R2']},{...event,id:'T3',disclosedOn:'2026-01-01',occurrenceOn:'2026-01-02'},{...event,id:'T4',effectiveOn:'2027-03-22'},{...event,id:'T5',occurrenceOn:'2026-02-31'},{...event,id:'T6',status:'enacted',occurrenceOn:'2027-01-01'});
    const c=validateCoverage(r,trace(),asOf,at,'main');expect(c.sources.map(s=>s.id)).toEqual(['R1']);expect(c.events.map(e=>e.id)).toEqual(['T1']);expect(c.status).toBe('partial');
 });
 it('deduplicates document identity and maintains claim/source mapping with separate critical cap',()=>{
    const r=raw(),duplicateUrl='https://example.com/mirror';r.sources.push({...source,id:'R2',url:duplicateUrl,finding:'Additional finding'});r.events[0].sourceIds=['R1','R2'];const t=trace();t.openedWebUrls!.push(duplicateUrl);const c=validateCoverage(r,t,asOf,at,'main');
    expect(c.sources).toHaveLength(1);expect(c.sources[0]).toMatchObject({id:'R1',aliases:[duplicateUrl]});expect(c.sources[0].finding).toContain('Additional finding');expect(c.events[0].sourceIds).toEqual(['R1']);
 });
 it('supports material positive and negative events and forward catalysts, independent of direction',()=>{
    const r=raw();r.events.push({...event,id:'T2',identity:'Disclosed approval milestone',direction:'positive',category:'forward_catalysts',status:'scheduled',occurrenceOn:'2027-01-29',effectiveOn:null,relativeDeadline:null});r.rows=r.rows.map(x=>x.category==='forward_catalysts'?{...x,status:'found',eventIds:['T2']}:x);
    const c=validateCoverage(r,trace(),asOf,at,'main');expect(c.events.map(e=>e.direction)).toEqual(['negative','positive']);expect(c.rows.at(-1)?.eventIds).toEqual(['T2']);
 });
 it('retains independently known effective date even if occurrence unknown and allows cross-category receipt associations',()=>{
    const r=raw();r.events.push({...event,id:'T4',identity:'Effective easing rule',category:'sanctions_access',direction:'positive',status:'effective',occurrenceOn:null,effectiveOn:'2026-12-22',relativeDeadline:null});
    r.rows=r.rows.map(x=>x.category==='material_news'?{...x,status:'found',eventIds:['T4']}:x);
    const c=validateCoverage(r,trace(),asOf,at,'main');expect(c.events.find(e=>e.id==='T4')).toMatchObject({status:'effective',effectiveOn:'2026-12-22',occurrenceOn:null});expect(c.rows.filter(x=>x.category==='material_news').every(x=>x.status==='found'&&x.eventIds.includes('T4'))).toBe(true);expect(c.rows.filter(x=>x.category==='sanctions_access').every(x=>x.status==='inconclusive')).toBe(true);
 });
 it('retains sourced forward milestones with unknown exact date without scoring the 180-day window',()=>{
    const r=raw();r.events.push({...event,id:'T3',identity:'Public quarter milestone',category:'forward_catalysts',direction:'positive',status:'scheduled',occurrenceOn:null,effectiveOn:null,relativeDeadline:null,trigger:'Expected Q1, exact day not provided'});r.rows=r.rows.map(x=>x.category==='forward_catalysts'?{...x,status:'found',eventIds:['T3']}:x);
    const c=validateCoverage(r,trace(),asOf,at,'main');expect(c.status).toBe('partial');expect(c.events.find(e=>e.id==='T3')).toMatchObject({timingUnverified:true,occurrenceOn:null,effectiveOn:null});expect(c.rows.at(-1)).toMatchObject({status:'inconclusive',eventIds:['T3']});
 });
 it('requires a current actual anchor, reuses exact previously verified public source without inventing a reread and rejects missing primary',()=>{
    const prior={url:'https://example.com/prior',publishedOn:'2026-12-23',title:'Prior filing',finding:'Originally verified context',retrievedAt:'2026-12-29T12:00:00Z'};
    const r=raw();r.sources.push({...source,id:'R2',url:prior.url,publishedOn:prior.publishedOn,finding:'Unverified new claim about old filing'},{...source,id:'R3',url:'https://example.com/missing'});
    r.events=[{...event,id:'T1',sourceIds:['R1','R2']},{...event,id:'T2',identity:'Missing supplemental source',sourceIds:['R1','R3']},{...event,id:'T3',identity:'Missing primary',sourceIds:['R3','R1']}];r.rows=r.rows.map(x=>x.category==='law_regulation'?{...x,status:'found',eventIds:['T1','T2','T3']}:x);
    const c=validateCoverage(r,trace(),asOf,at,'recall',[prior]);
    expect(c.sources.find(s=>s.id==='R2')).toMatchObject({finding:prior.finding,retrievedAt:prior.retrievedAt,originPhase:'main'});
    expect(c.events.find(e=>e.id==='T1')?.sourceIds).toEqual(['R1','R2']);
    expect(c.events.find(e=>e.id==='T2')).toMatchObject({evidencePartial:true,sourceIds:['R1'],missingSourceIds:['recall_R3']});
    expect(c.events.some(e=>e.id==='T3')).toBe(false);expect(c.rejectedEvents?.some(e=>e.identity==='Missing primary')).toBe(true);expect(c.rows.filter(x=>x.category==='law_regulation').every(x=>x.status==='inconclusive')).toBe(true);
 });
 it('independent no-new-candidate fixture never triggers reconciliation or fabricates a claim',()=>{
    const main=valid(),recall=validateCoverage({...raw(),events:[],rows},trace(),asOf,at,'recall');const merged=mergeCoverage(main,recall,'No new candidates','fixture',100);
    expect(merged.recall.candidateIds).toEqual([]);expect(merged.recall.status).toBe('no-new-candidate');expect(finalizeCoverage(merged).status).toBe('checked');expect(recallPrompt('TEST',asOf,main)).not.toMatch(/AMAT|PRAX|MATCH Act/);expect(recallPrompt('TEST',asOf,main)).toContain('立即实际打开最权威的原始公开文件');expect(recallPrompt('TEST',asOf,main)).toContain('预留至少后半段时间');
 });
 it('adds validated new candidate, rejects unsupported reconciliation, preserves conflict as partial, and retains prior facts',()=>{
    const main=valid(),r=raw();r.events=[{...event,id:'T2',status:'enacted',occurrenceOn:'2026-12-23',relativeDeadline:null}];r.rows=r.rows.map(x=>x.status==='found'?{...x,eventIds:['T2']}:x);
    const extra=validateCoverage(r,trace(),asOf,at,'recall'),merged=mergeCoverage(main,extra,'Status conflict','fixture',100);
    expect(merged.events).toHaveLength(2);expect(merged.events[0].status).toBe('enrolled');expect(merged.status).toBe('partial');expect(merged.recall.candidateIds).toHaveLength(1);
    expect(finalizeCoverage(merged,{overviewAddendum:'fake',riskClaims:[{kind:'evidence',statement:'Unsupported',evidenceIds:['R99'],eventIds:merged.recall.candidateIds}],checks:['Check']}).status).toBe('partial');
    const reconciled=finalizeCoverage(merged,{overviewAddendum:'Untrusted prose',riskClaims:[{kind:'inference',statement:'Status conflict pending verification',evidenceIds:['R1'],eventIds:merged.recall.candidateIds}],checks:['Check public register']});expect(reconciled.status).toBe('partial');
    const withCaveat=finalizeCoverage(merged,{overviewAddendum:'Untrusted',riskClaims:[{kind:'evidence',statement:'Grounded conflict',evidenceIds:['R1'],eventIds:merged.recall.candidateIds},{kind:'unknown',statement:'Approval cannot be confirmed',evidenceIds:['R1'],eventIds:merged.recall.candidateIds}],checks:['Check official source']});expect(withCaveat.recall.status).toBe('reconciled');expect(withCaveat.reconciliation?.riskClaims[1].kind).toBe('unknown');expect(withCaveat.reconciliation?.overviewAddendum).not.toContain('Approval cannot be confirmed');
    const caveatOnly=finalizeCoverage(merged,{overviewAddendum:'Untrusted',riskClaims:[{kind:'unknown',statement:'No basis',evidenceIds:['R1'],eventIds:merged.recall.candidateIds}],checks:['Check']});expect(caveatOnly.reconciliation).toBeUndefined();expect(caveatOnly.status).toBe('partial');
expect(reconciled.reconciliation?.overviewAddendum).toContain('[R1]');expect(reconciled.reconciliation?.overviewAddendum).not.toContain('Untrusted prose');
    expect(markCoveragePartial(main,'recall timeout').events).toEqual(main.events);
 });
});
