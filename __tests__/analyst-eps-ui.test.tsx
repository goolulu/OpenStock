// @vitest-environment jsdom

import { fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AnalystEpsPanel from '@/components/stocks/AnalystEpsPanel';
import en from '@/messages/en.json';

afterEach(()=>vi.unstubAllGlobals());
describe('analyst EPS indicator panel',()=>{
    it('defaults to funded annual data, supports fiscal selection, and explains restricted quarterly data',async()=>{
        const loader=vi.fn(async (url:string)=>{
            const q=new URL(url,'http://localhost').searchParams;
            if(q.get('period')==='quarter') return Response.json({error:'plan_restricted'},{status:402});
            return Response.json({
                selected:q.get('target') ?? '2027-08-31',history:[],historyAvailable:true,
                estimates:[{periodEnd:'2027-08-31',consensus:-1.07,analysts:1},{periodEnd:'2028-08-31',consensus:1.25,analysts:1}],
            });
        });
        vi.stubGlobal('fetch',loader);
        render(<NextIntlClientProvider locale="en" messages={en} timeZone="UTC"><AnalystEpsPanel symbol="BMNR"/></NextIntlClientProvider>);
        expect(await screen.findByText('-1.07')).not.toBeNull();
        expect(screen.getByText(/Not enough observations/)).not.toBeNull();
        fireEvent.change(screen.getByRole('combobox'),{target:{value:'2028-08-31'}});
        expect(await screen.findByText('1.25')).not.toBeNull();
        fireEvent.click(screen.getByRole('button',{name:'Quarterly'}));
        expect(await screen.findByText(/not available on the current FMP plan/)).not.toBeNull();
        expect(screen.queryByText('1.25')).toBeNull();
    });
});
