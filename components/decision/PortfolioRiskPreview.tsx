'use client';

import {useState,useRef} from 'react';
import {cn} from '@/lib/utils';

type LimitStatus='normal'|'warning'|'breach'|'unknown';
type RiskLimit={key:string;label:string;mode:string;value:number|null;threshold:number|null;status:LimitStatus};
type Preview={symbol:string;amount:number;stockWeightBefore:number|null;stockWeightAfter:number|null;cashBefore:number|null;cashAfter:number|null;before:RiskLimit[];after:RiskLimit[]};
export default function PortfolioRiskPreview({symbol,currency,amount,eligible}:{symbol:string;currency:string;amount:number|null;eligible:boolean}){
    const key=JSON.stringify([symbol,currency,amount,eligible]);
    const [response,setResponse]=useState<{key:string;value:Preview|null;message:string}>();
    const [busy,setBusy]=useState(false);
    const sequence=useRef(0);
    const disabled=!eligible||amount===null||!Number.isFinite(amount)||amount<=0;
    const run=async()=>{
        if(disabled)return;
        const id=++sequence.current;setBusy(true);setResponse(undefined);
        try{
            const result=await fetch('/api/portfolio-risk',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'preview',symbol,currency,amount}),cache:'no-store'});
            const data=await result.json();
            if(!result.ok)throw Error('Portfolio risk unavailable.');
            const value:Preview|null=data.preview??null;
            if(id===sequence.current)setResponse({key,value,message:value?'':data.reason==='not_verified_stock'?'The instrument could not be verified as an eligible stock.':'Fresh same-day account data or available cash is insufficient. No risk estimate has been invented.'});
        }catch{if(id===sequence.current)setResponse({key,value:null,message:'Portfolio risk preview unavailable. Retry after report synchronization.'});}
        finally{if(id===sequence.current)setBusy(false);}
    };
    const current=response?.key===key?response:undefined;
    const p=current?.value;
    const pct=(n:number|null)=>n!==null&&Number.isFinite(n)?n.toFixed(2)+'%':'—';
    const money=(n:number|null)=>n!==null&&Number.isFinite(n)?new Intl.NumberFormat('en-US',{style:'currency',currency}).format(n):'—';
    const tone=(s:LimitStatus)=>s==='breach'?'text-down':s==='warning'?'text-warn':s==='normal'?'text-up':'text-faint';
    return <div className="rounded-lg border border-line bg-frame p-3 space-y-2">
        <div className="flex items-center justify-between gap-2 flex-wrap"><b className="text-sm">Portfolio limit preview</b><button type="button" className="btn btn-ghost text-xs text-brand-ink" disabled={disabled||busy} onClick={()=>void run()}>{busy?'Checking…':'Check post-plan limits →'}</button></div>
        <p className="text-xs text-faint">Hypothetical cash-funded stock purchase across all sized tranches. Not a live buying-power or margin check; no order and no plan changes.</p>
        {disabled&&<p className="text-xs text-faint">Complete valid entry prices and share quantities to preview.</p>}
        {current?.message&&<p role="status" className="text-xs text-warn">{current.message}</p>}
        {p&&<><div className="grid grid-cols-2 gap-2 text-xs">
            <div>Stock weight <b className="num">{pct(p.stockWeightBefore)} → {pct(p.stockWeightAfter)}</b></div>
            <div>Net cash <b className="num">{money(p.cashBefore)} → {money(p.cashAfter)}</b></div>
        </div><div className="space-y-1">{p.after.map(rule=><div key={rule.key} className="flex justify-between gap-2 border-t border-line pt-1 text-xs"><span>{rule.label}</span><span className={cn('num',tone(rule.status))}>{rule.status} · {pct(rule.value)} / {pct(rule.threshold)}</span></div>)}</div>
        {p.after.some(rule=>rule.status==='breach')&&<p role="status" className="text-xs text-down">The hypothetical purchase exceeds at least one portfolio limit. Review your draft before approving.</p>}</>}
    </div>;
}
