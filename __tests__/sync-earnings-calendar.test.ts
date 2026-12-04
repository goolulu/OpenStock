import { describe, expect, it, vi } from 'vitest';
import { syncCalendar } from '../scripts/sync-earnings-calendar.mjs';

const now = () => new Date('2026-12-04T14:00:00Z');
const current = '2026-11-30';
type Row = { date:string; symbol:string; epsActual?:number };
type Week = { _id:string; rows:Row[]; refreshedAt:Date };

function fixture(seed:Week[] = []) {
    const docs = new Map(seed.map(doc=>[doc._id,doc]));
    const collection = {
        find:vi.fn(()=>({toArray:async()=>[...docs.values()]})),
        insertOne:vi.fn(async(doc:Week)=>{ docs.set(doc._id,doc); }),
        replaceOne:vi.fn(async(filter:{_id:string; refreshedAt:Date},doc:Week)=>{
            if (docs.get(filter._id)?.refreshedAt !== filter.refreshedAt) return {matchedCount:0};
            docs.set(doc._id,doc);
            return {matchedCount:1};
        }),
    };
    return { docs,collection };
}

describe('scheduled earnings calendar snapshots',()=>{
    it('backfills exactly the calendar range including explicit empty weeks; refreshes recent/future only thereafter',async()=>{
        const {docs,collection}=fixture();
        const load=vi.fn(async(from:string,to:string) => (from<=current && to>=current)
            ? [{date:current,symbol:'MSFT',epsActual:0,extra:'omit'},{date:'2026-11-29',symbol:'NO'},{date:current,symbol:'BAD@'}]
            : []);
        const first=await syncCalendar(collection,{now,load});
        expect(first.published).toBe(65);
        expect(first.failures).toEqual([]);
        expect(docs.get(current)?.rows).toEqual([{date:current,symbol:'MSFT',epsActual:0}]);
        expect(docs.get('2025-12-01')?.rows).toEqual([]);
        expect(docs.get('2027-02-22')?.rows).toEqual([]);
        expect(load.mock.calls.length).toBeLessThan(35);
        const second=await syncCalendar(collection,{now:()=>new Date('2026-12-04T16:00:00Z'),load});
        expect(second.published).toBe(15);
        expect(docs.get('2025-12-01')?.refreshedAt).toEqual(now());
    });

    it('retains the last successful week when FMP fails or unexpectedly returns it empty',async()=>{
        const snapshot={_id:current, refreshedAt:new Date('2026-12-03'), rows:[{date:current,symbol:'MSFT'}]};
        const {docs,collection}=fixture([snapshot]);
        const attrs={now};
        const error=await syncCalendar(collection,{...attrs,load:async()=>{throw new Error('private');}});
        expect(error.failures.find((item:{week:string})=>item.week===current)?.reason).toBe('Calendar batch failed');
        expect(docs.get(current)).toBe(snapshot);
        await syncCalendar(collection,{...attrs,load:async()=>[]});
        expect(docs.get(current)).toBe(snapshot);
    });

    it('splits vendor-capped ranges before publishing',async()=>{
        const {docs,collection}=fixture();
        const load=vi.fn(async(from:string,to:string) => {
            if (from==='2026-11-30' && to==='2026-12-11') return Array(4000).fill({date:current,symbol:'CAP'});
            return from<=current && to>=current ? [{date:current,symbol:'AAPL'}] : [];
        });
        const result=await syncCalendar(collection,{now,load});
        expect(result.failures).toEqual([]);
        expect(docs.get(current)?.rows).toEqual([{date:current,symbol:'AAPL'}]);
        expect(load.mock.calls.some(([from,to])=>from==='2026-11-30' && to==='2026-12-05')).toBe(true);
    });
});
