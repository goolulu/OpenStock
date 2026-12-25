import { signalPlanZones, type TradePlanZone } from '@/lib/trade-plan';
import type { TradeSignal } from '@/lib/services/trade-signals';
import type { TradePlanDisplayZone } from './trade-plan-primitive';

const ZH_LABELS: Record<TradePlanZone['kind'], string> = {
    confirmation: '突破确认', entry: '入场区', retest: '回踩确认区', target: '目标区', stop: '止损线',
};
export function displaySignalPlan(signal: TradeSignal, locale: string, translate: (key: `zone_${TradePlanZone['kind']}` | 'invalidBelow' | 'invalidAbove') => string): TradePlanDisplayZone[] {
    const zones = signalPlanZones(signal);
    const chinese = locale.startsWith('zh') || /[\u4e00-\u9fff]/.test(signal.rationale);
    let target = 0;
    const targetCount = zones.filter(zone => zone.kind === 'target').length;
    const format = (value: number) => new Intl.NumberFormat(locale, value < 0.01
        ? { maximumSignificantDigits: 8, useGrouping: false }
        : { minimumFractionDigits: 2, maximumFractionDigits: 6, useGrouping: false }).format(value);
    return zones.map(zone => {
        const base = chinese ? ZH_LABELS[zone.kind] : translate(`zone_${zone.kind}`);
        const count = zone.kind === 'target' ? ++target : undefined;
        return { ...zone, title: zone.label ?? (count && targetCount > 1 ? `${base} ${count}` : base),
            ...(zone.invalidates ? { riskText: chinese ? zone.invalidates === 'below' ? '跌破止损' : '突破止损' : translate(zone.invalidates === 'below' ? 'invalidBelow' : 'invalidAbove') } : {}),
            priceText: zone.high === undefined ? format(zone.low) : `${format(zone.low)}–${format(zone.high)}` };
    });
}
