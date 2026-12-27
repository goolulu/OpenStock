'use client';
import Link from 'next/link';
import {useState} from 'react';
import Panel from '@/components/Panel';
import type {ReviewOverview} from '@/lib/trade-review';

export default function ReviewFeedback({decisionId}:{decisionId:string}){
    const [rules,setRules]=useState<Array<{id:string;title:string;at:string|null;rule:string}>>();
    const [busy,setBusy]=useState(false);
    const [error,setError]=useState(false);
    const load=async()=>{setBusy(true);setError(false);try {
        const response=await fetch('/api/reviews?offset=0',{cache:'no-store'});
        if(!response.ok)throw new Error();
        const data:ReviewOverview=await response.json();
        setRules(data.groups.filter(g=>g.approval?.decisionId===decisionId&&g.memo.confirmed&&g.memo.nextRule.trim()).map(g=>({id:g.id,title:g.title,at:g.memoAt,rule:g.memo.nextRule})));
    }catch{setError(true);}finally{setBusy(false);}};
    return <Panel title="Prior trade review feedback" sub="Confirmed lessons linked to this decision only. These are reminders, not forced plan changes." action={<Link className="btn btn-ghost text-xs text-brand-ink" href="/review">Open Review →</Link>}>
        <div className="p-3 space-y-2"><button type="button" className="btn btn-ghost text-xs" disabled={busy} onClick={()=>void load()}>{busy?'Loading…':rules?'Refresh confirmed lessons':'Load confirmed lessons'}</button>
            {error&&<p role="status" className="text-xs text-warn">Review records unavailable; open Review to retry.</p>}
            {rules?.map(r=><div key={r.id} className="rounded-lg border border-line p-2"><b className="text-sm">{r.title}</b><span className="text-xs text-faint ms-2">{r.at?.slice(0,10)}</span><p className="text-sm whitespace-pre-wrap">{r.rule}</p></div>)}
            {rules?.length===0&&!error&&<p className="text-xs text-faint">No confirmed lessons linked to this decision.</p>}
        </div>
    </Panel>;
}
