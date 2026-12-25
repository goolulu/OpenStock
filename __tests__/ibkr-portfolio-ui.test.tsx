// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import type { PortfolioSnapshot, StockPortfolio } from '@/lib/ibkr-flex-core';
import PortfolioDashboard from '@/components/portfolio/PortfolioDashboard';
import StockPositionSummary,{PORTFOLIO_FOCUS_EVENT} from '@/components/portfolio/StockPositionSummary';
vi.mock('next/link',()=>({default:({href,children,...props}:React.ComponentProps<'a'>)=><a href={href} {...props}>{children}</a>}));
const positions:NonNullable<PortfolioSnapshot['positions']>=[{asset:'STK',symbol:'AMAT',underlying:'AMAT',appSymbol:'AMAT',currency:'USD',conid:'100',exchange:'NASDAQ',fx:1,multiplier:1,description:'Applied Materials',quantity:10,costPrice:280,markPrice:300,value:3000,valueBase:3000,unrealized:200,unrealizedBase:200}];
const data:PortfolioSnapshot={connected:true,account:'••••0001',currency:'USD',settings:{activityQueryId:'123',confirmationQueryId:'',expiresOn:'',dailyEnabled:true,confirmationEnabled:false},lastSuccess:'2026-12-24T01:00:00Z',lastSuccessDate:'2026-12-23',lastError:null,positions,positionDate:'2026-12-23',days:[{date:'2026-12-23',nav:10725,startingNav:10000,cash:5000,externalFlow:400,pnl:325,dailyReturn:.0325,returnSource:'broker',attribution:[{symbol:'AMAT',kind:'market',amount:325}],hasReport:true}],trades:[],tradesTruncated:false,logs:[],coverage:{from:'2026-12-23',to:'2026-12-23'},contributions:[{symbol:'AMAT',kind:'market',amount:325}],contributionComplete:true,reportPeriods:[],securityPnl:[{symbol:'AMAT',realized:0,unrealized:200,dividends:0,commission:0}]};
beforeEach(()=>{vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(JSON.stringify(data),{status:200})));});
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
