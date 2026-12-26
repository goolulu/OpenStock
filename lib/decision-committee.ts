import {z} from 'zod';

const note=z.string().min(1).max(1000);
const claim=z.strictObject({statement:note,kind:z.enum(['evidence','inference','unknown']),evidenceIds:z.array(z.string().max(24)).max(8)});
export const analystSchema=z.strictObject({summary:note,claims:z.array(claim).min(1).max(5),risks:z.array(note).max(4),whatChangesView:z.array(note).max(4)});
export const chairSchema=z.strictObject({conclusion:note,bias:z.enum(['positive','neutral','negative','insufficient-evidence']),claims:z.array(claim).min(1).max(6),disagreements:z.array(note).max(5),nextChecks:z.array(note).max(5),suggestedThesis:z.string().min(1).max(1800)});
export type AnalystOpinion=z.infer<typeof analystSchema>;
export type ChairOpinion=z.infer<typeof chairSchema>;
export type Evidence={id:string;label:string;date:string;detail:string;url?:string};
export type CommitteeInput={symbol:string;revision:number;asOf:string;thesis:string;invalidation:string;assumptions:string;valuation:string;evidence:Evidence[]};
export type CommitteeResult={bull:AnalystOpinion;base:AnalystOpinion;bear:AnalystOpinion;chair:ChairOpinion;models:string[]};
export const COMMITTEE_SEAT_TIMEOUT_MS=120_000;
export const COMMITTEE_DEADLINE_MS=4*COMMITTEE_SEAT_TIMEOUT_MS+60_000;
export type CommitteeRun={id:string;decisionId:string;revision:number;createdAt:string;finishedAt?:string;status:'running'|'complete'|'failed';stage:string;failedStage?:string;error?:string;input:CommitteeInput;result?:CommitteeResult};
export type CommitteeView={enabled:boolean;runs:CommitteeRun[]};
export function checkedOpinion<T extends {claims:{kind:string;evidenceIds:string[]}[]}>(opinion:T,sourceIds:string[]){
    if(opinion.claims.some(c=>c.evidenceIds.some(id=>!sourceIds.includes(id))||(c.kind==='evidence'&&!c.evidenceIds.length)))throw Error('invalid_citations');
    return opinion;
}
