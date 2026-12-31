import {z} from 'zod';
import type {PublicResearchSnapshot} from './decision-public-research';
import {generatedDraftSchema,type DraftContext,type GeneratedDecisionDraft} from './decision-generated-draft';

const note=z.string().min(1).max(1000);
const claim=z.strictObject({statement:note,kind:z.enum(['evidence','inference','unknown']),evidenceIds:z.array(z.string().max(24)).max(8)});
export const analystSchema=z.strictObject({summary:note,claims:z.array(claim).min(1).max(5),risks:z.array(note).max(4),whatChangesView:z.array(note).max(4)});
export const chairSchema=z.strictObject({conclusion:note,bias:z.enum(['positive','neutral','negative','insufficient-evidence']),claims:z.array(claim).min(1).max(6),disagreements:z.array(note).max(5),nextChecks:z.array(note).max(5),suggestedThesis:z.string().min(1).max(1800)});
export const fullChairSchema=chairSchema.extend({decisionDraft:generatedDraftSchema});
export type AnalystOpinion=z.infer<typeof analystSchema>;
export type ChairOpinion=z.infer<typeof chairSchema>;
export type Evidence={id:string;label:string;date:string;detail:string;url?:string;origin?:'web'|'mcp';retrievedAt?:string};
export type CommitteeInput={symbol:string;revision:number;asOf:string;thesis:string;invalidation:string;assumptions:string;valuation:string;evidence:Evidence[];draftContext?:DraftContext;researchEnabled?:boolean;research?:PublicResearchSnapshot};
export type CommitteeResult={bull:AnalystOpinion;base:AnalystOpinion;bear:AnalystOpinion;chair:ChairOpinion;models:string[];decisionDraft?:GeneratedDecisionDraft};
export const COMMITTEE_SEAT_TIMEOUT_MS=45*60_000;
export const COMMITTEE_DEADLINE_MS=2*COMMITTEE_SEAT_TIMEOUT_MS+25*60_000;
export const COMMITTEE_HEARTBEAT_MS=15_000;
export const COMMITTEE_WORKER_LEASE_MS=90_000;
export const COMMITTEE_ROLES=['bull','base','bear'] as const;
export type CommitteeRole=typeof COMMITTEE_ROLES[number];
export type CommitteePartial=Partial<Record<CommitteeRole,{value:AnalystOpinion;model:string}>>;
export type CommitteeRun={id:string;decisionId:string;revision:number;createdAt:string;finishedAt?:string;startedAt?:string;enqueuedAt?:string;rootRunId?:string;retryOf?:string;queuePosition?:number;retryNotBefore?:string;unknownDispatch?:boolean;deduplicated?:boolean;waitingReason?:string;status:'queued'|'running'|'complete'|'failed'|'cancelled';stage:string;partial?:CommitteePartial;attempt?:number;heartbeatAt?:string;failedStage?:string;error?:string;input:CommitteeInput;result?:CommitteeResult};
export type CommitteeQueueEntry={id:string;decisionId:string;symbol:string;revision:number;status:CommitteeRun['status'];stage:string;enqueuedAt:string;asOf:string;startedAt?:string;position?:number;waitingReason?:string;nextAttemptAt?:string};
export type CommitteeView={enabled:boolean;runs:CommitteeRun[];queue?:CommitteeQueueEntry[];concurrency?:number};
export function checkedOpinion<T extends {claims:{kind:string;evidenceIds:string[]}[]}>(opinion:T,sourceIds:string[]){
    if(opinion.claims.some(c=>c.evidenceIds.some(id=>!sourceIds.includes(id))||(c.kind==='evidence'&&!c.evidenceIds.length)))throw Error('invalid_citations');
    return opinion;
}
