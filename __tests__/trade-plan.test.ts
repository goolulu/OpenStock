import { describe, expect, it } from 'vitest';
import { signalPlanZones, tradePlanZonesSchema } from '@/lib/trade-plan';
import { layoutPlanLabels, projectPlanZones } from '@/components/stocks/trade-plan-primitive';
import { TOOL_SCHEMAS } from '@/lib/mcp/contracts';

const legacy = {
    direction: 'HOLD' as const,
    currency: 'USD',
    rationale: '12 月 4 日日线复盘。收盘 69.06 美元，低于 70.24 美元颈线，信号为观望。日线收上 70.24 后，若缩量回踩 69.50–70.00 并企稳，再确认买入。条件计划的初始止损为 66.60，第一目标区为 72.00–73.25，第二目标区为 75.87–76.61。',
};
const expected = [
    { kind: 'confirmation', low: 70.24 },
    { kind: 'retest', low: 69.5, high: 70 },
    { kind: 'target', low: 72, high: 73.25 },
    { kind: 'target', low: 75.87, high: 76.61 },
    { kind: 'stop', low: 66.6, invalidates: 'below' },
];
describe('structured trading plan', () => {
    it('reconstructs only the explicitly named prices of a legacy HOOD plan, not its close or historical observations', () => {
        expect(signalPlanZones(legacy)).toEqual(expected);
        expect(signalPlanZones({...legacy, currency: undefined})).toEqual([]);
        expect(signalPlanZones({...legacy, rationale: 'Close 69.06, range 69.50–70.00, EPS 7.20, return 5%'})).toEqual([]);
        expect(signalPlanZones({...legacy, rationale: '第一目标区为 72.00–73.25%，止损为 6.60%'})).toEqual([]);
    });
    it('preserves legacy exact levels without inventing a range; infers either side only from prices', () => {
        expect(signalPlanZones({...legacy, rationale:'', entryPrice: 100, stopLoss: 105, takeProfit: 90})).toEqual([
            {kind:'entry',low:100},{kind:'target',low:90},{kind:'stop',low:105,invalidates:'above'},
        ]);
        expect(signalPlanZones({...legacy, rationale:'', stopLoss: 100})).toEqual([{kind:'stop',low:100}]);
    });
    it('prioritizes explicit typed zones and rejects bad currency or invalid ranges', () => {
        const zones = tradePlanZonesSchema.parse(expected);
        expect(signalPlanZones({...legacy, rationale:'日线收上 900 后', priceZones:zones})).toEqual(zones);
        const base = { symbol:'HOOD', direction:'HOLD', timeframe:'1d', analyzedAt:'2026-12-04T21:00:00Z', barTime:'2026-12-04', rationale:'Conditional plan', idempotencyKey:'plan-1' };
        expect(TOOL_SCHEMAS.save_trade_signal.safeParse({...base,currency:'USD',priceZones:zones}).success).toBe(true);
        expect(TOOL_SCHEMAS.save_trade_signal.safeParse({...base,priceZones:zones}).success).toBe(false);
        for (const zone of [{kind:'target',low:4,high:3}, {kind:'stop',low:3,high:4}, {kind:'entry',low:3,invalidates:'below'}, {kind:'target',low:0}, {kind:'other',low:2}]) {
            expect(tradePlanZonesSchema.safeParse([zone]).success).toBe(false);
        }
        expect(tradePlanZonesSchema.safeParse([{kind:'stop',low:3},{kind:'stop',low:5}]).success).toBe(false);
    });
});

describe('trade plan projection independent of price scale', () => {
    const display = tradePlanZonesSchema.parse(expected).map(zone => ({...zone, title:zone.kind, priceText:String(zone.low)}));
    it('calls the chart on both range boundaries and shades only below the known stop', () => {
        const coord = (value:number) => 900 - value * 10;
        const result = projectPlanZones(display, 300, coord);
        const retest = result.find(({zone}) => zone.kind === 'retest');
        expect(retest).toMatchObject({top:200,bottom:205,anchor:202.5,boundaryYs:[200,205]});
        const stop = result.find(({zone}) => zone.kind === 'stop');
        expect(stop).toMatchObject({top:234,bottom:300,boundaryYs:[234]});
        expect(projectPlanZones([{...display.at(-1)!, invalidates:'above'}],300,coord)[0]).toMatchObject({top:0,bottom:234});
        const log = (price:number) => 2000 - Math.log(price)*400;
        const projected=projectPlanZones(display,500,log).find(({zone}) => zone.kind === 'retest');
        expect(projected?.top).toBeCloseTo(log(70)); expect(projected?.bottom).toBeCloseTo(log(69.5));
    });
    it('clips outside bounds and separates overlapping labels without shifting the underlying price anchors', () => {
        const result = projectPlanZones(display, 20, price => price - 70);
        expect(result.every(zone => zone.top >= 0 && zone.bottom <= 20)).toBe(true);
        const placements = layoutPlanLabels([{anchor:50},{anchor:51},{anchor:52},{anchor:53},{anchor:54}],160);
        expect(placements.map(item=>item.anchor)).toEqual([50,51,52,53,54]);
        expect(placements.every((item,index) => index === 0 || item.center-placements[index-1].center >= 28)).toBe(true);
        expect(placements[0].center).toBeGreaterThanOrEqual(16);
        expect(placements.at(-1)?.center).toBeLessThanOrEqual(144);
        expect(layoutPlanLabels([{anchor:1},{anchor:2}],35)).toEqual([]);
    });
});
