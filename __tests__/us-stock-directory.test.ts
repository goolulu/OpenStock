import { describe, expect, it, vi } from 'vitest';
import { DIRECTORY_ID, normalizeExchangeDirectory, refreshDirectory } from '../scripts/sync-us-stock-directory.mjs';

const listings=(exchange:string,size:number)=>Array.from({length:size},(_,i)=>({
    symbol:`A${i}`,companyName:`Company ${i}`,exchangeShortName:exchange,isActivelyTrading:true,
}));
const full={NASDAQ:listings('NASDAQ',1200),NYSE:listings('NYSE',800),AMEX:listings('AMEX',100)};
const time = new Date('2026-12-04T00:00:00Z');
const wait = async () => {};

describe('persistent U.S. equity reference data',()=>{
    it('publishes the first complete directory in one insert',async()=>{
        const target={findOne:vi.fn().mockResolvedValue(null),insertOne:vi.fn().mockResolvedValue({}),replaceOne:vi.fn()};
        const result=await refreshDirectory(target,{load:async exchange=>full[exchange as keyof typeof full],wait,now:()=>time});
        expect(result.total).toBe(2100);
        expect(target.insertOne).toHaveBeenCalledOnce();
        expect(target.replaceOne).not.toHaveBeenCalled();
        expect(target.insertOne).toHaveBeenCalledWith(expect.objectContaining({
            _id:DIRECTORY_ID,refreshedAt:time,counts:{NASDAQ:1200,NYSE:800,AMEX:100},
        }));
    });
    it('uses compare-and-replace and refuses to overwrite a newer snapshot',async()=>{
        const previous=new Date('2026-12-03T00:00:00Z');
        const target={findOne:vi.fn().mockResolvedValue({refreshedAt:previous,counts:{NASDAQ:1200,NYSE:800,AMEX:100}}),
            insertOne:vi.fn(),replaceOne:vi.fn().mockResolvedValue({matchedCount:0})};
        await expect(refreshDirectory(target,{load:async exchange=>full[exchange as keyof typeof full],wait,now:()=>time})).rejects.toThrow('retained newer version');
        expect(target.replaceOne.mock.calls[0][0]).toEqual({_id:DIRECTORY_ID,refreshedAt:previous});
        expect(target.insertOne).not.toHaveBeenCalled();
    });
    it('retains the previous snapshot on one upstream timeout or a suspicious directory shrink',async()=>{
        const target={findOne:vi.fn()
            .mockResolvedValueOnce({refreshedAt:time,counts:{NASDAQ:1200,NYSE:800,AMEX:100}})
            .mockResolvedValueOnce({refreshedAt:time,counts:{NASDAQ:3300,NYSE:800,AMEX:100}}),
            insertOne:vi.fn(),replaceOne:vi.fn()};
        await expect(refreshDirectory(target,{load:async exchange=>{if(exchange==='AMEX') throw Error('timed out'); return full[exchange as keyof typeof full];},wait})).rejects.toThrow('timed out');
        await expect(refreshDirectory(target,{load:async exchange=>full[exchange as keyof typeof full],wait})).rejects.toThrow('below the publish threshold');
        expect(target.replaceOne).not.toHaveBeenCalled();
        expect(target.insertOne).not.toHaveBeenCalled();
    });
    it('does not accept ETFs, funds, wrong exchanges or malformed symbols',()=>{
        const rows=[...listings('AMEX',90),
            {symbol:'BAD',companyName:'Unwanted',exchangeShortName:'AMEX',isEtf:true},
            {symbol:'FUND',companyName:'Unwanted',exchangeShortName:'AMEX',isFund:true},
            {symbol:'FOREIGN',companyName:'Unwanted',exchangeShortName:'TSX'},
            {symbol:'BAD/URL',companyName:'Unwanted',exchangeShortName:'AMEX'},
        ];
        expect(normalizeExchangeDirectory('AMEX',rows)).toHaveLength(90);
    });
});
