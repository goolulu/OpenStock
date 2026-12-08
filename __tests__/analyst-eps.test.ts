import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { normalizeAnalystEps, selectEpsPeriod } from '@/lib/analyst-eps';

const mocked = vi.hoisted(() => ({ auth:vi.fn(), rate:vi.fn(), fmp:vi.fn(), connect:vi.fn(),
    createIndex:vi.fn(), bulk:vi.fn(), find:vi.fn(), toArray:vi.fn(), hasKey:vi.fn() }));
vi.mock('server-only',()=>({}));
vi.mock('@/lib/better-auth/auth',()=>({getSession:mocked.auth}));
vi.mock('@/lib/rate-limit',()=>({isRateLimited:mocked.rate}));
vi.mock('@/lib/fmp-client',()=>({fetchFmp:mocked.fmp,hasFmpKey:mocked.hasKey,
    FmpHttpError:class extends Error { constructor(readonly status:number) { super('test'); } }}));
vi.mock('@/database/mongoose',()=>({connectToDatabase:mocked.connect}));

import { GET } from '@/app/api/analyst-eps/route';
import { getAnalystEps } from '@/lib/services/analyst-eps';
import { FmpHttpError } from '@/lib/fmp-client';

const rows=[
    {symbol:'BMNR',date:'2028-08-31',epsAvg:1.25,epsLow:1.25,epsHigh:1.25,numAnalystsEps:1},
    {symbol:'BMNR',date:'2027-08-31',epsAvg:-1.07,epsLow:-1.07,epsHigh:-1.07,numAnalystsEps:1},
    {symbol:'BMNR',date:'2026-08-31',epsAvg:-16.18,numAnalystsEps:1},
];
const request = (params = 'symbol=BMNR&period=annual') => new NextRequest(`http://localhost/api/analyst-eps?${params}`);
beforeEach(()=>{
    vi.resetAllMocks();
    mocked.auth.mockResolvedValue({user:{id:'viewer'}});
    mocked.rate.mockResolvedValue(false);
    mocked.hasKey.mockReturnValue(true);
    mocked.fmp.mockResolvedValue(rows);
    mocked.connect.mockResolvedValue({connection:{db:{collection:()=>({
        createIndex:mocked.createIndex,bulkWrite:mocked.bulk,
        find:mocked.find,
    })}}});
    mocked.find.mockReturnValue({sort:()=>({limit:()=>({toArray:mocked.toArray})})});
    mocked.toArray.mockResolvedValue([{observedOn:'2026-12-04',consensus:-1.07},{observedOn:'2026-12-03',consensus:-1.25}]);
});

describe('analyst EPS estimates',()=>{
    it('retains negative consensus, labels by fiscal period end, and discards unrelated/malformed estimates',()=>{
        const estimates=normalizeAnalystEps([...rows,{symbol:'AMZN',date:'2029-03-31',epsAvg:5},
            {symbol:'BMNR',date:'2026-02-31',epsAvg:0}], 'BMNR');
        expect(estimates.map(({consensus})=>consensus)).toEqual([-16.18,-1.07,1.25]);
        expect(selectEpsPeriod(estimates,'2026-12-04')).toBe('2027-08-31');
        expect(selectEpsPeriod(estimates,'2026-12-04','2028-08-31')).toBe('2028-08-31');
    });

    it('writes one insertion-only observation per Eastern day and reads only the selected fiscal period',async()=>{
        const data=await getAnalystEps('BMNR','annual','2027-08-31',new Date('2026-12-05T02:00:00Z'));
        expect(mocked.fmp).toHaveBeenCalledWith('analyst-estimates',{symbol:'BMNR',period:'annual',page:'0',limit:'10'},3600);
        const recorded=mocked.bulk.mock.calls[0][0][1].updateOne;
        expect(recorded.upsert).toBe(true);
        expect(recorded.update).toEqual({$setOnInsert:expect.objectContaining({
            ticker:'BMNR',period:'annual',periodEnd:'2027-08-31',observedOn:'2026-12-04',consensus:-1.07,
        })});
        expect(mocked.find.mock.calls[0][0]).toEqual({ticker:'BMNR',period:'annual',periodEnd:'2027-08-31'});
        expect(data.history.map(x=>x.observedOn)).toEqual(['2026-12-03','2026-12-04']);
    });

    it('keeps latest EPS usable if the revision store fails',async()=>{
        mocked.connect.mockRejectedValueOnce(Error('storage failure'));
        const data=await getAnalystEps('BMNR','annual',undefined,new Date('2026-12-04'));
        expect(data).toMatchObject({estimates:expect.any(Array),history:[],historyAvailable:false});
    });

    it('blocks anonymous and invalid requests, and distinguishes an FMP plan restriction',async()=>{
        mocked.auth.mockResolvedValueOnce(null);
        expect((await GET(request())).status).toBe(401);
        expect((await GET(request('symbol=BMNR&period=weekly'))).status).toBe(400);
        expect(mocked.fmp).not.toHaveBeenCalled();
        mocked.fmp.mockRejectedValueOnce(new FmpHttpError(402));
        const restricted=await GET(request('symbol=BMNR&period=quarter'));
        expect(restricted.status).toBe(402);
        expect(await restricted.json()).toEqual({error:'plan_restricted'});
    });
});
