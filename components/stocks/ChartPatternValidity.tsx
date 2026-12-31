'use client';
import {useEffect,useState} from 'react';
import Link from 'next/link';
import type {ChartAiView} from '@/lib/chart-ai';
import {getStudy} from '@/components/backtest/PatternStudyPanel';
import type {summarizeStudies} from '@/lib/chart-pattern-statistics';
import {PATTERN_LABELS} from '@/lib/chart-pattern-v2';
type Summary=ReturnType<typeof summarizeStudies>;
export default function ChartPatternValidity({job}:{job:ChartAiView}){const [data,setData]=useState<Summary|null>(null),[failed,setFailed]=useState(false);
 useEffect(()=>{const c=new AbortController();setFailed(false);setData(null);getStudy({cohort:'prospective',timeframe:job.timeframe,window:'20'},c.signal).then(setData).catch(()=>{if(!c.signal.aborted)setFailed(true);});return()=>c.abort();},[job.timeframe]);
 const types=new Set(job.result?.patterns?.map(p=>p.type)??[]),rows=data?.groups.filter(g=>types.has(g.type))??[];
 return <div className="space-y-2"><p className="text-xs text-faint">对应形态的独立真实前瞻样本，不用当前历史模拟给自己打分。各版本分开；不到30个有效聚类样本只显示计数。</p>{failed&&<p className="text-xs text-warn">有效性数据暂不可用。</p>}{!rows.length&&!failed&&<p className="text-xs text-faint">暂无成熟统计结果。</p>}{rows.map(g=><div key={g.type+g.version} className="rounded border border-line p-2 text-xs"><b>{PATTERN_LABELS[g.type]}</b> · 有效 n={g.selected.effectiveN} · {g.selected.metrics?'新确认率 '+(g.selected.metrics.confirmationRate?.toFixed(1)??"—")+'% · SPY 超额 '+(g.selected.metrics.excessSpy?.toFixed(2)??'—')+'pp':'样本不足'}<small className="block text-faint break-all">{g.version}</small></div>)}<Link className="text-brand-ink text-xs" href={job.mode?'/backtest?patternJob='+encodeURIComponent(job.id)+'&patternCohort='+(job.mode==='historical'?'simulation':'prospective'):'/backtest?patternStudy=1&symbol='+encodeURIComponent(job.symbol)}>查看回测与冻结样本 →</Link></div>;
}
