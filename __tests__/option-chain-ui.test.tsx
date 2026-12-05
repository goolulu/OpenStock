// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import OptionChainPanel from '@/components/stocks/OptionChainPanel';
import en from '@/messages/en.json';

afterEach(()=>vi.unstubAllGlobals());
it('shows mirrored sides, filters by expiration, opens contract details and closes',async()=>{
    const close=vi.fn();
    const fetch=vi.fn(async (url:string)=>{
        const expiration=new URL(url,'https://test.invalid').searchParams.get('expiration') ?? '2026-12-18';
        return Response.json({expiration,expirations:['2026-12-18','2027-01-15'],feed:'indicative',contracts:[
            {symbol:'AMAT-C',strike:300,side:'call',expiration,bid:1.2,openInterest:0},
            {symbol:'AMAT-P',strike:300,side:'put',expiration,bid:3.2},
        ]});
    });
    vi.stubGlobal('fetch',fetch);
    render(<NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
        <OptionChainPanel id="test" symbol="AMAT" anchor={301} close={close}/>
    </NextIntlClientProvider>);
    fireEvent.click(await screen.findByRole('button',{name:'Call 300.00 · Contract details'}));
    expect(screen.getByText('AMAT-C')).toBeTruthy();
    expect(screen.getByText(/trades are delayed/)).toBeTruthy();
    fireEvent.change(screen.getByRole('combobox',{name:'Expiration'}),{target:{value:'2027-01-15'}});
    expect(await screen.findByRole('button',{name:'Put 300.00 · Contract details'})).toBeTruthy();
    expect(fetch.mock.calls[1][0]).toContain('expiration=2027-01-15');
    fireEvent.change(screen.getByRole('combobox',{name:'Side'}),{target:{value:'put'}});
    expect(screen.queryByRole('button',{name:'Call 300.00 · Contract details'})).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'Close options chain'}));
    expect(close).toHaveBeenCalledTimes(1);
});
it('shows clear status if a server credential is not configured',async()=>{
    vi.stubGlobal('fetch',vi.fn(async()=>Response.json({error:'not_configured'},{status:503})));
    render(<NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
        <OptionChainPanel id="test" symbol="AMAT" close={()=>{}}/>
    </NextIntlClientProvider>);
    expect(await screen.findByText('An options data source has not been configured.')).toBeTruthy();
});
