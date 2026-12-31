// @vitest-environment jsdom
import React from 'react';
import {afterEach,it,expect,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import ChartAiAnalysisPanel from '@/components/stocks/ChartAiAnalysisPanel';
import type {ChartAiView} from '@/lib/chart-ai';
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
it('shows combined analysis and individual period summaries, only one generate request',async()=>{
 const snapshot={first:'2026-01-01',last:'2026-06-01',count:50,source:'Yahoo Finance',currency:'USD',capturedAt:'2026-06-01T00:00:00Z'};
 const job:ChartAiView={id:'x',symbol:'V',timeframe:'1d',createdAt:snapshot.capturedAt,status:'succeeded',snapshot,combinedSummary:'Combined context',comparison:{timeframe:'1w',snapshot,summary:'Weekly trend'},result:{summary:'Daily momentum',keyLevels:[],pattern:null,signal:null}};
 const update=vi.fn(),onMode=vi.fn(),fetcher=vi.fn(async()=>Response.json({...job,status:'queued'}));
 vi.stubGlobal('fetch',fetcher);
 render(<ChartAiAnalysisPanel symbol="V" timeframe="1d" onPattern={vi.fn()} onSignal={vi.fn()} version={job} mode="latest" onMode={onMode} visibleLevels={[]} onToggleLevel={vi.fn()} history={{key:'V:1d',data:{enabled:true,job,versions:[job],nextCursor:null},loaded:true,active:false,load:vi.fn(),update,error:''}}/>);
 expect(screen.getByText('Combined context')).toBeTruthy();
 expect(screen.getByText('Weekly trend')).toBeTruthy();
 expect(screen.getByText('Daily momentum')).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'Generate D/W again'}));
 await waitFor(()=>expect(update).toHaveBeenCalledTimes(1));
 expect(fetcher).toHaveBeenCalledTimes(1);
});

it('shows historical date selector and separate evidence caveat without publish controls',async()=>{
 const snapshot={first:'2026-01-01',last:'2026-06-01',count:50,source:'Yahoo Finance',currency:'USD',capturedAt:'2026-12-20T00:00:00Z'};
 const job:ChartAiView={id:'h1',symbol:'V',timeframe:'1d',createdAt:snapshot.capturedAt,mode:'historical',asOf:'2026-06-01',status:'succeeded',snapshot,combinedSummary:'Combined context',result:{summary:'Daily momentum',keyLevels:[],pattern:{label:'Range',note:'Seen',drawings:[{type:'candle_range',startTime:'2026-01-01',endTime:'2026-06-01'}]},signal:{direction:'BUY',rationale:'If confirmed',entryPrice:100,stopLoss:90,takeProfit:110}}};
 const update=vi.fn(),onMode=vi.fn(),fetcher=vi.fn(async(..._args:unknown[])=>Response.json({...job,status:'queued'}));
 vi.stubGlobal('fetch',fetcher);
 render(<ChartAiAnalysisPanel simulation onSimulation={vi.fn()} symbol="V" timeframe="1d" onPattern={vi.fn()} onSignal={vi.fn()} version={job} mode="latest" onMode={onMode} visibleLevels={[]} onToggleLevel={vi.fn()} history={{key:'V:1d:historical',data:{enabled:true,job,versions:[job],nextCursor:null},loaded:true,active:false,load:vi.fn(),update,error:''}}/>);
 expect(screen.queryByText('Confirm & save pattern')).toBeNull();
 expect(screen.queryByText('Confirm & save signal')).toBeNull();
 expect(screen.getByRole('link',{name:'查看历史模拟回测'}).getAttribute('href')).toBe('/backtest?chartJob=h1&timeframe=1d');
 expect(screen.getByText(/模型训练记忆也无法完全排除/)).toBeTruthy();
 fireEvent.change(screen.getByLabelText('历史模拟日期'),{target:{value:'2026-05-20'}});
 fireEvent.click(screen.getByRole('button',{name:'生成历史模拟'}));
 await waitFor(()=>expect(update).toHaveBeenCalledTimes(1));
 expect(JSON.parse((fetcher.mock.calls[0][1] as RequestInit).body as string)).toEqual({symbol:'V',timeframe:'1d',action:'generate-historical',asOf:'2026-05-20'});
});

