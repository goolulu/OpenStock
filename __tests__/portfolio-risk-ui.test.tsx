// @vitest-environment jsdom
import React from 'react';
import {afterEach,beforeEach,describe,it,expect,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import RiskPage from '@/app/(root)/risk/page';
import {calculateExposure,calculateReturnRisk,deriveRiskPositions,DEFAULT_RISK_LIMITS,limitStatuses,type RiskLimits} from '@/lib/portfolio-risk';
import type {RiskDashboardData} from '@/lib/services/portfolio-risk';
vi.mock('next/link',()=>({default:({href,children,...props}:React.ComponentProps<'a'>)=><a href={href} {...props}>{children}</a>}));
const positions=deriveRiskPositions([{conid:'V',symbol:'V',asset:'STK',underlying:'V',appSymbol:'V',currency:'USD',exchange:'NYSE',fx:1,multiplier:1,description:'DEMO',quantity:10,value:2500,valueBase:2500,costPrice:200,markPrice:250,unrealized:500,unrealizedBase:500}],10000,{V:{kind:'Stock',sector:'Financial',industry:'Payments'}})!;
const risk=calculateReturnRisk({days:[],prices:{},window:90,benchmark:'SPY',end:'2026-12-24'},'USD');
const exposure=calculateExposure(positions,10000,7500);
let limits:RiskLimits;
const data=():RiskDashboardData=>({currency:'USD',positionDate:'2026-12-24',navDate:'2026-12-24',lastSuccessDate:'2026-12-24',lastError:false,fresh:true,staleReason:null,positions,exposure,risk,matrix:[],metadata:{selected:1,total:1,available:0,matrixLimit:12},limits,alerts:[{id:'f'.repeat(36),key:'singleStock',status:'breach',value:25,threshold:20,firstSeen:'2026-12-24T12:00:00Z',lastSeen:'2026-12-24T12:00:00Z',acknowledgedAt:null,resolvedAt:null}],rules:limitStatuses(exposure,risk,limits,true)});
const fetchMock=vi.fn(async(_input:string,init?:RequestInit)=>{
    if(init?.method==='POST'){
        const body=JSON.parse(String(init.body));
        if(body.action==='save-limits')limits=body.limits;
        return Response.json({ok:true});
    }
    return Response.json(data());
});
beforeEach(()=>{limits={...DEFAULT_RISK_LIMITS};fetchMock.mockClear();vi.stubGlobal('fetch',fetchMock);});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
describe('Risk page user entry and interaction',()=>{
    it('loads the real risk entry, opens exposures, changes benchmark and navigates sections',async()=>{
        render(<RiskPage/>);
        await screen.findByText('账户净资产 NAV');expect(fetchMock).toHaveBeenCalledWith('/api/portfolio-risk?benchmark=SPY&window=90',{cache:'no-store'});
        fireEvent.click(screen.getByRole('button',{name:'Exposure · 风险敞口'}));
        expect((await screen.findByRole('link',{name:'V'})).getAttribute('href')).toBe('/stocks/V');
        fireEvent.click(screen.getByRole('button',{name:'Correlation & Drawdown · 相关性与回撤'}));
        await screen.findByText('组合回撤时间轴');
        fireEvent.change(screen.getByRole('combobox',{name:'Risk benchmark'}),{target:{value:'QQQ'}});
        await waitFor(()=>expect(fetchMock).toHaveBeenCalledWith('/api/portfolio-risk?benchmark=QQQ&window=90',{cache:'no-store'}));
    });
    it('recalculates deterministic scenario and persists edited limits only on explicit save',async()=>{
        render(<RiskPage/>);
        await screen.findByText('账户净资产 NAV');
        fireEvent.click(screen.getByRole('button',{name:'Stress test · 压力测试'}));
        await screen.findByText('情景参数');
        const cells=screen.getAllByText('-$250.00');expect(cells.length).toBeGreaterThan(0);
        fireEvent.click(screen.getByRole('button',{name:'联合冲击'}));
        expect(screen.getAllByText('-$812.50').length).toBeGreaterThan(0);
        fireEvent.change(screen.getByRole('spinbutton',{name:'股票整体冲击 (%)'}),{target:{value:'-20'}});
        fireEvent.click(screen.getByRole('button',{name:'重新计算情景'}));
        expect(screen.getAllByText('-$1,000.00').length).toBeGreaterThan(0);
        fireEvent.click(screen.getByRole('button',{name:'Limits & Alerts · 限额与告警'}));
        const limit=await screen.findByRole('spinbutton',{name:'Largest individual stock threshold'});
        fireEvent.change(limit,{target:{value:'30'}});
        expect(fetchMock.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(0);
        fireEvent.click(screen.getByRole('button',{name:'保存限额'}));
        await waitFor(()=>expect(fetchMock.mock.calls.some(([,init])=>init?.method==='POST'&&JSON.parse(String(init.body)).limits.singleStock===30)).toBe(true));
        await screen.findByRole('status');
    });
});
