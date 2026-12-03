import type {
    IChartApi, IPrimitivePaneRenderer, ISeriesApi, ISeriesPrimitive, ITimeScaleApi, Logical, Time, UTCTimestamp,
} from 'lightweight-charts';
import type { ChartTime } from '@/lib/chart-bars';
import type { ChartPattern } from '@/lib/chart-patterns';
import type { VolumeProfile } from '@/lib/chart-volume-profile';

export enum DrawingTool {
    Cursor = 'cursor',
    TrendLine = 'trend_line',
    HorizontalLine = 'horizontal_line',
    VerticalLine = 'vertical_line',
    Ray = 'ray',
    PriceZone = 'price_zone',
    Fibonacci = 'fibonacci',
    VolumeProfile = 'volume_profile',
    Measure = 'measure',
    Brush = 'brush',
    Note = 'note',
}

/** A candle and a price on the main pane. Freehand points can be offset by a fraction of a candle. */
export type DrawingPoint = { time: ChartTime; price: number; barOffset?: number };

/** Drawings created in the browser for a single chart interval. */
export type ManualChartDrawing =
    | { type: 'trend_line'; start: DrawingPoint; end: DrawingPoint }
    | { type: 'horizontal_line'; price: number }
    | { type: DrawingTool.VerticalLine; time: ChartTime }
    | { type: DrawingTool.Ray; start: DrawingPoint; end: DrawingPoint }
    | { type: 'price_zone'; startTime: ChartTime; endTime: ChartTime; low: number; high: number }
    | { type: DrawingTool.Fibonacci; start: DrawingPoint; end: DrawingPoint }
    | { type: DrawingTool.VolumeProfile; startTime: ChartTime; endTime: ChartTime; profile: VolumeProfile; label: string }
    | { type: DrawingTool.Measure; start: DrawingPoint; end: DrawingPoint; label: string }
    | { type: DrawingTool.Brush; points: DrawingPoint[] }
    | { type: DrawingTool.Note; point: DrawingPoint; text: string };

type Drawing = ChartPattern['drawings'][number] | ManualChartDrawing;
type Preview = { anchor?: DrawingPoint; drawing?: ManualChartDrawing };
type Pixel = { x: number; y: number };
type PaneSize = { width: number; height: number };

const FIBONACCI_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];

export const toSeriesTime = (time: ChartTime): Time => typeof time === 'number' ? time as UTCTimestamp : time;

export function fromSeriesTime(time?: Time): ChartTime | undefined {
    if (typeof time !== 'object') return time;
    return [String(time.year).padStart(4, '0'), String(time.month).padStart(2, '0'), String(time.day).padStart(2, '0')].join('-');
}

const isCoordinate = (value: number | null): value is number => value !== null && Number.isFinite(value);

export function chartBarSpacing(scale: ITimeScaleApi<Time>): number {
    const left = scale.logicalToCoordinate(0 as Logical);
    const right = scale.logicalToCoordinate(1 as Logical);
    return isCoordinate(left) && isCoordinate(right) && right > left ? right - left : scale.options().barSpacing;
}

function strokeLine(context: CanvasRenderingContext2D, from: Pixel, to: Pixel) {
    context.beginPath();
    context.moveTo(from.x, from.y);
    context.lineTo(to.x, to.y);
    context.stroke();
}

function drawLabel(context: CanvasRenderingContext2D, pane: PaneSize, text: string, point: Pixel) {
    context.save();
    context.font = '12px system-ui';
    const width = Math.min(pane.width - 8, context.measureText(text).width + 14);
    if (width > 14) {
        const left = Math.max(4, Math.min(point.x + 6, pane.width - width - 4));
        const top = Math.max(4, Math.min(point.y - 25, pane.height - 26));
        context.fillStyle = '#302c25';
        context.fillRect(left, top, width, 22);
        context.fillStyle = '#f2ece0';
        context.textBaseline = 'middle';
        context.textAlign = 'left';
        context.fillText(text, left + 7, top + 11, width - 14);
    }
    context.restore();
}

