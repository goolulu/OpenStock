import {describe,it,expect} from 'vitest';
import {analyzeReviewOptions,parseReviewOption} from '@/lib/review-option-analysis';
import {buildReviewMarketContexts,reviewCutoffs,reviewResearchPrompt,collectReviewResearch,augmentReviewMarketFromMcp,reviewResearchSchema} from '@/lib/review-research';
import {reviewAiPrompt,validateReviewResult} from '@/lib/services/trade-review-jobs';
import type {ReviewFill,ReviewAiSnapshot} from '@/lib/trade-review';
import {emptyReviewMemo,reviewMetrics} from '@/lib/trade-review';
import {vi} from 'vitest';
vi.mock('server-only',()=>({}));
vi.mock('@/lib/services/decision-codex',()=>({runCodexSeat:vi.fn()}));
const base:ReviewFill={key:'PRIVATE-EXEC-1',conid:'private-id-old',date:'2026-10-15',time:'2026-10-15T14:00:00Z',symbol:'AMAT 270917P00340000',underlying:'AMAT',appSymbol:'AMAT',asset:'OPT',currency:'USD',fx:1,multiplier:100,side:'SELL',quantity:1,price:36,openClose:'open',realizedBase:0,commission:-.8,commissionCurrency:'USD'};
const close:ReviewFill={...base,key:'PRIVATE-EXEC-2',date:'2026-11-25',time:'2026-11-25T14:00:00Z',side:'BUY',price:85,openClose:'close',realizedBase:-4901.66,commission:-.86};
const roll:ReviewFill={...base,key:'PRIVATE-EXEC-3',conid:'private-id-new',symbol:'AMAT 280121P00340000',date:close.date,time:'2026-11-25T14:01:00Z',price:93};
const fills=[base,close,roll];
const cutoffs=reviewCutoffs(fills);
const bars=Array.from({length:100},(_,i)=>{const time=new Date(Date.UTC(2026,7,20+i)).toISOString().slice(0,10);return {time,open:300+i,close:301+i,high:303+i,low:299+i,volume:1000};});
const histories=new Map([['AMAT',{source:'FMP',currency:'USD',bars}]]);
const markets=buildReviewMarketContexts(cutoffs,histories);
const url='https://ir.example.com/result',future='https://ir.example.com/future',unopened='https://ir.example.com/unopened';
const answer=reviewResearchSchema.parse({sources:[
 {symbol:'AMAT',cutoff:base.date,kind:'earnings',title:'Fixture filing',url,publishedOn:'2026-10-01',dataAsOf:'2026-09-30',finding:'Fixture pretrade facts'},
 {symbol:'AMAT',cutoff:base.date,kind:'earnings',title:'Future',url:future,publishedOn:'2026-10-16',dataAsOf:'2026-10-15',finding:'Future'},
 {symbol:'AMAT',cutoff:base.date,kind:'valuation',title:'Unknown URL',url:unopened,publishedOn:'2026-10-01',dataAsOf:'2026-09-30',finding:'Unopened'},
 {symbol:'AMAT',cutoff:close.date,kind:'news',title:'Same day',url,publishedOn:close.date,dataAsOf:'2026-11-24',finding:'Not safe same day'},
 {symbol:'AMAT',cutoff:close.date,kind:'news',title:'Unknown date',url,publishedOn:null,dataAsOf:'2026-11-24',finding:'Not dated'}
],gaps:[]});
const trace={webUrls:[url,future,unopened],openedWebUrls:[url,future],webCalls:3,mcpEvidence:[]};
const research=collectReviewResearch(answer,trace,cutoffs,'2026-12-28T03:00:00Z');
const snapshot:ReviewAiSnapshot={evidenceVersion:2,mode:'unplanned',asOf:base.date,fills,approval:null,retrospectiveReason:'PRIVATE-THESIS: think low PE',metrics:reviewMetrics({id:'private-group',fills,mode:'unplanned',memo:emptyReviewMemo(),closedConfirmed:false,currency:'USD',approval:null} as never,fills),market:null,cutoffs,marketContexts:markets,optionAnalysis:analyzeReviewOptions(fills,'USD'),research};
const result={decisionQuality:'supported',decisionBasis:'Historical evidence supports one claim',executionReview:'Separate entry and roll',outcomeReview:'Open chain',unknowns:[],lessons:['Evaluate downside'],nextRules:['Set rule before order'],suggestedTags:[],stages:[{symbol:'AMAT',date:base.date,type:'entry',assessment:'supported',evidenceIds:['M1','W1'],reasoning:'Contemporaneous evidence',risk:'Option exposure',alternative:'Compare defined risk'},{symbol:'AMAT',date:close.date,type:'roll',assessment:'insufficient',evidenceIds:['M2'],reasoning:'Roll evidence insufficient',risk:'Longer exposure',alternative:'Compare exit'}]};
describe('review v2 point-in-time quality',()=>{
 it('computes actual short put roll cash flows separately from realized P/L and new/chain break-even',()=>{
    expect(parseReviewOption(base.symbol)).toEqual({root:'AMAT',expiry:'2027-09-17',strike:340,right:'P'});
    const o=analyzeReviewOptions(fills,'USD')!;
    expect(o.legs[0]).toMatchObject({grossCash:-4900,grossClosedPnl:-4900,brokerRealizedBase:-4901.66,remaining:0,openingBreakEven:304,openingMaxLoss:30400,openingAssignmentNotional:34000});
    expect(o.legs[1]).toMatchObject({grossCash:9300,remaining:-1,standaloneBreakEven:247,standaloneMaxLoss:24700,standaloneAssignmentNotional:34000});
    expect(o.rolls[0]).toMatchObject({creditBeforeFees:800,extensionDays:126,strikeChange:0});
    expect(o.chain).toMatchObject({netPremiumCash:4400,effectivePremiumPerShare:44,effectiveBreakEven:296,maxLossAtZero:29600,remainingQuantity:1});
    expect(analyzeReviewOptions([base],'USD')?.legs[0].standaloneBreakEven).toBe(304);
    expect(analyzeReviewOptions([{...base,multiplier:null}],'USD')?.legs[0].standaloneBreakEven).toBeNull();
    expect(analyzeReviewOptions([{...base,symbol:'AMAT 270917C00340000'}],'USD')?.legs[0].unlimitedRisk).toBe(true);
    expect(analyzeReviewOptions([...fills,{...roll,key:'stock',asset:'STK',symbol:'AMAT',conid:'stock',multiplier:1}],'USD')?.chain).toBeNull();
 });
 it('uses underlying historical data independently at every execution date; never same-day or later',()=>{
    expect(cutoffs).toEqual([{symbol:'AMAT',currency:'USD',date:'2026-10-15'},{symbol:'AMAT',currency:'USD',date:'2026-11-25'}]);
    expect(markets.map(m=>m.barDate)).toEqual(['2026-10-14','2026-11-24']);
    expect(markets[0].priorClose).not.toBe(markets[1].priorClose);
    expect(buildReviewMarketContexts(cutoffs,new Map())[0].priorClose).toBeNull();
    const missing=buildReviewMarketContexts(cutoffs,new Map());
    const mcp={...trace,mcpEvidence:[{id:'',label:'fixture',date:'',detail:JSON.stringify([{type:'text',text:JSON.stringify({symbol:'AMAT',timeframe:'1d',source:'FMP',currency:'USD',bars})}])}]};
    expect(augmentReviewMarketFromMcp(missing,cutoffs,mcp).map(m=>m.barDate)).toEqual(['2026-10-14','2026-11-24']);
 });
 it('isolates public research prompt, requires opened source and strict known pre-cutoff dates',()=>{
    const p=reviewResearchPrompt(cutoffs);
    expect(p).toContain('AMAT');expect(p).toContain(close.date);expect(p).not.toContain('PRIVATE-');expect(p).not.toContain(base.symbol);expect(p).not.toContain('340000');
    expect(research.sources).toHaveLength(1);expect(research.sources[0]).toMatchObject({id:'W1',cutoff:base.date,url});
    expect(research.status).toBe('partial');expect(research.gaps.join(' ')).toContain('4 项');
    const closed=reviewAiPrompt(snapshot);expect(closed).toContain('PRIVATE-THESIS');expect(closed).not.toContain('PRIVATE-EXEC');expect(closed).not.toContain('private-id-old');expect(closed).toContain('effectiveBreakEven');
 });
 it('allows evidence-supported unplanned logic but downgrades invalid or future citations',()=>{
    const checked=validateReviewResult(snapshot,result);expect(checked.decisionQuality).toBe('supported');expect(checked.suggestedTags).toContain('No pre-trade plan');
    const invalid=validateReviewResult(snapshot,{...result,stages:[{...result.stages[0],evidenceIds:['M2','W1']}]});
    expect(invalid.decisionQuality).toBe('insufficient');expect(invalid.stages?.[0].evidenceIds).toEqual([]);
    expect(validateReviewResult(snapshot,{...result,stages:[{...result.stages[0],date:close.date,evidenceIds:['W1']}]}).decisionQuality).toBe('insufficient');
    expect(validateReviewResult(snapshot,{...result,stages:[]}).decisionQuality).toBe('insufficient');
 });
});
