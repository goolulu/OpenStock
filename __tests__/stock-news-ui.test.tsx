// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render,screen,fireEvent,waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import StockNewsCard from '@/components/stocks/StockNewsCard';
import en from '@/messages/en.json';
const data={symbol:'HOOD',status:'fresh',refreshMinutes:15,lastSuccessAt:'2026-12-23T15:00:00Z',lastAttemptAt:'2026-12-23T15:00:00Z',nextRefreshAt:'2099-12-23T15:15:00Z',canRefresh:true,articles:Array.from({length:7},(_,i)=>({id:'news-'+i,url:`https://example.com/${i}`,title:`Headline ${i}`,summary:'Source snippet',publisher:'Example publisher',publishedAt:'2026-12-23T14:00:00Z',category:i===6?'earnings':'company',providers:['FMP']}))};
const view=()=>render(<NextIntlClientProvider locale="en" messages={en} timeZone="UTC"><StockNewsCard symbol="HOOD"/></NextIntlClientProvider>);
afterEach(()=>vi.unstubAllGlobals());
describe('stock news panel',()=>{
 it('loads cache first, filters and paginates locally, refreshes manually and keeps items on failure',async()=>{const fetcher=vi.fn().mockResolvedValueOnce(Response.json(data)).mockResolvedValueOnce(Response.json({error:'cache_unavailable'},{status:503}));vi.stubGlobal('fetch',fetcher);view();expect(await screen.findByText('Headline 0')).toBeTruthy();expect(screen.queryByText('Headline 6')).toBeNull();expect(fetcher).toHaveBeenCalledTimes(1);
 fireEvent.click(screen.getByRole('button',{name:'Load more'}));expect(screen.getByText('Headline 6')).toBeTruthy();fireEvent.click(screen.getByRole('button',{name:'Earnings'}));expect(screen.queryByText('Headline 0')).toBeNull();expect(screen.getByText('Headline 6')).toBeTruthy();expect(fetcher).toHaveBeenCalledTimes(1);
 fireEvent.click(screen.getByRole('button',{name:'Refresh'}));expect(await screen.findByText(/Previously displayed articles are retained/)).toBeTruthy();expect(screen.getByText('Headline 6')).toBeTruthy();expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({symbol:'HOOD',mode:'manual'});});
 it('shows cached news while auto refresh is pending, then updates only the news panel',async()=>{let resolve!:(r:Response)=>void;const fetcher=vi.fn().mockResolvedValueOnce(Response.json({...data,status:'stale',nextRefreshAt:'2000-01-01T00:00:00Z'})).mockImplementationOnce(()=>new Promise(r=>{resolve=r;}));vi.stubGlobal('fetch',fetcher);view();expect(await screen.findByText('Headline 0')).toBeTruthy();await waitFor(()=>expect(fetcher).toHaveBeenCalledTimes(2));expect(screen.getByText(/Updating/)).toBeTruthy();resolve(Response.json({...data,articles:[{...data.articles[0],title:'New story'}],outcome:'refreshed'}));expect(await screen.findByText('New story')).toBeTruthy();expect(screen.queryByText('Headline 0')).toBeNull();});
});
