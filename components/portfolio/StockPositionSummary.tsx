'use client';

import { useState } from 'react';
import Link from 'next/link';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { ChevronRight, X } from 'lucide-react';
import type { StockPortfolio } from '@/lib/ibkr-flex-core';
import { flexMoney } from '@/lib/portfolio-format';
import { cn } from '@/lib/utils';

export const PORTFOLIO_FOCUS_EVENT='openstock:portfolio-focus-trade';
export default function StockPositionSummary({symbol,data}:{symbol:string;data:StockPortfolio}){
    const [open,setOpen]=useState(false);const native=data.currency??'USD',base=data.accountCurrency??'USD';
    const tone=(v:number|null)=>v===null?'text-faint':v>=0?'text-up':'text-down';
    const totalQuantity=data.quantity===null?'—':new Intl.NumberFormat('en-US',{maximumFractionDigits:6}).format(data.quantity);
    const equity=data.positions.filter(p=>p.asset==='STK'||p.asset==='ETF');const options=data.positions.filter(p=>p.asset!=='STK'&&p.asset!=='ETF');
    const tradeFocus=(date:string)=>{setOpen(false);window.dispatchEvent(new CustomEvent(PORTFOLIO_FOCUS_EVENT,{detail:{symbol,date}}));};
    return <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
      <DialogPrimitive.Trigger asChild><button type="button" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-brand-soft bg-brand-soft/25 px-3 py-2 text-start max-w-full hover:bg-brand-soft/60 focus-visible:ring-2 focus-visible:ring-brand" data-ibkr-position-summary>
          <span className="text-brand-ink text-xs font-semibold whitespace-nowrap">IBKR position</span><span className="border-s border-line ps-3 hidden sm:block"><span className="block text-[10px] text-faint">Qty</span><span className="num text-xs font-semibold">{totalQuantity}</span></span>
          <span className="border-s border-line ps-3"><span className="block text-[10px] text-faint">Avg cost</span><span className="num text-xs font-semibold">{flexMoney(data.costPrice,native)}</span></span>
          <span className="border-s border-line ps-3"><span className="block text-[10px] text-faint">Report P&L</span><span className={cn('num text-xs font-semibold',tone(data.unrealizedBase))}>{flexMoney(data.unrealizedBase,base,true)}</span></span>
          <span className="text-[10px] text-faint">{data.reportDate??'History only'}</span><ChevronRight className="size-4 text-brand-ink" aria-hidden/>
      </button></DialogPrimitive.Trigger>
      <DialogPrimitive.Portal><DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-page/60"/><DialogPrimitive.Content className="fixed inset-y-2 end-2 z-50 w-[min(440px,calc(100vw-16px))] bg-card border border-line rounded-xl p-5 shadow-2xl overflow-y-auto outline-none data-[state=open]:animate-in data-[state=open]:slide-in-from-right">
        <div className="flex items-center justify-between"><DialogPrimitive.Title className="text-xl font-bold">{symbol} · My position</DialogPrimitive.Title><DialogPrimitive.Close className="icon-btn" aria-label="Close position details"><X/></DialogPrimitive.Close></div>
        <DialogPrimitive.Description className="text-xs text-faint mt-1">IBKR Flex · report date {data.reportDate??'unavailable'} · base {base}</DialogPrimitive.Description>
        <div className="grid grid-cols-2 gap-2 my-4">
        {[['Stock quantity',totalQuantity],['Average cost',flexMoney(data.costPrice,native)],['Report market value',flexMoney(data.valueBase,base)],['Unrealized P&L',flexMoney(data.unrealizedBase,base,true)]].map(([label,value])=><div key={label} className="rounded-lg border border-line bg-frame p-3"><span className="block text-xs text-faint">{label}</span><b className={cn('num text-lg',label==='Unrealized P&L'&&tone(data.unrealizedBase))}>{value}</b></div>)}
        </div>
        {equity.length===0&&<p className="text-sm text-faint">No open stock position in the latest report.</p>}
        <div className="rounded-lg border border-line p-3 space-y-3">
          <h3 className="font-semibold">Position breakdown</h3>
          {equity.map(p=><div key={p.conid} className="flex justify-between text-sm"><span>{p.symbol} · {p.currency}</span><span className="num">{p.quantity}</span></div>)}
          <div className="border-t border-line pt-3"><h3 className="font-semibold text-sm">Related options / derivatives</h3>{options.length?options.map(p=><div key={p.conid} className="pt-2 border-b border-line pb-2"><div className="font-medium text-xs">{p.description||p.symbol}</div><div className="flex justify-between text-xs text-faint"><span>Qty {p.quantity} · {p.currency}</span><span className={tone(p.unrealizedBase)}>{flexMoney(p.unrealizedBase,base,true)}</span></div></div>):<p className="text-xs text-faint mt-1">None in the report.</p>}</div>
          <div className="flex justify-between text-xs"><span className="text-faint">Realized P&L (imported executions)</span><span className={cn('num',tone(data.realizedBase))}>{flexMoney(data.realizedBase,base,true)}</span></div>
        </div>
        <h3 className="font-semibold mt-5 pb-2 border-b border-line">Historical fills</h3>
        {data.trades.slice(0,100).map((t,i)=><div key={t.date+t.key+i} className="py-2 border-b border-line"><div className="flex items-center justify-between gap-2"><span className={cn('rounded px-1.5 py-0.5 text-xs font-semibold',t.side==='BUY'?'bg-up-soft text-up':'bg-down-soft text-down')}>{t.side}</span><span className="num text-xs">{t.date} {t.time}</span>{(t.asset==='STK'||t.asset==='ETF')&&<button className="text-xs text-brand-ink underline" onClick={()=>tradeFocus(t.date)}>Locate ↗</button>}</div><p className="text-xs text-faint mt-1">{t.symbol} · {t.quantity} @ {flexMoney(t.price,t.currency)} · fee {flexMoney(t.commission,t.commissionCurrency)} · {t.source}</p></div>)}
        {!data.trades.length&&<p className="text-sm text-faint py-3">No matching executions.</p>}
        {data.trades.length>100&&<p className="text-xs text-faint">Showing latest 100; see Portfolio → Trades for more.</p>}
        <p className="text-xs text-faint rounded-lg p-3 bg-frame my-4">Real orders and fills are separate from existing AI signals and manual drawings. Fill markers use the candle date, not a fabricated split-adjusted execution price. Cost is the latest broker-reported average, not a historic cost basis.</p>
        <DialogPrimitive.Close asChild><Link href="/portfolio" className="btn btn-primary w-full">Open Portfolio →</Link></DialogPrimitive.Close>
      </DialogPrimitive.Content></DialogPrimitive.Portal>
    </DialogPrimitive.Root>;
}