it('supports V2 category/status filter, individual details, a single-shape save and unverified hypothesis separation',async()=>{
 const start='2026-01-01',end='2026-06-01',snapshot={first:start,last:end,count:250,source:'Yahoo Finance',currency:'USD',capturedAt:'2026-06-02T00:00:00Z'};
 const mk=(id:string,label:string,category:string,status:string,rank:number)=>({id,label,category,status,rank,note:'checked',direction:'bullish',source:'agent_selected',startTime:start,endTime:end,knownAt:end,trigger:{op:'close_above',price:110,confirmBars:1,minimumVolumeRatio:null},invalidation:{op:'close_below',price:90,confirmBars:1,minimumVolumeRatio:null},evidence:['verified pivot'],counterEvidence:['failure'],anchors:[{time:start,price:90}],volumeAssessment:'confirmed',drawings:[{type:'candle_range',startTime:start,endTime:end}]});
 const p1=mk('a'.repeat(40),'双底','reversal','confirmed',1),p2=mk('b'.repeat(40),'箱体','consolidation','forming',2);
 const job={id:'v2',symbol:'V',timeframe:'1d',createdAt:snapshot.capturedAt,status:'succeeded',snapshot,result:{schemaVersion:2,summary:'V2',pattern:{label:'双底',note:'checked',drawings:p1.drawings},signal:null,keyLevels:[],patterns:[p1,p2],hypotheses:[{label:'未证实楔形',note:'exploration',reason:'bad geometry'}]}} as unknown as ChartAiView;
 const onPattern=vi.fn(),update=vi.fn(),fetcher=vi.fn(async(..._args:unknown[])=>Response.json({pattern:{id:'saved'},patternId:p2.id}));
 vi.stubGlobal('fetch',fetcher);
 function Wrapper(){const [filter,setFilter]=React.useState({category:'all',status:'all'}),[visibility,setVisibility]=React.useState<Record<string,boolean>>({});return <ChartAiAnalysisPanel symbol="V" timeframe="1d" onPattern={onPattern} onSignal={vi.fn()} version={job} mode="latest" onMode={vi.fn()} visibleLevels={[]} onToggleLevel={vi.fn()} patternFilter={filter} onPatternFilter={setFilter} patternVisibility={visibility} onTogglePattern={(key,on)=>setVisibility(v=>({...v,[key]:on}))} history={{key:'V:1d',data:{enabled:true,job,versions:[job],nextCursor:null},loaded:true,active:false,load:vi.fn(),update,error:''}}/>;}
 render(<Wrapper/>);expect(screen.getByRole('button',{name:/双底 · 已确认/})).toBeTruthy();expect(screen.getByRole('button',{name:/箱体 · 形成中/})).toBeTruthy();
 fireEvent.change(screen.getByLabelText('形态分类'),{target:{value:'consolidation'}});
 expect(screen.queryByRole('button',{name:/双底 · 已确认/})).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:/箱体 · 形成中/}));expect(screen.getByText(/确认：收盘高于 110/)).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'确认保存此形态'}));
 await waitFor(()=>expect(onPattern).toHaveBeenCalledTimes(1));
 expect(JSON.parse((fetcher.mock.calls[0][1] as RequestInit).body as string)).toMatchObject({action:'save-pattern',patternId:p2.id});
 expect(update).toHaveBeenCalledWith(expect.objectContaining({savedPatterns:{[p2.id]:{id:'saved'}}}),false);
 expect(screen.getByText(/未验证探索/)).toBeTruthy();
});