export function createChartDrawingPrimitive(
    chart: IChartApi,
    candles: Pick<ISeriesApi<'Candlestick'>, 'priceToCoordinate' | 'priceFormatter'>,
    drawings: readonly Drawing[],
    manual = false,
): ISeriesPrimitive & { setPreview: (preview: Preview) => void } {
    const scale = chart.timeScale();
    const color = manual ? '#67dbc5' : '#baa0ff';
    const xAt = (time: ChartTime) => scale.timeToCoordinate(toSeriesTime(time));
    const pixelAt = (point: DrawingPoint, spacing = 0): Pixel | undefined => {
        const x = xAt(point.time);
        const y = candles.priceToCoordinate(point.price);
        if (isCoordinate(x) && isCoordinate(y)) return { x: x + (point.barOffset ?? 0) * spacing, y };
    };
    let preview: Preview = {};
    let refresh: (() => void) | undefined;
    const visibleDrawings = () => preview.drawing ? [...drawings, preview.drawing] : drawings;

    const drawVolumeProfile = (
        context: CanvasRenderingContext2D, pane: PaneSize, drawing: Extract<ManualChartDrawing, { type: DrawingTool.VolumeProfile }>,
    ) => {
        const start = xAt(drawing.startTime);
        const end = xAt(drawing.endTime);
        if (!isCoordinate(start) || !isCoordinate(end) || end < 0 || start > pane.width) return;
        const inset = chartBarSpacing(scale) / 2;
        const left = start - inset;
        const width = end - start + inset * 2;
        const { rows, peakVolume, pointOfControl, valueAreaLow, valueAreaHigh } = drawing.profile;
        const histogramWidth = Math.min(width * 0.4, pane.width * 0.4);
        for (const { high, low, upVolume, downVolume } of rows) {
            const top = candles.priceToCoordinate(high);
            const bottom = candles.priceToCoordinate(low);
            if (!isCoordinate(top) || !isCoordinate(bottom)) continue;
            const up = upVolume / peakVolume * histogramWidth;
            const down = downVolume / peakVolume * histogramWidth;
            const height = Math.max(1, bottom - top - 1);
            context.fillStyle = '#40a99eac';
            context.fillRect(left, top, up, height);
            context.fillStyle = '#cd8b68a3';
            context.fillRect(left + up, top, down, height);
        }
        context.save();
        context.lineWidth = 1;
        context.setLineDash([4, 4]);
        for (const level of [valueAreaLow, valueAreaHigh, pointOfControl]) {
            const y = candles.priceToCoordinate(level);
            if (!isCoordinate(y)) continue;
            context.strokeStyle = level === pointOfControl ? '#edbd72' : '#508d83';
            strokeLine(context, { x: left, y }, { x: left + width, y });
        }
        context.restore();
    };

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
                    if (drawing.type === DrawingTool.VolumeProfile) drawVolumeProfile(context, mediaSize, drawing);
                    if (drawing.type !== 'candle_range' && drawing.type !== 'price_zone') continue;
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
                        if (isCoordinate(y)) strokeLine(context, { x: 0, y }, { x: mediaSize.width, y });
                        continue;
                    }
                    if (drawing.type === DrawingTool.VerticalLine) {
                        const x = xAt(drawing.time);
                        if (isCoordinate(x)) strokeLine(context, { x, y: 0 }, { x, y: mediaSize.height });
                        continue;
                    }
                    if (drawing.type === DrawingTool.Note) {
                        const point = pixelAt(drawing.point);
                        if (point && point.x >= 0 && point.x <= mediaSize.width && point.y >= 0 && point.y <= mediaSize.height) {
                            context.beginPath();
                            context.arc(point.x, point.y, 3, 0, Math.PI * 2);
                            context.fill();
                            drawLabel(context, mediaSize, drawing.text, point);
                        }
                        continue;
                    }
                    if (drawing.type === DrawingTool.Brush) {
                        const spacing = chartBarSpacing(scale);
                        context.save();
                        context.lineCap = 'round';
                        context.lineJoin = 'round';
                        context.beginPath();
                        let connected = false;
                        for (const point of drawing.points) {
                            const pixel = pixelAt(point, spacing);
                            if (pixel) {
                                if (connected) context.lineTo(pixel.x, pixel.y);
                                else context.moveTo(pixel.x, pixel.y);
                            }
                            connected = !!pixel;
                        }
                        context.stroke();
                        context.restore();
                        continue;
                    }
                    if (drawing.type === DrawingTool.VolumeProfile) {
                        const x = xAt(drawing.startTime);
                        const highest = drawing.profile.rows.at(-1)?.high;
                        const y = highest === undefined ? null : candles.priceToCoordinate(highest);
                        if (isCoordinate(x) && isCoordinate(y) && x >= 0 && x <= mediaSize.width && y <= mediaSize.height) {
                            drawLabel(context, mediaSize, drawing.label, { x, y });
                        }
                        continue;
                    }
                    if (drawing.type !== 'trend_line' && drawing.type !== DrawingTool.Ray && drawing.type !== DrawingTool.Fibonacci && drawing.type !== DrawingTool.Measure) continue;
                    const from = pixelAt(drawing.start);
                    const to = pixelAt(drawing.end);
                    if (!from || !to) continue;
                    if (drawing.type === DrawingTool.Fibonacci) {
                        const left = Math.min(from.x, to.x);
                        const right = Math.max(from.x, to.x);
                        context.save();
                        context.lineWidth = 1;
                        context.strokeStyle = '#d7b67a';
                        context.fillStyle = '#ebcb8c';
                        context.font = '11px system-ui';
                        for (const level of FIBONACCI_LEVELS) {
                            const price = drawing.end.price + (drawing.start.price - drawing.end.price) * level;
                            const y = candles.priceToCoordinate(price);
                            if (!isCoordinate(y)) continue;
                            strokeLine(context, { x: left, y }, { x: right, y });
                            context.fillText(`${level} · ${candles.priceFormatter().format(price)}`, Math.max(4, left + 4), y - 3);
                        }
                        context.restore();
                        continue;
                    }
                    if (drawing.type === DrawingTool.Measure) {
                        context.save();
                        context.setLineDash([4, 4]);
                        strokeLine(context, from, to);
                        context.restore();
                        drawLabel(context, mediaSize, drawing.label, { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y) });
                        continue;
                    }
                    if (drawing.type === DrawingTool.Ray) {
                        const dx = to.x - from.x;
                        const edge = dx >= 0 ? mediaSize.width : 0;
                        const y = dx === 0 ? (to.y >= from.y ? mediaSize.height : 0)
                            : from.y + (to.y - from.y) * (edge - from.x) / dx;
                        strokeLine(context, from, { x: dx === 0 ? from.x : edge, y });
                    } else strokeLine(context, from, to);
                    for (const { x, y } of [from, to]) {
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
