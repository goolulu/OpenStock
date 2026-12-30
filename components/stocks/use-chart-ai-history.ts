'use client';
import {useCallback,useEffect,useState,useRef} from 'react';
import type {ChartAiHistory,ChartAiView} from '@/lib/chart-ai';
import type {ChartInterval} from '@/lib/chart-bars';
export const emptyChartAiHistory:ChartAiHistory={enabled:false,job:null,versions:[],nextCursor:null};
export const orderVersions=(versions:readonly ChartAiView[])=>[...new Map(versions.filter(v=>v.status==='succeeded'&&v.result).map(v=>[v.id,v])).values()].sort((a,b)=>b.createdAt.localeCompare(a.createdAt)||b.id.localeCompare(a.id));
export function useChartAiHistory(symbol:string,timeframe:ChartInterval,supported:boolean,runMode?:'historical'){
    const key=symbol+':'+timeframe+(runMode?':'+runMode:'');
    const [state,setState]=useState<{key:string;data:ChartAiHistory;loaded:boolean;error:string}>({key,data:emptyChartAiHistory,loaded:false,error:''});
    const seq=useRef(0);
    const scope=useRef(key);scope.current=key;
    const load=useCallback(async(before?:string,signal?:AbortSignal)=>{
        if(!supported)return;
        const n=++seq.current;
        try{
            const q=new URLSearchParams({symbol,timeframe,history:'1',...(runMode?{mode:runMode}:{}),...(before?{before}:{})});
            const response=await fetch('/api/chart-ai?'+q,{cache:'no-store',signal});
            const data=await response.json();if(!response.ok)throw Error(data.error||'chart_request_failed');
            if(signal?.aborted||n!==seq.current||scope.current!==key)return;
            setState(prev=>{const existing=prev.key===key?prev.data.versions:[];const versions=orderVersions([...existing,...(Array.isArray(data.versions)?data.versions:[]),...(data.job?[data.job]:[])]);
                return {key,loaded:true,error:'',data:{enabled:data.enabled===true,job:data.job??null,versions:data.enabled===true?versions:[],nextCursor:before?data.nextCursor??null:existing.length>50&&prev.key===key?prev.data.nextCursor:data.nextCursor??null}};});
        }catch(e){if(!signal?.aborted&&n===seq.current&&scope.current===key)setState(prev=>({key,loaded:true,data:prev.key===key?prev.data:emptyChartAiHistory,error:e instanceof Error?e.message:'chart_request_failed'}));}
    },[key,supported,symbol,timeframe,runMode]);
    useEffect(()=>{const controller=new AbortController();void load(undefined,controller.signal);return()=>{controller.abort();};},[load]);
    const current=state.key===key?state:{key,data:emptyChartAiHistory,loaded:false,error:''};
    const active=current.data.job?.status==='queued'||current.data.job?.status==='running';
    useEffect(()=>{if(!active)return;const controller=new AbortController();const timer=setInterval(()=>void load(undefined,controller.signal),5000);return()=>{controller.abort();clearInterval(timer);};},[active,load]);
    const update=useCallback((job:ChartAiView,asLatest:boolean)=>{
        if(scope.current!==key||job.symbol!==symbol||job.timeframe!==timeframe||(job.mode==='historical')!==(runMode==='historical'))return;
        ++seq.current;
        setState(prev=>{const data=prev.key===key?prev.data:emptyChartAiHistory;
            return {key,loaded:true,error:'',data:{...data,enabled:true,job:asLatest||data.job?.id===job.id?job:data.job,versions:orderVersions([job,...data.versions.filter(v=>v.id!==job.id)])}};});
    },[key,symbol,timeframe,runMode]);
    return {...current,load,update,active};
}
