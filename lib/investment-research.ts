import {z} from 'zod';
import {researchRiskCoverageSchema,type ResearchRiskCoverage} from './research-coverage';
import {decisionSymbol} from './investment-decision';
export const RESEARCH_SECTIONS=['business','moat','industry','financials','growth','risks'] as const;
export type ResearchSectionKey=typeof RESEARCH_SECTIONS[number];
export const RESEARCH_LABELS:Record<ResearchSectionKey,{title:string;scope:string}>={
 business:{title:'Business model · 商业模式',scope:'产品、客户、收入与成本构成、定价机制、价值链、单位经济学、收入集中度'},
 moat:{title:'Moat · 护城河',scope:'网络效应、品牌、技术、规模、切换成本、监管门槛、可持续性与反例'},
 industry:{title:'Industry · 行业与竞争',scope:'行业市场规模和周期、供需、竞争者/替代品、市场份额、监管政策；不要混淆市场定义'},
 financials:{title:'Financial quality · 财务质量',scope:'最近3–5个已披露财年收入、利润率、净利润、FCF、ROIC、资本开支、负债、稀释及分部数据；每个数字带报告期、货币单位、GAAP口径；不可用则留缺口'},
 growth:{title:'Growth drivers · 增长驱动',scope:'量、价、份额、产能、新业务、扩张与并购；明确可观察KPI及其披露日期，区分管理层指引和预测'},
 risks:{title:'Risks & questions · 风险与反证',scope:'经营、竞争、政策、客户集中、资产负债表风险；反证、可验证指标以及后续更新触发条件，不讨论个人仓位'},
};
const long=z.string().trim().max(2000);
const date=z.union([z.iso.date(),z.literal('')]);
const evidenceId=z.string().regex(/^[A-Za-z0-9_-]{1,32}$/);
export const researchEvidenceSchema=z.strictObject({id:evidenceId,title:z.string().trim().min(1).max(180),url:z.union([z.url({protocol:/^https$/}).max(800),z.literal('')]),publishedOn:date,period:z.string().trim().max(80),retrievedAt:z.string().max(35),finding:z.string().trim().min(1).max(1000),raw:z.string().max(10000).optional(),origin:z.enum(['web','mcp','manual'])});
export const researchClaimSchema=z.strictObject({kind:z.enum(['evidence','inference','unknown']),statement:z.string().trim().min(1).max(650),evidenceIds:z.array(evidenceId).max(6)});
export const researchChapterSchema=z.strictObject({summary:long,claims:z.array(researchClaimSchema).max(10),evidence:z.array(researchEvidenceSchema).max(10),gaps:z.array(z.string().trim().min(1).max(300)).max(10),checks:z.array(z.string().trim().min(1).max(300)).max(8)}).superRefine((s,c)=>{const ids=new Set(s.evidence.map(e=>e.id));if(ids.size!==s.evidence.length)c.addIssue({code:'custom',message:'Duplicate evidence ID'});for(const claim of s.claims)if(claim.evidenceIds.some(id=>!ids.has(id))||claim.kind==='evidence'&&!claim.evidenceIds.length)c.addIssue({code:'custom',message:'Claim requires existing evidence'});});
export type ResearchChapter=z.infer<typeof researchChapterSchema>;
export const researchDraftSchema=z.strictObject({company:z.string().trim().max(160),industry:z.string().trim().max(160),asOf:date,summary:long,chapters:z.strictObject({business:researchChapterSchema,moat:researchChapterSchema,industry:researchChapterSchema,financials:researchChapterSchema,growth:researchChapterSchema,risks:researchChapterSchema}),nextReview:date,riskCoverage:researchRiskCoverageSchema.optional()});
export type ResearchDraft=z.infer<typeof researchDraftSchema>;
export type ResearchVersion={version:number;at:string;draft:ResearchDraft};
export type ResearchRecord={id:string;symbol:string;revision:number;createdAt:string;updatedAt:string;draft:ResearchDraft;reviewed:ResearchVersion|null;versions:ResearchVersion[]};
export type ResearchBrief={id:string;symbol:string;company:string;industry:string;asOf:string;updatedAt:string;completed:number;reviewedVersion:number|null;status:'draft'|'reviewed'|'stale';needsEvidence:number;updateReason?:string};
export type ResearchDiscoveryEvidence=z.infer<typeof researchEvidenceSchema>&{topics:ResearchSectionKey[];subject:string};
export type ResearchDiscovery={unverifiedSources?:{id:string;title:string;url:string;publishedOn:string;period:string;reason:string;finding:string}[];evidence:ResearchDiscoveryEvidence[];questions:{question:string;why:string}[];gaps:string[];model:string;diagnostics:{webCalls:number;openedPages:number;webCandidates:number;acceptedWeb:number;rejected:{unopened:number;undated:number;future:number;invalid:number;duplicate:number};mcpResults:number;acceptedMcp:number;actionCounts?:Record<string,number>}};
export type ResearchJobView={id:string;researchId:string;symbol:string;revision:number;asOf:string;status:'queued'|'running'|'complete'|'partial'|'failed'|'cancelled';createdAt:string;updatedAt:string;attempt:number;chapters:Partial<Record<ResearchSectionKey,ResearchChapter>>;current?:ResearchSectionKey;workflowVersion?:2|3|4;phase?:'discovery'|'analysis'|'agent'|'recall'|'reconcile';coverage?:ResearchRiskCoverage;agentSummary?:string;discovery?:ResearchDiscovery;discoverySupplemented?:boolean;discoveryCandidates?:{title:string;url:string}[];error?:string;models:Partial<Record<ResearchSectionKey,string>>};
export const emptyChapter=():ResearchChapter=>({summary:'',claims:[],evidence:[],gaps:[],checks:[]});
export function emptyResearch(company='',industry=''):ResearchDraft{return {company,industry,asOf:'',summary:'',nextReview:'',chapters:{business:emptyChapter(),moat:emptyChapter(),industry:emptyChapter(),financials:emptyChapter(),growth:emptyChapter(),risks:emptyChapter()}};}
export function chapterComplete(c:ResearchChapter){return !!c.summary.trim()||c.claims.length>0;}
export function brief(r:ResearchRecord,today:string):ResearchBrief{const review=r.reviewed;return {id:r.id,symbol:r.symbol,company:r.draft.company,industry:r.draft.industry,asOf:r.draft.asOf,updatedAt:r.updatedAt,completed:RESEARCH_SECTIONS.filter(k=>chapterComplete(r.draft.chapters[k])).length,reviewedVersion:review?.version??null,status:review&&JSON.stringify(review.draft)===JSON.stringify(r.draft)?(r.draft.nextReview&&r.draft.nextReview<=today||r.draft.asOf&&Date.parse(today)-Date.parse(r.draft.asOf)>100*86400000?'stale':'reviewed'):'draft',needsEvidence:RESEARCH_SECTIONS.filter(k=>!r.draft.chapters[k].evidence.length||r.draft.chapters[k].gaps.length>0).length};}
const id=z.uuid(),revision=z.number().int().positive().max(100000);
export const researchMutationSchema=z.discriminatedUnion('action',[
 z.strictObject({action:z.literal('create'),symbol:decisionSymbol,company:z.string().trim().max(160),industry:z.string().trim().max(160)}),
 z.strictObject({action:z.literal('save'),id,revision,draft:researchDraftSchema}),
 z.strictObject({action:z.literal('review'),id,revision}),
 z.strictObject({action:z.literal('generate'),id,revision}),
 z.strictObject({action:z.literal('retry'),id,jobId:id}),
 z.strictObject({action:z.literal('cancel'),id,jobId:id}),
 z.strictObject({action:z.literal('apply'),id,revision,jobId:id}),
 z.strictObject({action:z.literal('link'),id,version:revision,copyThesis:z.boolean()}),
]);
export function researchReference(id:string,version:number){return 'research:'+id+':'+version;}
export function parseResearchReference(value:string){const m=/^research:([0-9a-f-]{36}):(\d{1,6})$/.exec(value);return m&&z.uuid().safeParse(m[1]).success?{id:m[1],version:Number(m[2])}:null;}
