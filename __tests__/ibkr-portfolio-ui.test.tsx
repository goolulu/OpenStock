// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import type { PortfolioSnapshot, StockPortfolio } from '@/lib/ibkr-flex-core';
import { packPortfolioOverview, parsePortfolioDetailQuery, portfolioDetail } from '@/lib/portfolio-views';
import PortfolioDashboard from '@/components/portfolio/PortfolioDashboard';
import StockPositionSummary,{PORTFOLIO_FOCUS_EVENT} from '@/components/portfolio/StockPositionSummary';
vi.mock('next/link',()=>({default:({href,children,...props}:React.ComponentProps<'a'>)=><a href={href} {...props}>{children}</a>}));
const positions:NonNullable<PortfolioSnapshot['positions']>=[{asset:'STK',symbol:'AMAT',underlying:'AMAT',appSymbol:'AMAT',currency:'USD',conid:'100',exchange:'NASDAQ',fx:1,multiplier:1,description:'Applied Materials',quantity:10,costPrice:280,markPrice:300,value:3000,valueBase:3000,unrealized:200,unrealizedBase:200}];
const data:PortfolioSnapshot={connected:true,account:'••••0001',currency:'USD',settings:{activityQueryId:'123',confirmationQueryId:'',expiresOn:'',dailyEnabled:true,confirmationEnabled:false},lastSuccess:'2026-12-24T01:00:00Z',lastSuccessDate:'2026-12-23',lastError:null,positions,positionDate:'2026-12-23',days:[{date:'2026-12-23',nav:10725,startingNav:10000,cash:5000,externalFlow:400,pnl:325,dailyReturn:.0325,returnSource:'broker',attribution:[{symbol:'AMAT',kind:'market',amount:325}],hasReport:true}],trades:[],tradesTruncated:false,logs:[],coverage:{from:'2026-12-23',to:'2026-12-23'},contributions:[{symbol:'AMAT',kind:'market',amount:325}],contributionComplete:true,reportPeriods:[],securityPnl:[{symbol:'AMAT',realized:0,unrealized:200,dividends:0,commission:0}]};
const executions=Array.from({length:51},(_,i)=>({...positions[0],key:'e'+i,date:'2026-12-23',time:'10:32:00',side:'BUY' as const,quantity:10,price:280,commission:-1,commissionCurrency:'USD',realizedBase:0,netCashBase:-2801,tradeID:'e'+i,execID:'e'+i,origTradeID:'',source:'activity' as const}));
data.trades=executions;
const mockFetch=vi.fn(async(input:string,init?:RequestInit)=>{
    if(init?.method==='POST')return Response.json({ok:true});
    const params=new URL(input,'https://openstock.test').searchParams;
    if(params.get('view')==='overview')return Response.json(packPortfolioOverview(data));
    const query=parsePortfolioDetailQuery(params);
    return query?Response.json(portfolioDetail(data,query)):Response.json({error:'invalid_view'},{status:400});
});
const requestedViews=()=>mockFetch.mock.calls.filter(([_,init])=>init?.method!=='POST').map(([url])=>new URL(url,'https://openstock.test').searchParams.get('view'));
beforeEach(()=>{mockFetch.mockClear();vi.stubGlobal('fetch',mockFetch);});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
describe('Portfolio UI and stock-detail extension',()=>{
    it('shows report date, portfolio figures, calendar and selected day attribution',async()=>{
        render(<PortfolioDashboard/>);
        expect(await screen.findByText('Net asset value')).toBeTruthy();
        expect(screen.getAllByText('$10,725.00').length).toBeGreaterThan(0);
        fireEvent.click(screen.getByRole('button',{name:'Daily P&L'}));
        expect(await screen.findByText('Daily P&L · 2026-12')).toBeTruthy();
        expect(screen.getByText('Winning days')).toBeTruthy();
        expect(screen.getByText('External flow')).toBeTruthy();
        expect(screen.getAllByText('+$325.00').length).toBeGreaterThan(0);
        expect(screen.getByRole('button',{name:'Fetch this report date'})).toBeTruthy();
    });
    it('lays out the five KPI tiles two per row without inheriting bento column spans',async()=>{
        render(<PortfolioDashboard/>);
        const assertGrid=(label:string)=>{
            const tile=screen.getByText(label).closest('.bento-tile')!;
            const grid=tile.parentElement!;
            expect(grid.className.split(' ')).toContain('grid-cols-2');
            expect(grid.className).not.toMatch(/(?:^|\s)\S+:grid-cols-/);
            expect(grid.children).toHaveLength(5);
            for(const child of grid.children)expect(child.className.split(' ')).toContain('col-span-1');
        };
        await screen.findByText('Net asset value');
        assertGrid('Net asset value');
        fireEvent.click(screen.getByRole('button',{name:'Daily P&L'}));
        await screen.findByText('Monthly P&L');
        assertGrid('Monthly P&L');
    });
    it('loads only the compact overview initially, loads details after tab selection, and reuses the in-memory section',async()=>{
        render(<PortfolioDashboard/>);
        await screen.findByText('Net asset value');
        expect(requestedViews()).toEqual(['overview']);
        fireEvent.click(screen.getByRole('button',{name:'Trades'}));
        expect(await screen.findByText('51 trades')).toBeTruthy();
        expect(requestedViews()).toEqual(['overview','trades']);
        fireEvent.click(screen.getByRole('button',{name:'Next trade page'}));
        expect(await screen.findByText('2 / 2')).toBeTruthy();
        expect(requestedViews()).toEqual(['overview','trades','trades']);
        fireEvent.click(screen.getByRole('button',{name:'Overview'}));
        fireEvent.click(screen.getByRole('button',{name:'Trades'}));
        expect(await screen.findByText('1 / 2')).toBeTruthy();
        expect(requestedViews()).toEqual(['overview','trades','trades']);
        fireEvent.click(screen.getByRole('button',{name:'Daily P&L'}));
        await screen.findByText('Daily attribution');
        await waitFor(()=>expect(requestedViews()).toContain('calendar'));
        expect(mockFetch.mock.calls.some(([url])=>url.includes('month=2026-12'))).toBe(true);
        fireEvent.click(screen.getByRole('button',{name:'Previous month'}));
        await waitFor(()=>expect(mockFetch.mock.calls.some(([url])=>url.includes('month=2026-11'))).toBe(true));
        fireEvent.click(screen.getByRole('button',{name:'Attribution'}));
        await screen.findByText('Underlying P&L breakdown');
        expect(requestedViews()).toContain('attribution');
        fireEvent.click(screen.getAllByRole('button',{name:'Sync settings'})[0]);
        await screen.findByText('No synchronization history yet.');
        expect(requestedViews()).toContain('settings');
    });
    it('sorts every numeric positions column, including unrealized return, keeps missing data last, and preserves order under asset filtering',async()=>{
        const original=data.positions;
        const make=(symbol:string,qty:number,cost:number|null,price:number|null,value:number|null,pnl:number|null,asset='STK')=>({
            ...positions[0],symbol,underlying:symbol,appSymbol:symbol,conid:symbol,quantity:qty,costPrice:cost,markPrice:price,value:value,valueBase:value,unrealized:pnl,unrealizedBase:pnl,asset,
        });
        data.positions=[make('AAA',5,20,10,50,-5),make('BBB',20,10,30,600,40),make('CCC',2,null,null,null,null,'OPT')];
        try{
            render(<PortfolioDashboard/>);
            const table=await screen.findByRole('table');
            const order=()=>within(table).getAllByRole('row').slice(1).map(r=>within(r).getByRole('link').textContent);
            expect(order()).toEqual(['AAA','BBB','CCC']);
            expect(within(table).getByText('-9.09%')).toBeTruthy();
            expect(within(table).getByText('+7.14%')).toBeTruthy();
            for(const [label,descending,ascending] of [
                ['Qty',['BBB','AAA','CCC'],['CCC','AAA','BBB']],
                ['Avg cost',['AAA','BBB','CCC'],['BBB','AAA','CCC']],
                ['Report price',['BBB','AAA','CCC'],['AAA','BBB','CCC']],
                ['Market value',['BBB','AAA','CCC'],['AAA','BBB','CCC']],
                ['Unrealized P&L',['BBB','AAA','CCC'],['AAA','BBB','CCC']],
                ['Unrealized P&L %',['BBB','AAA','CCC'],['AAA','BBB','CCC']],
                ['Weight',['BBB','AAA','CCC'],['AAA','BBB','CCC']],
            ] as const){
                const button=within(table).getByRole('button',{name:label});
                const header=button.closest('th')!;
                fireEvent.click(button);expect(header.getAttribute('aria-sort')).toBe('descending');expect(order()).toEqual(descending);
                fireEvent.click(button);expect(header.getAttribute('aria-sort')).toBe('ascending');expect(order()).toEqual(ascending);
                fireEvent.click(button);expect(header.getAttribute('aria-sort')).toBe('none');expect(order()).toEqual(['AAA','BBB','CCC']);
            }
            fireEvent.click(within(table).getByRole('button',{name:'Market value'}));
            fireEvent.change(screen.getByRole('combobox',{name:'Asset class'}),{target:{value:'STK'}});
            expect(order()).toEqual(['BBB','AAA']);
        }finally{data.positions=original;}
    });
    it('invalidates loaded details after synchronization so new executions are visible',async()=>{
        render(<PortfolioDashboard/>);
        await screen.findByText('Net asset value');
        fireEvent.click(screen.getByRole('button',{name:'Trades'}));
        await screen.findByText('51 trades');
        fireEvent.click(screen.getByRole('button',{name:'Sync now'}));
        await waitFor(()=>expect(requestedViews().filter(v=>v==='overview')).toHaveLength(2));
        await waitFor(()=>expect(requestedViews().filter(v=>v==='trades')).toHaveLength(2));
        await screen.findByText('51 trades');
    });
    it('renders compact stock summary and temporary details drawer without replacing existing page content',async()=>{
        const stock:StockPortfolio={reportDate:'2026-12-23',currency:'USD',accountCurrency:'USD',positions,trades:[{...positions[0],key:'e1',date:'2026-12-23',time:'10:32:00',side:'BUY',quantity:10,price:280,commission:-1,commissionCurrency:'USD',realizedBase:0,netCashBase:-2801,tradeID:'e1',execID:'e1',origTradeID:'',source:'activity'}],quantity:10,costPrice:280,unrealizedBase:200,valueBase:3000,realizedBase:0,costLineAllowed:true};
        render(<><div>Existing news card</div><StockPositionSummary symbol="AMAT" data={stock}/></>);
        expect(screen.getByText('Existing news card')).toBeTruthy();
        fireEvent.click(screen.getByRole('button',{name:/IBKR position/i}));
        expect(await screen.findByRole('dialog')).toBeTruthy();
        expect(screen.getByText('Historical fills')).toBeTruthy();
        const locate=vi.fn();window.addEventListener(PORTFOLIO_FOCUS_EVENT,locate);
        fireEvent.click(screen.getByRole('button',{name:/Locate/}));expect(locate).toHaveBeenCalledTimes(1);
        window.removeEventListener(PORTFOLIO_FOCUS_EVENT,locate);
        expect(screen.getByText('Existing news card')).toBeTruthy();
    });
});
