'use client';
import {useMemo,useState} from 'react';
import {Settings2,Trash2,X} from 'lucide-react';
import type {ChartTime} from '@/lib/chart-bars';
import type {ManualChartDrawing} from './chart-drawing-primitive';
import {editableAnchors,editableStroke,defaultDrawingStyle,editManualDrawing,validAnchorTime,type DrawingStyle} from './chart-drawing-edit';
import {toolName,type Tool} from './ChartDrawingToolbar';

type Props={drawing:ManualChartDrawing;times:readonly ChartTime[];logarithmic:boolean;onSave:(drawing:ManualChartDrawing)=>void;onDelete:()=>void;onClose:()=>void};
const formatTime=(t:ChartTime)=>typeof t==='number'?new Date(t*1000).toISOString().slice(0,16).replace('T',' ')+' UTC':t;
export default function ChartDrawingEditor({drawing,times,logarithmic,onSave,onDelete,onClose}:Props){
    const [open,setOpen]=useState(false);
    const stroke=editableStroke(drawing),fields=useMemo(()=>editableAnchors(drawing),[drawing]);
    const [style,setStyle]=useState<DrawingStyle>(drawing.style??defaultDrawingStyle(drawing));
    const [prices,setPrices]=useState(()=>fields.map(f=>String(f.point.price)));
    const [dates,setDates]=useState(()=>fields.map(f=>f.point.time));
    const [text,setText]=useState('text' in drawing?drawing.text??'':'');
    const [error,setError]=useState('');
    const available=useMemo(()=>new Set(times),[times]);
    const hasText='text' in drawing&&typeof drawing.text==='string'&&!(drawing.type==='extended'&&['sticker','priceRange','dateRange','datePriceRange'].includes(drawing.tool));
    const label=drawing.type==='extended'||drawing.type==='computed'?toolName(drawing.tool):toolName(drawing.type as Tool);
    function save(){
        const anchors=fields.map((f,i)=>({...f.point,time:dates[i],price:Number(prices[i])}));
        if(fields.some((f,i)=>!validAnchorTime(dates[i],f.point.time,available)||drawing.type!=='vertical_line'&&(prices[i].trim()===''||!Number.isFinite(anchors[i].price)||logarithmic&&anchors[i].price<=0))){setError('Enter a valid candle time and price.');return;}
        const next=editManualDrawing(drawing,stroke?style:undefined,anchors,hasText?text:undefined);
        if(!next){setError('Invalid drawing parameters. Check anchor order and price levels.');return;}
        onSave(next);
    }
    return <div aria-label="Selected drawing" className="absolute left-2 top-2 z-[5] max-w-[calc(100%-16px)] rounded-md border border-line bg-card p-1.5 text-xs shadow-xl" onPointerDown={e=>e.stopPropagation()} onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();onClose();}}}>
        <div className="flex flex-wrap items-center gap-1">
            <strong className="px-2 text-foreground">{label}</strong>
            {(stroke||fields.length>0||hasText)&&<button type="button" className="btn btn-ghost h-7 px-2" aria-label="Drawing parameters" aria-expanded={open} title="Edit drawing parameters" onClick={()=>setOpen(v=>!v)}><Settings2 className="size-4" /> Parameters</button>}
            <button type="button" className="btn btn-ghost h-7 px-2 text-rose-400" aria-label="Delete selected drawing" title="Delete selected drawing" onClick={onDelete}><Trash2 className="size-4" /> Delete</button>
            <button type="button" className="icon-btn size-7" aria-label="Deselect drawing" title="Deselect drawing" onClick={onClose}><X className="size-4"/></button>
        </div>
        {open&&<form aria-label="Drawing parameters form" onSubmit={e=>{e.preventDefault();save();}} className="max-h-[300px] w-[330px] max-w-[calc(100vw-80px)] space-y-2 overflow-auto border-t border-line p-2">
            {stroke&&<div className="grid grid-cols-3 gap-2">
                <label className="flex flex-col gap-1">Color<input type="color" aria-label="Drawing color" className="h-8 w-full bg-card" value={style.color} onChange={e=>setStyle({...style,color:e.target.value})}/></label>
                <label className="flex flex-col gap-1">Width<select aria-label="Drawing width" className="form-input h-8" value={style.width} onChange={e=>setStyle({...style,width:Number(e.target.value)})}>{[1,2,3,4,5,6,7,8,9,10].map(n=><option key={n} value={n}>{n}px</option>)}</select></label>
                <label className="flex flex-col gap-1">Style<select aria-label="Drawing style" className="form-input h-8" value={style.dash} onChange={e=>setStyle({...style,dash:e.target.value as DrawingStyle['dash']})}><option value="solid">Solid</option><option value="dashed">Dashed</option><option value="dotted">Dotted</option></select></label>
            </div>}
            {fields.map((f,i)=><div key={i} className="space-y-1 rounded border border-line p-2"><strong>{f.label}</strong><div className="flex flex-wrap gap-2">
                {f.time&&<label className="flex min-w-0 flex-1 flex-col gap-1">Candle<select aria-label={f.label+' time'} className="form-input h-8 min-w-0" value={String(dates[i])} onChange={e=>setDates(v=>v.map((d,j)=>i===j?(typeof f.point.time==='number'?Number(e.target.value):e.target.value):d))}>
                    {!available.has(f.point.time)&&<option value={String(f.point.time)}>{formatTime(f.point.time)} (original)</option>}
                    {times.map(t=><option key={t} value={String(t)}>{formatTime(t)}</option>)}</select></label>}
                {drawing.type!=='vertical_line'&&<label className="flex min-w-24 flex-1 flex-col gap-1">Price<input aria-label={f.label+' price'} className="form-input h-8 w-full" type="number" step="any" value={prices[i]} onChange={e=>setPrices(v=>v.map((p,j)=>i===j?e.target.value:p))}/></label>}
            </div></div>)}
            {hasText&&<label className="flex flex-col gap-1">Text<input aria-label="Drawing text" maxLength={1000} className="form-input h-8" value={text} onChange={e=>setText(e.target.value)}/></label>}
            {error&&<p role="alert" className="text-rose-400">{error}</p>}
            <div className="flex gap-2"><button type="submit" className="btn btn-primary h-8">Save parameters</button><button type="button" className="btn btn-ghost h-8" onClick={()=>{setOpen(false);setError('');setStyle(drawing.style??defaultDrawingStyle(drawing));setPrices(fields.map(f=>String(f.point.price)));setDates(fields.map(f=>f.point.time));setText('text' in drawing?drawing.text??'':'');}}>Cancel</button></div>
        </form>}
    </div>;
}
