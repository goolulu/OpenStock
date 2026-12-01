import type { IChartApi, IPrimitivePaneRenderer, ISeriesApi, ISeriesPrimitive } from 'lightweight-charts';
import type { ChartPattern } from '@/lib/chart-patterns';

type PatternDrawings = ChartPattern['drawings'];

const isCoordinate = (value: number | null): value is number => value !== null && Number.isFinite(value);

export function createChartPatternPrimitive(
    chart: IChartApi,
    candles: ISeriesApi<'Candlestick'>,
    drawings: PatternDrawings,
): ISeriesPrimitive {
    const scale = chart.timeScale();
    const background: IPrimitivePaneRenderer = {
        draw: () => {},
        drawBackground(target) {
            target.useMediaCoordinateSpace(({ context, mediaSize }) => {
                context.save();
                const range = scale.getVisibleLogicalRange();
                const padding = range
                    ? mediaSize.width / Math.max(1, range.to - range.from + 1) / 2
                    : scale.options().barSpacing / 2;
                for (const drawing of drawings) {
                    if (drawing.type === 'trend_line') continue;
                    const start = scale.timeToCoordinate(drawing.startTime);
                    const end = scale.timeToCoordinate(drawing.endTime);
                    if (!isCoordinate(start) || !isCoordinate(end)) continue;
                    const left = start - padding;
                    const width = end - start + padding * 2;
                    if (drawing.type === 'candle_range') {
                        context.fillStyle = 'rgba(99, 145, 247, 0.18)';
                        context.fillRect(left, 0, width, mediaSize.height);
                    } else {
                        const top = candles.priceToCoordinate(drawing.high);
                        const bottom = candles.priceToCoordinate(drawing.low);
                        if (!isCoordinate(top) || !isCoordinate(bottom) || !Number.isFinite(bottom - top)) continue;
                        context.fillStyle = 'rgba(183, 123, 250, 0.18)';
                        context.fillRect(left, top, width, bottom - top);
                        context.strokeStyle = '#b77bfa';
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
            target.useMediaCoordinateSpace(({ context }) => {
                context.save();
                context.strokeStyle = '#baa0ff';
                context.fillStyle = '#baa0ff';
                context.lineWidth = 2;
                for (const drawing of drawings) {
                    if (drawing.type !== 'trend_line') continue;
                    const start = scale.timeToCoordinate(drawing.start.time);
                    const end = scale.timeToCoordinate(drawing.end.time);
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
                context.restore();
            });
        },
    };

    const views = [
        { renderer: () => background },
        { renderer: () => foreground },
    ];
    return {
        attached: ({ requestUpdate }) => requestUpdate(),
        paneViews: () => views,
    };
}
