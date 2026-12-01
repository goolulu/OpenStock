import type { IChartApi, IPrimitivePaneRenderer, ISeriesApi, ISeriesPrimitive, Time, UTCTimestamp } from 'lightweight-charts';
import type { ChartTime } from '@/lib/chart-bars';
import type { ChartPattern } from '@/lib/chart-patterns';

export type DrawingPoint = { time: ChartTime; price: number };
export type ManualChartDrawing =
    | { type: 'trend_line'; start: DrawingPoint; end: DrawingPoint }
    | { type: 'horizontal_line'; price: number }
    | { type: 'price_zone'; startTime: ChartTime; endTime: ChartTime; low: number; high: number };

type Drawing = ChartPattern['drawings'][number] | ManualChartDrawing;
type Preview = { anchor?: DrawingPoint; drawing?: ManualChartDrawing };

export const toSeriesTime = (time: ChartTime): Time => typeof time === 'number' ? time as UTCTimestamp : time;

export function fromSeriesTime(time?: Time): ChartTime | undefined {
    if (typeof time !== 'object') return time;
    return [String(time.year).padStart(4, '0'), String(time.month).padStart(2, '0'), String(time.day).padStart(2, '0')].join('-');
}

const isCoordinate = (value: number | null): value is number => value !== null && Number.isFinite(value);

export function createChartDrawingPrimitive(
    chart: IChartApi,
    candles: ISeriesApi<'Candlestick'>,
    drawings: readonly Drawing[],
    manual = false,
): ISeriesPrimitive & { setPreview: (preview: Preview) => void } {
    const scale = chart.timeScale();
    const color = manual ? '#67dbc5' : '#baa0ff';
    const xAt = (time: ChartTime) => scale.timeToCoordinate(toSeriesTime(time));
    let preview: Preview = {};
    let refresh: (() => void) | undefined;
    const visibleDrawings = () => preview.drawing ? [...drawings, preview.drawing] : drawings;
    const background: IPrimitivePaneRenderer = {
        draw: () => {},
        drawBackground(target) {
            target.useMediaCoordinateSpace(({ context, mediaSize }) => {
                context.save();
                const range = scale.getVisibleLogicalRange();
                const padding = range
                    ? mediaSize.width / Math.max(1, range.to - range.from + 1) / 2
                    : scale.options().barSpacing / 2;
                for (const drawing of visibleDrawings()) {
                    if (drawing.type === 'trend_line' || drawing.type === 'horizontal_line') continue;
                    const start = xAt(drawing.startTime);
                    const end = xAt(drawing.endTime);
                    if (!isCoordinate(start) || !isCoordinate(end)) continue;
                    const inset = manual ? 0 : padding;
                    const left = start - inset;
                    const width = end - start + inset * 2;
                    if (drawing.type === 'candle_range') {
                        context.fillStyle = 'rgba(99, 145, 247, 0.18)';
                        context.fillRect(left, 0, width, mediaSize.height);
                    } else {
                        const top = candles.priceToCoordinate(drawing.high);
                        const bottom = candles.priceToCoordinate(drawing.low);
                        if (!isCoordinate(top) || !isCoordinate(bottom) || !Number.isFinite(bottom - top)) continue;
                        context.fillStyle = manual ? 'rgba(103, 219, 197, 0.16)' : 'rgba(183, 123, 250, 0.18)';
                        context.fillRect(left, top, width, bottom - top);
                        context.strokeStyle = manual ? color : '#b77bfa';
                        context.lineWidth = 1;
                        context.setLineDash([4, 3]);
                        context.strokeRect(left, top, width, bottom - top);
                    }
                }
                context.restore();
            });
        },
    };

    const foreground: IPrimitivePaneRenderer = {
        draw(target) {
            target.useMediaCoordinateSpace(({ context, mediaSize }) => {
                context.save();
                context.strokeStyle = color;
                context.fillStyle = color;
                context.lineWidth = 2;
                for (const drawing of visibleDrawings()) {
                    if (drawing.type === 'horizontal_line') {
                        const y = candles.priceToCoordinate(drawing.price);
                        if (!isCoordinate(y)) continue;
                        context.beginPath();
                        context.moveTo(0, y);
                        context.lineTo(mediaSize.width, y);
                        context.stroke();
                    }
                    if (drawing.type !== 'trend_line') continue;
                    const start = xAt(drawing.start.time);
                    const end = xAt(drawing.end.time);
                    const from = candles.priceToCoordinate(drawing.start.price);
                    const to = candles.priceToCoordinate(drawing.end.price);
                    if (!isCoordinate(start) || !isCoordinate(end) || !isCoordinate(from) || !isCoordinate(to)) continue;
                    context.beginPath();
                    context.moveTo(start, from);
                    context.lineTo(end, to);
                    context.stroke();
                    for (const [x, y] of [[start, from], [end, to]]) {
                        context.beginPath();
                        context.arc(x, y, 3, 0, Math.PI * 2);
                        context.fill();
                    }
                }
                if (preview.anchor && !preview.drawing) {
                    const x = xAt(preview.anchor.time);
                    const y = candles.priceToCoordinate(preview.anchor.price);
                    if (isCoordinate(x) && isCoordinate(y)) {
                        context.beginPath();
                        context.arc(x, y, 3, 0, Math.PI * 2);
                        context.fill();
                    }
                }
                context.restore();
            });
        },
    };

    const views = [
        { renderer: () => background },
        { renderer: () => foreground },
    ];
    return {
        attached: ({ requestUpdate }) => {
            refresh = requestUpdate;
            refresh();
        },
        detached: () => { refresh = undefined; },
        paneViews: () => views,
        setPreview: (next) => {
            preview = next;
            refresh?.();
        },
    };
}
