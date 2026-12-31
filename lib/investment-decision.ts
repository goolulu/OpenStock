import { z } from 'zod';
import { normalizeSymbol } from './watchlist-lists';
import type { TradePlanZone } from './trade-plan';
import type { MarketQuote } from './fmp';
import type { ExecutionLink } from './decision-executions';
import type { PortfolioSnapshot } from './ibkr-flex-core';

export const DECISION_STAGES=['watching','researching','waiting','monitoring','exited','abandoned'] as const;
export const DECISION_STAGE_LABELS:Record<(typeof DECISION_STAGES)[number],string>={watching:'Watching',researching:'Researching',waiting:'Waiting entry',monitoring:'Monitoring',exited:'Exited',abandoned:'Abandoned'};
export const MAX_DECISIONS=50, MAX_DECISION_VERSIONS=120;
const small=z.string().trim().max(160);
const long=z.string().trim().max(2000);
const price=z.number().finite().positive().max(1e9).nullable();
const value=z.number().finite().min(-1e12).max(1e12).nullable();
const percent=z.number().finite().min(0).max(100).nullable();
const date=z.union([z.iso.date(),z.literal('')]);
const url=z.union([z.literal(''),z.url({protocol:/^https?$/}).max(500)]);
const id=z.uuid();
export const decisionSymbol=z.string().transform((v,ctx)=>{const s=normalizeSymbol(v);if(s)return s;ctx.addIssue({code:'custom',message:'Invalid symbol'});return z.NEVER;});
const assumptionSchema=z.strictObject({label:small.min(1),original:value,latest:value,unit:small.max(24),observedOn:date,source:small,sourceUrl:url,epsPeriodEnd:date,operator:z.enum(['none','lt','lte','gt','gte']),threshold:value,status:z.enum(['unknown','on-track','review','invalidated'])});
const scenarioSchema=z.strictObject({name:z.enum(['bear','base','bull']),probability:percent,eps:value,pe:z.number().finite().positive().max(1000).nullable(),directTarget:price,basis:small});
const entrySchema=z.strictObject({label:small.min(1),low:price,high:price,limit:price,quantity:z.number().int().min(1).max(1e7).nullable(),condition:long}).superRefine((v,ctx)=>{
    if(v.low===null||v.high===null||v.low>v.high)ctx.addIssue({code:'custom',path:['low'],message:'Entry requires a valid lower/upper price'});
    if(v.limit!==null&&(v.low===null||v.high===null||v.limit<v.low||v.limit>v.high))ctx.addIssue({code:'custom',path:['limit'],message:'Limit must be inside the entry range'});
});
export const decisionDraftSchema=z.strictObject({
    title:small,industry:small,style:small,horizon:small,stage:z.enum(DECISION_STAGES),instrument:z.enum(['equity','other']),currency:z.string().regex(/^[A-Z]{3}$/),
    thesis:long,invalidation:long,catalysts:long,nextReview:date,confidence:z.number().int().min(1).max(5).nullable(),targetWeight:percent,
    assumptions:z.array(assumptionSchema).max(12),sources:z.array(z.strictObject({label:small.min(1),url})).max(8),
    valuation:z.strictObject({referencePrice:price,asOf:date,scenarios:z.array(scenarioSchema).length(3),rationale:long}).refine(v=>new Set(v.scenarios.map(s=>s.name)).size===3,{message:'Bear, base and bull required'}),
    plan:z.strictObject({entries:z.array(entrySchema).max(4),stop:price,targets:z.array(z.strictObject({price:z.number().finite().positive().max(1e9),action:small})).max(3),riskPct:percent,exitRule:long,status:z.enum(['planned','partial','executed','cancelled'])}),
    evidenceRef:z.string().max(80),notes:long,
    researchRef:z.strictObject({id:z.uuid(),version:z.number().int().positive(),asOf:date,evidenceIds:z.array(z.string().max(50)).max(60)}).optional(),
}).superRefine((v,ctx)=>{
    if(new Set(v.assumptions.map(a=>a.label.trim().toLowerCase())).size!==v.assumptions.length)ctx.addIssue({code:'custom',path:['assumptions'],message:'Assumption labels must be distinct'});
    if(v.instrument==='equity'&&v.plan.stop!==null&&v.plan.entries.some(e=>e.low!==null&&v.plan.stop!>=e.low))ctx.addIssue({code:'custom',path:['plan','stop'],message:'Long-equity stop must be below all planned entries'});
    if(v.plan.riskPct!==null&&v.plan.riskPct>10)ctx.addIssue({code:'custom',path:['plan','riskPct'],message:'Plan risk budget must be at most 10%'});
    if(new Set(v.plan.targets.map(t=>t.price)).size!==v.plan.targets.length)ctx.addIssue({code:'custom',path:['plan','targets'],message:'Target prices must be distinct'});
});
export type DecisionDraft=z.infer<typeof decisionDraftSchema>;
export type DecisionAssumption=DecisionDraft['assumptions'][number];
export type DecisionScenario=DecisionDraft['valuation']['scenarios'][number];
export type DecisionEntry=DecisionDraft['plan']['entries'][number];
export const emptyAssumption=():DecisionAssumption=>({label:'',original:null,latest:null,unit:'',observedOn:'',source:'',sourceUrl:'',epsPeriodEnd:'',operator:'none',threshold:null,status:'unknown'});
export const emptyEntry=():DecisionEntry=>({label:'Entry',low:null,high:null,limit:null,quantity:null,condition:''});
export function emptyDecision():DecisionDraft{return {title:'',industry:'',style:'',horizon:'',stage:'watching',instrument:'equity',currency:'USD',thesis:'',invalidation:'',catalysts:'',nextReview:'',confidence:null,targetWeight:null,assumptions:[],sources:[],valuation:{referencePrice:null,asOf:'',scenarios:(['bear','base','bull'] as const).map(name=>({name,probability:null,eps:null,pe:null,directTarget:null,basis:''})),rationale:''},plan:{entries:[],stop:null,targets:[],riskPct:null,exitRule:'',status:'planned'},evidenceRef:'',notes:''};}
export type DecisionEvent={revision:number;at:string;kind:'created'|'saved'|'approved'|'note'|'chart_published'|'alert_created'|'execution_linked'|'execution_unlinked'|'deleted'|'restored';text:string;snapshot?:DecisionDraft};
export type DecisionApproval={revision:number;at:string;draft:DecisionDraft};
export type DecisionRecord={id:string;symbol:string;revision:number;createdAt:string;updatedAt:string;draft:DecisionDraft;approved:DecisionApproval|null;history:DecisionEvent[];published?:{approvalRevision:number;signalId:string};executionLinks?:ExecutionLink[]};
export type DecisionSummary=Omit<DecisionRecord,'history'|'executionLinks'>&{pendingRevision?:boolean};
export type DecisionJournalEvent=Omit<DecisionEvent,'snapshot'>&{id:string;symbol:string};
export type DecisionEpsObservation={consensus:number;observedOn:string};
export type DeletedDecision={id:string;symbol:string;revision:number;deletedAt:string;title:string;approvedRevision:number|null};
export type DecisionList={decisions:DecisionSummary[];riskLimit:number|null;journal:DecisionJournalEvent[];epsObservations:Record<string,DecisionEpsObservation>;trash?:DeletedDecision[]};
export type DecisionContext={nav:number|null;cash:number|null;currency:string|null;reportDate:string|null;positionDate:string|null;positionNav:number|null;positionsComplete:boolean;weights:Record<string,number>;assets:{asset:string;value:number|null}[];optionExpiries:{symbol:string;underlying:string;expiry:string;quantity:number}[];drawdown:number|null};
export const decisionMutationSchema=z.discriminatedUnion('action',[
    z.strictObject({action:z.literal('create'),symbol:decisionSymbol}),
    z.strictObject({action:z.literal('save'),id,revision:z.number().int().positive(),draft:decisionDraftSchema}),
    z.strictObject({action:z.literal('approve'),id,revision:z.number().int().positive()}),
    z.strictObject({action:z.literal('note'),id,revision:z.number().int().positive(),text:long.min(1)}),
    z.strictObject({action:z.literal('publish'),id,revision:z.number().int().positive()}),
    z.strictObject({action:z.literal('alert'),id,revision:z.number().int().positive(),level:z.string().regex(/^(entry[0-3]|target[0-2]|stop)$/)}),
    z.strictObject({action:z.literal('link-execution'),id,revision:z.number().int().positive(),approvalRevision:z.number().int().positive(),executionKey:z.string().min(1).max(160),leg:z.enum(['entry0','entry1','entry2','entry3','exit']),acknowledgeTiming:z.boolean().optional()}),
    z.strictObject({action:z.literal('unlink-execution'),id,revision:z.number().int().positive(),executionKey:z.string().min(1).max(160)}),
    z.strictObject({action:z.literal('committee'),id,revision:z.number().int().positive(),generateDraft:z.boolean().optional()}),
    z.strictObject({action:z.literal('committee-retry'),id,revision:z.number().int().positive(),jobId:id,acknowledgeUnknown:z.boolean().optional()}),
    z.strictObject({action:z.literal('committee-cancel'),id,revision:z.number().int().positive(),jobId:id}),
    z.strictObject({action:z.literal('delete'),id,revision:z.number().int().positive()}),
    z.strictObject({action:z.literal('restore'),id,revision:z.number().int().positive()}),
    z.strictObject({action:z.literal('risk-limit'),percent:z.number().finite().min(.01).max(20).nullable()}),
]);
export const isActive=(s:DecisionDraft['stage'])=>s!=='exited'&&s!=='abandoned';
export const activeApproval=(r:DecisionSummary)=>r.approved&&isActive(r.approved.draft.stage)&&r.approved.draft.plan.status!=='cancelled'?r.approved.draft:null;
export const pendingEntryPlan=(r:DecisionSummary)=>{const plan=activeApproval(r);return plan&&plan.plan.status!=='executed'?plan:null;};
export const stageOf=(r:DecisionSummary)=>r.approved?.draft.stage??r.draft.stage;
export const revisionPending=(r:DecisionSummary)=>r.pendingRevision??(!r.approved||JSON.stringify(r.approved.draft)!==JSON.stringify(r.draft));
export function approvalIssues(d:DecisionDraft){
    if(!isActive(d.stage))return [];
    const issues:string[]=[];if(!d.thesis.trim())issues.push('Investment thesis');if(!d.invalidation.trim())issues.push('Invalidation criteria');
    if(d.plan.entries.length&&d.instrument==='equity'&&d.plan.stop===null)issues.push('Stop condition for equity entries');
    return issues;
}
export function assumptionStatus(a:DecisionAssumption){
    const check=a.latest!==null&&a.threshold!==null&&a.operator!=='none';
    if(check){const n=a.latest!,t=a.threshold!;const fail=a.operator==='lt'?n<t:a.operator==='lte'?n<=t:a.operator==='gt'?n>t:n>=t;if(fail)return 'invalidated' as const;}
    return a.status;
}
export function scenarioTarget(s:DecisionScenario){return s.directTarget??(s.eps!==null&&s.eps>0&&s.pe!==null?s.eps*s.pe:null);}
export function valuationSummary(v:DecisionDraft['valuation']){
    const targets=v.scenarios.map(s=>({...s,target:scenarioTarget(s)}));
    const probabilityTotal=targets.reduce((s,x)=>s+(x.probability??0),0);
    const valid=targets.every(x=>x.probability!==null&&x.target!==null)&&Math.abs(probabilityTotal-100)<1e-6;
    const weighted=valid?targets.reduce((a,s)=>a+s.target!*s.probability!/100,0):null;
    return {targets,weighted,upside:weighted!==null&&v.referencePrice!==null?(weighted/v.referencePrice-1)*100:null,base:targets.find(x=>x.name==='base')?.target??null,probabilityTotal};
}
export const entryPrice=(entry:DecisionEntry)=>entry.limit??entry.high;
export function riskCalculation(d:DecisionDraft,account:DecisionContext|null,symbol:string,now=Date.now()){
    const reportFresh=!!account?.reportDate&&now-Date.parse(account.reportDate)<=8*86400000&&Date.parse(account.reportDate)<=now+86400000;
    const known=reportFresh&&account!==null&&account.nav!==null&&account.nav>0&&account.currency===d.currency&&d.currency==='USD'&&d.instrument==='equity';
    const cap=d.targetWeight;
    const nav=known?account!.nav!:null;
    // Position weight is independently dated; require confirmed same-report positions and NAV.
    const weight=known&&account!.positionsComplete ? account!.weights[symbol]??0:null;
    const budget=nav!==null&&d.plan.riskPct!==null?nav*d.plan.riskPct/100:null;
    const positionsSameDate=known&&account!.positionDate===account!.reportDate;
    const entries=d.plan.entries.map(e=>({...e,price:entryPrice(e)}));
    const valid=d.plan.stop!==null&&entries.length>0&&entries.every(e=>e.price!==null&&e.price>d.plan.stop!);
    const sized=valid&&entries.every(e=>e.quantity!==null);
    const plannedValue=sized?entries.reduce((n,e)=>n+e.price!*e.quantity!,0):null;
    const plannedLoss=sized?entries.reduce((n,e)=>n+(e.price!-d.plan.stop!)*e.quantity!,0):null;
    // Conservative upper bound for each unsized tranche, after accounting for all other sized tranches.
    const tranches=entries.map((e,i)=>{
        const other=entries.filter((_,j)=>i!==j&&entries[j].quantity!==null);
        const usedRisk=valid?other.reduce((n,x)=>n+(x.price!-d.plan.stop!)*x.quantity!,0):0;
        const usedValue=valid?other.reduce((n,x)=>n+x.price!*x.quantity!,0):0;
        const raw=budget!==null&&valid?Math.max(0,Math.floor((budget-usedRisk)/(e.price!-d.plan.stop!))):null;
        const capShares=cap!==null&&weight!==null&&nav!==null&&positionsSameDate&&valid?Math.max(0,Math.floor((nav*(cap-weight)/100-usedValue)/e.price!)):null;
        return {...e,maxShares:raw===null?null:cap!==null?(capShares===null?null:Math.min(raw,capShares)):raw};
    });
    const intendedWeight=plannedValue!==null&&nav!==null?100*plannedValue/nav:null;
    return {nav,weight,budget,plannedValue,plannedLoss:known?plannedLoss:null,plannedRiskPct:plannedLoss!==null&&nav!==null?100*plannedLoss/nav:null,intendedWeight,postWeight:intendedWeight!==null&&weight!==null&&positionsSameDate?weight+intendedWeight:null,tranches,cap,reportDate:account?.reportDate??null,valid};
}
export function portfolioDecisionContext(s:PortfolioSnapshot):DecisionContext{
    const latest=s.days.at(-1);const nav=latest?.nav??null,positionNav=s.days.find(d=>d.date===s.positionDate)?.nav??null;
    const positionsComplete=!!s.positions&&positionNav!==null&&positionNav>0&&s.positions.every(p=>p.valueBase!==null);
    const weights:Record<string,number>={};const assets=new Map<string,number|null>();const optionExpiries:DecisionContext['optionExpiries']=[];
    for(const p of s.positions??[]){
        const old=assets.get(p.asset)??0;assets.set(p.asset,assets.get(p.asset)===null||p.valueBase===null?null:old+p.valueBase);
        if(p.asset==='OPT'&&p.underlying&&p.quantity!==0){const m=p.symbol.match(/(\d{2})(\d{2})(\d{2})[CP]\d{8}$/);if(m){const expiry='20'+m[1]+'-'+m[2]+'-'+m[3];if(z.iso.date().safeParse(expiry).success)optionExpiries.push({symbol:p.symbol,underlying:p.underlying,expiry,quantity:p.quantity});}}
        if(positionsComplete&&(p.asset==='STK'||p.asset==='ETF')&&p.appSymbol&&positionNav)weights[p.appSymbol]=(weights[p.appSymbol]??0)+p.valueBase!/positionNav*100;
    }
    // Drawdown only with a continuous valid broker daily return chain; no fabricated flat days.
    let factor=1,high=1,drawdown:number|null=s.days.length?0:null;
    for(let i=0;i<s.days.length;i++){const d=s.days[i],prev=s.days[i-1];if(d.dailyReturn===null||d.dailyReturn<=-1||prev&&(prev.nav===null||d.startingNav===null||Math.abs(prev.nav-d.startingNav)>.02)){drawdown=null;break;}factor*=1+d.dailyReturn;high=Math.max(high,factor);drawdown=(factor/high-1)*100;}
    return {nav,cash:latest?.cash??null,currency:s.currency,reportDate:latest?.date??null,positionDate:s.positionDate,positionNav,positionsComplete,weights,assets:[...assets].map(([asset,value])=>({asset,value})),optionExpiries,drawdown};
}
export type DecisionReview={id:string;symbol:string;priority:'HIGH'|'MED'|'LOW';key:string;reason:string;action:string;source:string};
export function decisionReviews(rows:DecisionSummary[],quotes:Record<string,MarketQuote|null>,today:string,now=Date.now(),epsObservations:Record<string,DecisionEpsObservation>={},account:DecisionContext|null=null){
    const result:DecisionReview[]=[];
    for(const r of rows){
        const d=r.approved?.draft??r.draft;if(!isActive(d.stage))continue;
        const add=(priority:DecisionReview['priority'],key:string,reason:string,action:string,source:string)=>result.push({id:r.id,symbol:r.symbol,priority,key,reason,action,source});
        // Evaluate the latest saved observation against the approved rule, even while a thesis revision is pending.
        for(const base of d.assumptions){
            const latest=r.draft.assumptions.find(a=>a.label===base.label&&a.unit===base.unit);
            let checked=latest?{...base,latest:latest.latest,observedOn:latest.observedOn,source:latest.source,status:latest.status}:base;
            const eps=base.epsPeriodEnd?epsObservations[r.symbol+'|'+base.epsPeriodEnd]:undefined;
            if(eps&&(eps.observedOn>checked.observedOn||checked.latest===null))checked={...checked,latest:eps.consensus,observedOn:eps.observedOn,source:'Cached FMP EPS consensus '+base.epsPeriodEnd};
            const status=assumptionStatus(checked);
            if(status==='invalidated'||status==='review')add(status==='invalidated'?'HIGH':'MED','assumption:'+base.label,base.label+(status==='invalidated'?' · invalidation/review threshold reached':' · flagged for review'),'Review thesis',checked.source+' '+checked.observedOn);
        }
        if(d.nextReview&&d.nextReview<=today)add('MED','review-date','Scheduled thesis review due','Review thesis','Review date '+d.nextReview);
        if(revisionPending(r)&&r.approved)add('LOW','draft','Unapproved revision','Review draft','User draft');
        for(const opt of account?.optionExpiries??[]){if(opt.underlying===r.symbol&&opt.expiry>=today&&(Date.parse(opt.expiry)-Date.parse(today))/86400000<=21)add('HIGH','option:'+opt.symbol,'Option expiry '+opt.expiry,'Review position','IBKR report '+(account?.positionDate??'—'));}
        const plan=activeApproval(r),quote=quotes[r.symbol];
        // Only validated US equity USD quotes; suppress triggers without a timestamp or older than 7 days.
        if(!plan||plan.instrument!=='equity'||plan.currency!=='USD'||!quote||typeof quote.c!=='number'||quote.c<=0||typeof quote.t!=='number'||quote.t*1000>now+300000||now-quote.t*1000>7*86400000)continue;
        const p=quote.c,asOf='Quote '+new Date(quote.t*1000).toISOString().slice(0,16).replace('T',' ')+' UTC';
        if(plan.plan.stop!==null&&p<=plan.plan.stop)add('HIGH','stop','Price at/below invalidation level','Review risk',asOf);
        else {
            for(const [i,e] of plan.plan.entries.entries())if(plan.plan.status!=='executed'&&e.low!==null&&e.high!==null&&p>=e.low&&p<=e.high)add('MED','entry'+i,'Price inside '+e.label+' zone','Check entry conditions',asOf);
            for(const [i,t] of plan.plan.targets.entries())if(p>=t.price)add('LOW','target'+i,'Price at/above target '+(i+1),'Review exit',asOf);
        }
    }
    return result.sort((a,b)=>['HIGH','MED','LOW'].indexOf(a.priority)-['HIGH','MED','LOW'].indexOf(b.priority)||a.symbol.localeCompare(b.symbol));
}
export function decisionZones(d:DecisionDraft):TradePlanZone[]{
    return [...d.plan.entries.flatMap((e):TradePlanZone[]=>e.low!==null&&e.high!==null?[{kind:'entry',low:e.low,...(e.high>e.low?{high:e.high}:{}),label:e.label.slice(0,48)}]:[]),...(d.plan.stop!==null?[{kind:'stop' as const,low:d.plan.stop,invalidates:'below' as const,label:'Invalidation'}]:[]),...d.plan.targets.map((t,i)=>({kind:'target' as const,low:t.price,label:'Target '+(i+1)}))];
}
