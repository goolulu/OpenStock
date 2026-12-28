// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import type { PortfolioSnapshot, StockPortfolio } from '@/lib/ibkr-flex-core';
import { packPortfolioOverview, parsePortfolioDetailQuery, portfolioDetail } from '@/lib/portfolio-views';
import { addDays } from '@/lib/portfolio-math';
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
    if(params.get('view')==='benchmark')return Response.json({ticker:'QQQ',benchmark:[{date:'2026-12-22',adjustedClose:100},{date:'2026-12-23',adjustedClose:105}]});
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
        expect((await screen.findByRole('textbox',{name:'Calendar month'}) as HTMLInputElement).value).toBe('2026-12');
        expect(screen.getByText('Winning days')).toBeTruthy();
        expect(screen.getByText('External flow')).toBeTruthy();
        expect(screen.getAllByText('+$325.00').length).toBeGreaterThan(0);
        expect(screen.getByRole('button',{name:'Fetch this report date'})).toBeTruthy();
    });
    it('shows selected-day and visible-month sources and fetches only the requested month',async()=>{
        render(<PortfolioDashboard/>);
        await screen.findByText('Net asset value');
        fireEvent.click(screen.getByRole('button',{name:'Daily P&L'}));
        await screen.findByText('Daily P&L sources · 2026-12-23');
        await screen.findByText('Monthly P&L sources · 2026-12');
        expect(screen.getAllByText('Security MTM sources')).toHaveLength(2);
        const calendar=document.querySelector('[data-calendar-main]')!;
        const reconciliation=document.querySelector('[data-calendar-reconciliation]')!;
        const sources=document.querySelector('[data-calendar-sources]')!;
        expect(calendar.nextElementSibling).toBe(reconciliation);
        expect(reconciliation.nextElementSibling).toBe(sources);
        expect(sources.classList.contains('xl:grid-cols-2')).toBe(true);
        expect(within(sources as HTMLElement).getByText('Daily P&L sources · 2026-12-23')).toBeTruthy();
        expect(within(sources as HTMLElement).getByText('Monthly P&L sources · 2026-12')).toBeTruthy();
        const input=screen.getByRole('textbox',{name:'Calendar month'});
        fireEvent.change(input,{target:{value:'2026-10'}});
        fireEvent.keyDown(input,{key:'Enter'});
        await screen.findByText('Monthly P&L sources · 2026-10');
        const button=await screen.findByRole('button',{name:'Fetch month report'});
        fireEvent.click(button);
        await waitFor(()=>expect(mockFetch.mock.calls.some(([,init])=>init?.method==='POST'&&JSON.parse(String(init.body)).from==='2026-10-01'&&JSON.parse(String(init.body)).to==='2026-10-30')).toBe(true));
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
    it('accepts direct calendar month entry without requesting incomplete, invalid or future dates',async()=>{
        render(<PortfolioDashboard/>);
        await screen.findByText('Net asset value');
        fireEvent.click(screen.getByRole('button',{name:'Daily P&L'}));
        const input=()=>screen.getByRole('textbox',{name:'Calendar month'}) as HTMLInputElement;
        await screen.findByRole('textbox',{name:'Calendar month'});
        expect(input().value).toBe('2026-12');
        await waitFor(()=>expect(mockFetch.mock.calls.some(([url])=>url.includes('month=2026-12'))).toBe(true));
        fireEvent.change(input(),{target:{value:'2026-'}});
        expect(requestedViews().filter(v=>v==='calendar')).toHaveLength(1);
        fireEvent.change(input(),{target:{value:'2026-13'}});
        fireEvent.keyDown(input(),{key:'Enter'});
        expect(input().getAttribute('aria-invalid')).toBe('true');
        expect(requestedViews().filter(v=>v==='calendar')).toHaveLength(1);
        fireEvent.keyDown(input(),{key:'Escape'});
        expect(input().value).toBe('2026-12');
        fireEvent.change(input(),{target:{value:'2026-07'}});
        fireEvent.keyDown(input(),{key:'Enter'});
        await waitFor(()=>expect(mockFetch.mock.calls.some(([url])=>url.includes('month=2026-07'))).toBe(true));
        expect(input().value).toBe('2026-07');
        fireEvent.change(input(),{target:{value:'2099-01'}});
        fireEvent.blur(input());
        expect(input().value).toBe('2026-07');
        expect(mockFetch.mock.calls.some(([url])=>url.includes('2099-01'))).toBe(false);
        fireEvent.change(input(),{target:{value:'2026-10'}});
        fireEvent.blur(input());
        await waitFor(()=>expect(mockFetch.mock.calls.some(([url])=>url.includes('month=2026-10'))).toBe(true));
        fireEvent.click(screen.getByRole('button',{name:'Previous month'}));
        expect(input().value).toBe('2026-09');
        fireEvent.click(screen.getByRole('button',{name:'Latest'}));
        expect(input().value).toBe('2026-12');
    });
    it('pans the performance timeline over imported history, clamps its bounds, and resets presets to the latest',async()=>{
        const originalDays=data.days;
        data.days=Array.from({length:90},(_,i)=>({...originalDays[0],date:addDays('2026-09-25',i),startingNav:10000+i*10,nav:10010+i*10,dailyReturn:10/(10000+i*10),pnl:10,externalFlow:0}));
        try{
            render(<PortfolioDashboard/>);
            await screen.findByText('Net asset value');
            expect(screen.queryByRole('slider',{name:'Performance timeline'})).toBeNull();
            fireEvent.click(screen.getByRole('button',{name:'1M'}));
            const range=()=>document.querySelector('[data-performance-range]')!.textContent;
            const end=data.days.at(-1)!.date;
            expect(range()).toBe(addDays(end,-30)+' → '+end);
            const timeline=screen.getByRole('slider',{name:'Performance timeline'});
            const chart=screen.getByRole('img',{name:'Portfolio performance chart'});
            vi.spyOn(chart,'getBoundingClientRect').mockReturnValue({x:0,y:0,width:680,height:208,top:0,left:0,right:680,bottom:208,toJSON:()=>({})});
            const pointer=(type:string,clientX:number)=>{
                const event=new MouseEvent(type,{bubbles:true,clientX,button:0,buttons:type==='pointerup'?0:1});
                Object.defineProperties(event,{isPrimary:{value:true},pointerId:{value:1}});
                fireEvent(chart,event);
            };
            pointer('pointerdown',100);pointer('pointermove',395);pointer('pointerup',395);
            expect(range()).toBe(addDays(end,-45)+' → '+addDays(end,-15));
            fireEvent.change(timeline,{target:{value:'0'}});
            expect(range()).toBe(data.days[0].date+' → '+data.days[30].date);
            pointer('pointerdown',100);pointer('pointermove',900);pointer('pointerup',900);
            expect(range()).toBe(data.days[0].date+' → '+data.days[30].date);
            fireEvent.click(screen.getByRole('button',{name:'NAV'}));
            expect(range()).toBe(data.days[0].date+' → '+data.days[30].date);
            fireEvent.click(screen.getByRole('button',{name:'Latest'}));
            expect(range()).toBe(addDays(end,-30)+' → '+end);
            fireEvent.change(timeline,{target:{value:'0'}});
            fireEvent.click(screen.getByRole('button',{name:'3M'}));
            expect(range()).toBe(data.days[0].date+' → '+end);
            expect(screen.queryByRole('slider',{name:'Performance timeline'})).toBeNull();
            expect(requestedViews()).toEqual(['overview']);
        }finally{data.days=originalDays;}
    });
    it('shows the crosshair date and matched return values; lazily switches the benchmark to QQQ and back',async()=>{
        const original=data.benchmark;
        data.benchmark=[{date:'2026-12-22',adjustedClose:100},{date:'2026-12-23',adjustedClose:103}];
        try{
            render(<PortfolioDashboard/>);
            await screen.findByText(/SPY total return \+3.00%/);
            expect(requestedViews()).toEqual(['overview']);
            const chart=screen.getByRole('img',{name:'Portfolio performance chart'});
            vi.spyOn(chart,'getBoundingClientRect').mockReturnValue({x:0,y:0,width:680,height:208,top:0,left:0,right:680,bottom:208,toJSON:()=>({})});
            const move=()=>fireEvent(chart,new MouseEvent('pointermove',{bubbles:true,clientX:80,clientY:90}));
            move();
            let tip=screen.getByRole('tooltip');
            expect(tip.textContent).toContain('2026-12-23');
            expect(tip.textContent).toContain('Portfolio +3.25%');
            expect(tip.textContent).toContain('SPY +3.00%');
            expect(chart.querySelector('[data-performance-crosshair]')?.querySelectorAll('line')).toHaveLength(2);
            fireEvent.click(screen.getByRole('button',{name:'QQQ'}));
            await screen.findByText(/QQQ total return \+5.00%/);
            move();
            tip=screen.getByRole('tooltip');
            expect(tip.textContent).toContain('QQQ +5.00%');
            expect(requestedViews()).toEqual(['overview','benchmark']);
            fireEvent.click(screen.getByRole('button',{name:'SPY'}));
            await screen.findByText(/SPY total return \+3.00%/);
            fireEvent.click(screen.getByRole('button',{name:'QQQ'}));
            await screen.findByText(/QQQ total return \+5.00%/);
            expect(requestedViews()).toEqual(['overview','benchmark']);
            move();fireEvent.pointerLeave(chart);
            expect(screen.queryByRole('tooltip')).toBeNull();
        }finally{data.benchmark=original;}
    });
    it('loads trade statistics only on selection; filters by asset and symbol, sorts, and drills into grouped orders',async()=>{
        const original=data.trades;
        data.trades=[{...executions[0],realizedBase:120,orderId:'winner',openClose:'close'},{...executions[1],realizedBase:-20,orderId:'winner',openClose:'close'},{...executions[2],realizedBase:-50,orderId:'loser',openClose:'close',asset:'OPT',symbol:'AMAT PUT',conid:'option'},{...executions[3],realizedBase:0,orderId:'be',openClose:'close'},{...executions[4],realizedBase:0,openClose:'open',orderId:'open'}];
        try{
            render(<PortfolioDashboard/>);
            await screen.findByText('Net asset value');
            expect(requestedViews()).toEqual(['overview']);
            fireEvent.click(screen.getByRole('button',{name:'Trade Stats'}));
            await screen.findByText('Win rate',{selector:'.bento-head'});
            expect(screen.getAllByText('33.3%').length).toBeGreaterThan(0);
            expect(screen.getAllByText('2.00×').length).toBeGreaterThan(0);
            expect(requestedViews()).toEqual(['overview','trade-stats']);
            fireEvent.click(screen.getByRole('button',{name:'Stocks / ETFs'}));
            await screen.findByText('Closed orders · Stocks / ETFs');
            expect(screen.getAllByText('+$100.00',{selector:'td'}).length).toBeGreaterThan(0);
            fireEvent.click(screen.getByRole('button',{name:'Close details'}));
            await screen.findByRole('button',{name:'Stocks / ETFs'});
            fireEvent.change(screen.getByRole('combobox',{name:'Trade stats asset class'}),{target:{value:'options'}});
            await screen.findByRole('button',{name:'Options'});
            expect(screen.getAllByText('-$50.00').length).toBeGreaterThan(0);
            fireEvent.change(screen.getByRole('combobox',{name:'Trade stats group by'}),{target:{value:'symbol'}});
            await screen.findByRole('button',{name:'AMAT'});
            const table=screen.getByRole('table');
            fireEvent.click(within(table).getByRole('button',{name:'Win rate'}));
            expect(within(table).getByRole('button',{name:'Win rate'}).closest('th')?.getAttribute('aria-sort')).toBe('descending');
            fireEvent.change(screen.getByRole('combobox',{name:'Trade stats calculation mode'}),{target:{value:'executions'}});
            await screen.findByText('Execution-level estimate (not an order win rate)');
            expect(screen.getByText('Observed win rate')).toBeTruthy();
        }finally{data.trades=original;}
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
        await screen.findByText('Daily P&L sources · 2026-12-23');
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
