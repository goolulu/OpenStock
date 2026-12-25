import type { IChartApi, ISeriesApi, ISeriesPrimitive, IPrimitivePaneRenderer, Time } from 'lightweight-charts';
import { PLAN_COLORS, type TradePlanZone } from '@/lib/trade-plan';

export type TradePlanDisplayZone = TradePlanZone & { title: string; priceText: string; riskText?: string };
type Size = { width: number; height: number };
type Positioned = { zone: TradePlanDisplayZone; top: number; bottom: number; anchor: number; boundaryYs: number[]; labelVisible: boolean };
const finite = (value: number | null): value is number => value !== null && Number.isFinite(value);
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** Use the actual series price scale (linear/log), not a numeric interpolation. Clip to the price pane. */
export function projectPlanZones(zones: readonly TradePlanDisplayZone[], height: number, coordinate: (price: number) => number | null): Positioned[] {
    return zones.flatMap(zone => {
        const bottomRaw = coordinate(zone.low);
        const topRaw = zone.high === undefined ? bottomRaw : coordinate(zone.high);
        if (!finite(bottomRaw) || !finite(topRaw)) return [];
        const first = Math.min(topRaw, bottomRaw), last = Math.max(topRaw, bottomRaw);
        const top = zone.kind === 'stop' && zone.invalidates === 'above' ? 0 : first;
        const bottom = zone.kind === 'stop' && zone.invalidates === 'below' ? height : last;
        if (top > height || bottom < 0) return [];
        const clippedTop = clamp(top, 0, height), clippedBottom = clamp(bottom, 0, height);
        const labelVisible = last >= 0 && first <= height;
        return [{ zone, top: clippedTop, bottom: clippedBottom,
            anchor: clamp((first + last) / 2, 0, height),
            boundaryYs: [...new Set([topRaw, bottomRaw])].filter(y => y >= 0 && y <= height), labelVisible }];
    });
}

/** Pack labels in price order, leaving their leaders at the exact zone coordinate. */
export function layoutPlanLabels<T extends { anchor: number }>(items: readonly T[], height: number, rowHeight = 24, gap = 4): Array<T & { center: number }> {
    if (height < items.length * rowHeight + Math.max(0, items.length - 1) * gap + 8) return [];
    const ordered = [...items].sort((a, b) => a.anchor - b.anchor);
    const margin = 4 + rowHeight / 2;
    const stride = rowHeight + gap;
    const centers = ordered.map((item, index) => Math.max(clamp(item.anchor, margin, height - margin), index * stride + margin));
    for (let i = centers.length - 1; i >= 0; i--) {
        centers[i] = Math.min(centers[i], i + 1 < centers.length ? centers[i + 1] - stride : height - margin);
    }
    return ordered.map((item, i) => ({ ...item, center: centers[i] }));
}

function line(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number) {
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
}

/** Native pane views keep bands underneath candles and labels above them, including exported screenshots. */
export function createTradePlanPrimitive(
    chart: Pick<IChartApi, 'timeScale'>,
    series: Pick<ISeriesApi<'Candlestick'>, 'priceToCoordinate'>,
    date: Time,
    zones: readonly TradePlanDisplayZone[],
): ISeriesPrimitive {
    const geometry = (context: CanvasRenderingContext2D, { width, height }: Size) => {
        const origin = chart.timeScale().timeToCoordinate(date);
        if (!finite(origin) || origin >= width || width <= 0 || height <= 0) return;
        const x = Math.max(0, origin);
        const positioned = projectPlanZones(zones, height, price => series.priceToCoordinate(price));
        const fontSize = width < 460 ? 11 : 12;
        const font = `600 ${fontSize}px system-ui, sans-serif`;
        context.font = font;
        const visible = positioned.filter(item => item.labelVisible);
        const texts = visible.map(({zone}) => `${zone.title}   ${zone.priceText}`);
        const labelWidth = Math.max(0, ...texts.map(text => Math.ceil(context.measureText(text).width) + 18));
        const labels = labelWidth <= width * 0.62 ? layoutPlanLabels(visible, height, 24, 4) : [];
        // Indicator last-value chips can extend left of the price scale. Keep tags clear of that occupied gutter.
        const axisGutter = Math.min(112, Math.round(width * 0.15));
        const labelX = width - labelWidth - axisGutter;
        const end = labels.length && x + 28 < labelX ? labelX - 19 : width;
        return {x, origin, positioned, labels, labelX, labelWidth, end, font};
    };
    const background: IPrimitivePaneRenderer = {
        draw(target) {
            target.useMediaCoordinateSpace(({context, mediaSize}) => {
                context.save();
                const g = geometry(context, mediaSize);
                if (g) for (const {zone, top, bottom} of g.positioned) {
                    if (bottom > top) {
                        context.fillStyle = PLAN_COLORS[zone.kind].fill;
                        context.fillRect(g.x, top, mediaSize.width - g.x, bottom - top);
                    }
                }
                context.restore();
            });
        },
    };
    const foreground: IPrimitivePaneRenderer = {
        draw(target) {
            target.useMediaCoordinateSpace(({context: ctx, mediaSize}) => {
                ctx.save();
                const g = geometry(ctx, mediaSize);
                if (!g) { ctx.restore(); return; }
                for (const item of g.positioned) {
                    const { zone } = item;
                    ctx.strokeStyle = PLAN_COLORS[zone.kind].color;
                    ctx.globalAlpha = 0.88;
                    ctx.lineWidth = 1;
                    ctx.setLineDash(zone.high === undefined ? [5, 4] : []);
                    for (const y of item.boundaryYs) line(ctx, g.x, y, mediaSize.width, y);
                    if (zone.riskText && item.bottom - item.top > 45 && g.end - g.x > 140) {
                        ctx.setLineDash([]); ctx.font = g.font; ctx.fillStyle = PLAN_COLORS.stop.color;
                        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
                        ctx.fillText(zone.riskText, (g.x + g.end) / 2, (item.top + item.bottom) / 2, g.end - g.x - 12);
                    }
                }
                ctx.globalAlpha = 1; ctx.setLineDash([]); ctx.font = g.font;
                ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
                for (const item of g.labels) {
                    const color = PLAN_COLORS[item.zone.kind];
                    if (g.end < g.labelX) {
                        ctx.strokeStyle = color.color; ctx.lineWidth = 1.25;
                        line(ctx, g.end, item.anchor, g.labelX - 8, item.center);
                        line(ctx, g.labelX - 8, item.center, g.labelX, item.center);
                        ctx.fillStyle = color.color;
                        ctx.beginPath(); ctx.arc(g.end, item.anchor, 2.5, 0, Math.PI * 2); ctx.fill();
                    }
                    ctx.fillStyle = color.background;
                    ctx.strokeStyle = color.color;
                    ctx.lineWidth = 1;
                    ctx.beginPath(); ctx.roundRect(g.labelX, item.center - 12, g.labelWidth, 24, 5); ctx.fill(); ctx.stroke();
                    ctx.fillStyle = color.color;
                    ctx.fillText(`${item.zone.title}   ${item.zone.priceText}`, g.labelX + 9, item.center, g.labelWidth - 18);
                }
                if (g.origin >= 0) {
                    ctx.strokeStyle = '#d8dade78'; ctx.lineWidth = 1; ctx.setLineDash([5, 4]);
                    line(ctx, g.origin, 0, g.origin, mediaSize.height);
                }
                ctx.restore();
            });
        },
    };
    const views = [
        { zOrder: () => 'bottom' as const, renderer: () => background },
        { zOrder: () => 'top' as const, renderer: () => foreground },
    ];
    return { paneViews: () => views };
}
