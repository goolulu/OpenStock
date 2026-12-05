import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('server-only',()=>({}));
import { isOptionDate, isOptionUnderlying, optionRows, parseOptionSnapshot } from '@/lib/option-chain';
import { getChartOptionChain } from '@/lib/services/option-chain';

const call='AMAT261218C00300000';
const put='AMAT261218P00300000';
const quote={ bp:1.2, ap:1.4, t:'2026-12-04T20:55:00Z' };
const now=new Date('2026-12-05T12:00:00Z');

afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});

describe('Alpaca chart option chain',()=>{
    it('parses standard contracts and distinguishes zero from absent values',()=>{
        expect(parseOptionSnapshot('AMAT',call,{latestQuote:{bp:0},impliedVolatility:0.31}))
            .toMatchObject({side:'call',expiration:'2026-12-18',strike:300,bid:0,iv:0.31});
        expect(parseOptionSnapshot('AMAT','AMAT1261218C00300000',{})).toBeUndefined();
        expect(parseOptionSnapshot('AMAT','AMAT261230C00000000',{})).toBeUndefined();
        expect(isOptionDate('2026-02-31')).toBe(false);
        expect(isOptionUnderlying('^NDX')).toBe(false);
        expect(isOptionUnderlying('AMAT')).toBe(true);
    });
    it('groups both sides by strike and selects nearest strikes',()=>{
        const a=parseOptionSnapshot('AMAT',call,{})!;
        const b=parseOptionSnapshot('AMAT',put,{})!;
        expect(optionRows([a,b,{...a,strike:500}],301,1)).toEqual([{strike:300,call:a,put:b}]);
        expect(optionRows([a,b,{...a,strike:500}],undefined,1)).toHaveLength(2);
    });
    it('requires runtime credentials without contacting provider',async()=>{
        vi.stubEnv('OPENSTOCK_ALPACA_OPTIONS_KEY_ID','');
        vi.stubEnv('OPENSTOCK_ALPACA_OPTIONS_SECRET_KEY','');
        const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
        await expect(getChartOptionChain('AMAT',undefined,300,now)).rejects.toMatchObject({kind:'not_configured'});
        expect(fetch).not.toHaveBeenCalled();
    });
    it('paginates, honors expiration, and attaches dated OI and volume without filling nulls',async()=>{
        vi.stubEnv('OPENSTOCK_ALPACA_OPTIONS_KEY_ID','fake-key');
        vi.stubEnv('OPENSTOCK_ALPACA_OPTIONS_SECRET_KEY','fake-secret');
        vi.stubEnv('OPENSTOCK_ALPACA_OPTIONS_ACCOUNT','paper');
        vi.stubEnv('OPENSTOCK_ALPACA_OPTIONS_FEED','indicative');
        const fetch=vi.fn(async (url:URL,init:RequestInit)=>{
            expect(init.redirect).toBe('error');
            if(url.pathname.endsWith('/AMAT')) {
                expect(url.searchParams.get('feed')).toBe('indicative');
                return Response.json(url.searchParams.has('page_token')?
                    {snapshots:{[put]:{latestQuote:quote}}}:
                    {snapshots:{[call]:{latestQuote:quote,impliedVolatility:0.32},AMAT270115C00300000:{}},next_page_token:'second'});
            }
            if(url.pathname.endsWith('contracts')) {
                expect(url.origin).toBe('https://paper-api.alpaca.markets');
                expect(url.searchParams.get('expiration_date')).toBe('2026-12-18');
                return Response.json({option_contracts:[{symbol:call,open_interest:'0',open_interest_date:'2026-12-04'}]});
            }
            return Response.json({bars:{[call]:[{v:17,t:'2026-12-04T05:00:00Z'}],[put]:[{v:1,t:'2026-12-05T05:00:00Z'}]}});
        });
        vi.stubGlobal('fetch',fetch);
        const data=await getChartOptionChain('AMAT','2026-12-18',301,now);
        expect(data.expirations).toEqual(['2026-12-18','2027-01-15']);
        expect(data.contracts).toHaveLength(2);
        expect(data.contracts[0]).toMatchObject({iv:0.32,volume:17,volumeDate:'2026-12-04',openInterest:0});
        expect(data.contracts[1].openInterest).toBeUndefined();
        expect(data.contracts[1].volume).toBeUndefined();
    });
});
