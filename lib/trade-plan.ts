import { z } from 'zod';

export const PLAN_ZONE_KINDS = ['confirmation', 'entry', 'retest', 'target', 'stop'] as const;
export const PLAN_INVALIDATIONS = ['below', 'above'] as const;
const price = z.number().finite().positive();
export const tradePlanZoneSchema = z.strictObject({
    kind: z.enum(PLAN_ZONE_KINDS),
    low: price.describe('Price or lower boundary of the zone.'),
    high: price.optional().describe('Upper boundary of an actual price range. Omit for an exact price line.'),
    invalidates: z.enum(PLAN_INVALIDATIONS).optional().describe('For a stop only, the side on which the plan becomes invalid.'),
    label: z.string().trim().min(1).max(48).optional(),
}).superRefine(({ kind, low, high, invalidates }, ctx) => {
    if (high !== undefined && (high <= low || kind === 'confirmation' || kind === 'stop')) {
        ctx.addIssue({ code: 'custom', path: ['high'], message: 'Only entry, retest and target zones can have an upper boundary greater than the lower boundary' });
    }
    if (invalidates !== undefined && kind !== 'stop') {
        ctx.addIssue({ code: 'custom', path: ['invalidates'], message: 'Invalidation side applies only to a stop' });
    }
});
export const tradePlanZonesSchema = z.array(tradePlanZoneSchema).min(1).max(8).superRefine((zones, ctx) => {
    if (zones.filter(({ kind }) => kind === 'stop').length > 1 || zones.filter(({ kind }) => kind === 'confirmation').length > 1) {
        ctx.addIssue({ code: 'custom', message: 'A plan may contain at most one stop and one breakout confirmation' });
    }
});
export type TradePlanZone = z.output<typeof tradePlanZoneSchema>;
type SignalPriceSource = {
    rationale: string;
    currency?: string;
    direction: 'BUY' | 'SELL' | 'HOLD';
    entryPrice?: number;
    stopLoss?: number;
    takeProfit?: number;
    priceZones?: TradePlanZone[];
};
const number = '(\\d+(?:\\.\\d+)?)';
const range = String.raw`${number}\s*(?:–|—|-|~|～|至|到)\s*${number}`;
const validPrice = (value: number | undefined): value is number => value !== undefined && Number.isFinite(value) && value > 0;

/** Read only explicitly named levels in old notes. Never turn nearby prices or percentages into a plan. */
function legacyZones(signal: SignalPriceSource): TradePlanZone[] {
    const text = signal.rationale;
    const result: TradePlanZone[] = [];
    const addRange = (kind: 'retest' | 'target' | 'entry', match: RegExpExecArray | null) => {
        if (!match) return;
        const low = Number(match[1]), high = Number(match[2]);
        if (validPrice(low) && validPrice(high) && low < high) result.push({ kind, low, high });
    };
    const breakout = new RegExp(String.raw`(?:(?:日线收上|收盘(?:站上|突破))\s*\$?${number}\s*后|(?:突破确认(?:价|位)?(?:为|[:：])|breakout confirmation\s*[:=]\s*|if (?:the )?(?:daily )?close(?:s)? above\s+)\s*\$?${number})(?![\d.%％])`, 'i').exec(text);
    const breakoutPrice = Number(breakout?.[1] ?? breakout?.[2]);
    if (validPrice(breakoutPrice)) result.push({ kind: 'confirmation', low: breakoutPrice });
    addRange('retest', new RegExp(String.raw`(?:回踩(?:确认区|观察区|区)?(?:为|[:：])?|retest(?: zone)?\s*[:=]?)\s*\$?${range}(?![\d.%％])`, 'i').exec(text));
    addRange('entry', new RegExp(String.raw`(?:入场区|买入区|entry zone)\s*(?:为|[:：=])\s*\$?${range}(?![\d.%％])`, 'i').exec(text));
    for (const match of text.matchAll(new RegExp(String.raw`(?:(?:第[一二三四五六七八九十\d]+)?目标区(?:为|[:：])|(?:target(?: zone)?\s*\d*)\s*[:=])\s*\$?${range}(?![\d.%％])`, 'gi'))) {
        addRange('target', match);
    }
    const stop = new RegExp(String.raw`(?:止损(?:线|价|位)?(?:为|[:：])|stop(?: loss)?\s*[:=])\s*\$?${number}(?![\d.%％])`, 'i').exec(text);
    if (stop && validPrice(Number(stop[1]))) result.push({ kind: 'stop', low: Number(stop[1]) });
    return result.slice(0, 8);
}

export function signalPlanZones(signal: SignalPriceSource): TradePlanZone[] {
    if (!signal.currency) return [];
    // Structured plans are authoritative: do not reinterpret prose or duplicate their levels.
    if (signal.priceZones?.length) {
        const parsed = tradePlanZonesSchema.safeParse(signal.priceZones);
        if (parsed.success) return parsed.data;
    }
    const zones = legacyZones(signal);
    const has = (kind: TradePlanZone['kind']) => zones.some((zone) => zone.kind === kind);
    if (validPrice(signal.entryPrice) && !has('entry') && !has('retest') && !has('confirmation')) zones.push({ kind: 'entry', low: signal.entryPrice });
    if (validPrice(signal.takeProfit) && !has('target')) zones.push({ kind: 'target', low: signal.takeProfit });
    if (validPrice(signal.stopLoss) && !has('stop')) zones.push({ kind: 'stop', low: signal.stopLoss });
    const stop = zones.find(({ kind }) => kind === 'stop');
    if (stop) {
        // Infer a risk side only from the actual price geometry; SELL can also close a long.
        const other = zones.filter(({ kind }) => kind !== 'stop');
        if (other.length && other.every(({ low }) => low > stop.low)) stop.invalidates = 'below';
        else if (other.length && other.every(({ low, high }) => (high ?? low) < stop.low)) stop.invalidates = 'above';
    }
    return zones.slice(0, 8);
}

export const PLAN_COLORS: Record<TradePlanZone['kind'], { color: string; fill: string; background: string }> = {
    confirmation: { color: '#72aafc', fill: '#327bfa29', background: '#192e49' },
    entry: { color: '#55d6dc', fill: '#15b6c62b', background: '#17383b' },
    retest: { color: '#55d6dc', fill: '#15b6c62b', background: '#17383b' },
    target: { color: '#86de81', fill: '#4dbd5933', background: '#233e29' },
    stop: { color: '#ff696b', fill: '#e5505030', background: '#49282b' },
};

export const isDetailedSignalPlan = (signal: SignalPriceSource) => signalPlanZones(signal).some(({ high }) => high !== undefined);
