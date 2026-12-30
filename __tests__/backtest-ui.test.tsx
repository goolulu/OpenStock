// @vitest-environment jsdom
import React from 'react';
import {afterEach,beforeEach,it,expect,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import BacktestWorkspace from '@/components/backtest/BacktestWorkspace';
import type {List,Run} from '@/lib/backtest';
vi.mock('lightweight-charts',()=>({createChart:vi.fn(),LineSeries:{},CandlestickSeries:{},createSeriesMarkers:vi.fn()}));
const state:List={runs:[],validations:[],sources:[],counts:{runs:0,validations:0},workerAvailable:true,aiEnabled:false};
let job:Run|undefined;
const f=vi.fn(async(path:string,init?:RequestInit)=>{if(init?.method==='POST'){const b=JSON.parse(init.body as string);if(b.action==='run'){job={id:'r',config:b.config,status:'queued',createdAt:'2026-12-29T06:00:00Z'};return Response.json(job);}return Response.json({queued:true});}if(path.includes('chartMode='))return Response.json({rows:[],total:0,stats:null,groups:[]});if(path.includes('runId='))return Response.json(job);return Response.json({...state,runs:job?[job]:[]});});
beforeEach(()=>{job=undefined;f.mockClear();vi.stubGlobal('fetch',f);});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
it('starts at real empty state, validates and submits config; opens persistent queued result',async()=>{render(<BacktestWorkspace/>);await screen.findByText(/暂无记录/);fireEvent.click(screen.getByRole('button',{name:'New backtest'}));fireEvent.change(screen.getByLabelText('股票代码'),{target:{value:'AMZN'}});fireEvent.change(screen.getByLabelText('初始资金 USD'),{target:{value:'20000'}});fireEvent.click(screen.getByRole('button',{name:/Run backtest/}));await screen.findByText(/后台正在处理真实行情/);await waitFor(()=>expect(job?.config.symbol).toBe('AMZN'));expect(job?.config.capital).toBe(20000);expect(f.mock.calls.filter(c=>c[1]?.method==='POST').length).toBe(1);});

it('chart validation has isolated scheduled and historical filters with trading session windows',async()=>{
 render(<BacktestWorkspace/>);await screen.findByText(/暂无记录/);
 fireEvent.click(screen.getByRole('tab',{name:'K线 AI 验证'}));
 await screen.findByText(/暂无样本/);
 expect(f.mock.calls.some(c=>c[0].includes('chartMode=scheduled&cohort=prospective&timeframe=1d&window=20'))).toBe(true);
 fireEvent.change(screen.getByLabelText('K线验证样本'),{target:{value:'simulation'}});
 await screen.findByText(/训练记忆/);
 await waitFor(()=>expect(f.mock.calls.some(c=>c[0].includes('chartMode=historical&cohort=simulation'))).toBe(true));
 fireEvent.change(screen.getByLabelText('K线评价窗口'),{target:{value:'5'}});
 await waitFor(()=>expect(f.mock.calls.some(c=>c[0].includes('chartMode=historical&cohort=simulation&timeframe=1d&window=5'))).toBe(true));
});
