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
