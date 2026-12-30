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
