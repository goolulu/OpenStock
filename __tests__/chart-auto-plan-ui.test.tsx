// @vitest-environment jsdom
import React from 'react';
import {afterEach,beforeEach,it,expect,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import ChartAutoPlanPanel from '@/components/backtest/ChartAutoPlanPanel';
import {emptyAutoPlan,type AutoList} from '@/lib/chart-auto-plan';
let state:AutoList;
const fetcher=vi.fn(async(_path:string,init?:RequestInit)=>{
    if(init?.method==='POST'){const input=JSON.parse(init.body as string);state={...state,plan:{...input,revision:1,updatedAt:'2026-06-09T19:00:00Z',enabledAt:'2026-06-09T19:00:00Z'}};return Response.json({plan:state.plan});}
    return Response.json(state);
});
beforeEach(()=>{state={enabled:true,plan:emptyAutoPlan,batches:[],runs:[],nextCursor:null};fetcher.mockClear();vi.stubGlobal('fetch',fetcher);});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
it('is opt-in, saves checkbox-selected stock pool, does not mutate on read',async()=>{
    render(<ChartAutoPlanPanel/>);
    await screen.findByText('计划未启用');const toggle=await screen.findByLabelText('启用每日自动分析计划');expect((toggle as HTMLInputElement).checked).toBe(false);
    expect(fetcher.mock.calls.some(x=>x[1]?.method==='POST')).toBe(false);
    fireEvent.click(toggle);fireEvent.click(screen.getByLabelText('指定股票池'));fireEvent.change(screen.getByPlaceholderText('V, AMZN, SPY, QQQ'),{target:{value:'V, amzn v'}});
    fireEvent.click(screen.getByRole('button',{name:'保存设置'}));await screen.findByText('已保存自动分析计划。');
    await waitFor(()=>expect(state.plan).toMatchObject({enabled:true,sources:['watchlist','explicit'],symbols:['V','AMZN'],revision:1}));
});
it('displays failed, skipped and completed timestamps, links completed result to actual chart job',async()=>{
    const common={session:'2026-06-09',createdAt:'2026-06-09T22:00Z',updatedAt:'2026-06-10T15:00Z',attempts:1};
    state.runs=[{...common,id:'1',symbol:'V',status:'succeeded',jobId:'job-id',finishedAt:'2026-06-10T15:00Z'},{...common,id:'2',symbol:'AMZN',status:'skipped',lastError:'dispatch_window_closed'},{...common,id:'3',symbol:'QQQ',status:'failed',lastError:'codex_timed_out'}];
    render(<ChartAutoPlanPanel/>);expect(await screen.findByText('已完成')).toBeTruthy();expect(screen.getByText('已跳过')).toBeTruthy();expect(screen.getByText('失败')).toBeTruthy();
    expect(screen.getByText('查看验证 →').closest('a')?.getAttribute('href')).toBe('/backtest?chartJob=job-id&timeframe=1d');
});
