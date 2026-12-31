import type {
    IChartApi, IPrimitivePaneRenderer, ISeriesApi, ISeriesPrimitive, ITimeScaleApi, Logical, Time, UTCTimestamp,
} from 'lightweight-charts';
import type { ChartTime } from '@/lib/chart-bars';
import type { ChartPattern } from '@/lib/chart-patterns';
import type { VolumeProfile } from '@/lib/chart-volume-profile';

import { geometry, hitMarks, positionHandles, type Mark, type Pixel } from './chart-drawing-geometry';
import type { DrawingImage } from './chart-drawing-image';
import type {DrawingStyle} from './chart-drawing-edit';
import type { ExtendedTool } from './chart-drawing-tools';
import { isPositionDrawing, positivePosition, type PositionHandle } from './chart-position';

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
    Highlighter = 'highlighter',
    Note = 'note',
}

/** A candle and a price on the main pane. Freehand points can be offset by a fraction of a candle. */
export type DrawingPoint = { time: ChartTime; price: number; barOffset?: number };

/** Drawings created in the browser for a single chart interval. */
export type ManualChartDrawing = (
    | { type: 'trend_line'; start: DrawingPoint; end: DrawingPoint }
    | { type: 'horizontal_line'; price: number }
    | { type: DrawingTool.VerticalLine; time: ChartTime }
    | { type: DrawingTool.Ray; start: DrawingPoint; end: DrawingPoint }
    | { type: 'price_zone'; startTime: ChartTime; endTime: ChartTime; low: number; high: number }
    | { type: DrawingTool.Fibonacci; start: DrawingPoint; end: DrawingPoint }
    | { type: DrawingTool.VolumeProfile; startTime: ChartTime; endTime: ChartTime; profile: VolumeProfile; label: string; anchored?: boolean }
    | { type: DrawingTool.Measure; start: DrawingPoint; end: DrawingPoint; label: string }
    | { type: DrawingTool.Brush; points: DrawingPoint[] }
    | { type: DrawingTool.Highlighter; points: DrawingPoint[] }
    | { type: DrawingTool.Note; point: DrawingPoint; text: string }
    | { type: 'extended'; tool: ExtendedTool; points: DrawingPoint[]; text?: string; coordinates?: 'screen'; image?: DrawingImage }
    | { type: 'computed'; tool: 'anchoredVwap' | 'regression' | 'barsPattern'; paths: DrawingPoint[][]; point: DrawingPoint }) & {style?:DrawingStyle};

type Drawing = ChartPattern['drawings'][number] | ManualChartDrawing;
type Preview = { anchor?: DrawingPoint; snap?:DrawingPoint; drawing?: ManualChartDrawing; replace?: number };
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
    patternLabel?:string,
    selectedIndex=-1,
    patternColor?:string,
): ISeriesPrimitive & { setPreview: (preview: Preview) => void; drawingIndexAt: (point: Pixel, pane: PaneSize) => number; positionHandleAt:(point:Pixel)=>{index:number;handle:PositionHandle}|undefined; targetNote: (point: Pixel | undefined, pane: PaneSize, click?: boolean) => void } {
    const scale = chart.timeScale();
    const color = manual ? '#67dbc5' : patternColor??'#baa0ff';
    const xAt = (time: ChartTime) => scale.timeToCoordinate(toSeriesTime(time));
    const pixelAt = (point: DrawingPoint, spacing = 0): Pixel | undefined => {
        const x = xAt(point.time);
        const y = candles.priceToCoordinate(point.price);
        if (isCoordinate(x) && isCoordinate(y)) return { x: x + (point.barOffset ?? 0) * spacing, y };
    };
    let preview: Preview = {};
    let hoveredNote: Drawing | undefined;
    let openNote: Drawing | undefined;
    const imageElements = new Map<string,HTMLImageElement>();
    let refresh: (() => void) | undefined;
    const styleFor = (drawing:Drawing):DrawingStyle|undefined => manual&&'style' in drawing?drawing.style:undefined;
    const highlighted=(drawing:Drawing)=>manual&&selectedIndex>=0&&(drawing===drawings[selectedIndex]||drawing===preview.drawing&&preview.replace===selectedIndex);
    const applyStyle=(context:CanvasRenderingContext2D,style:DrawingStyle|undefined,selected=false)=>{
        if(style){context.strokeStyle=style.color;context.fillStyle=style.color;context.lineWidth=style.width;context.setLineDash(style.dash==='dashed'?[6,4]:style.dash==='dotted'?[2,4]:[]);}
        if(selected){context.shadowColor='#82baff';context.shadowBlur=7;context.lineWidth+=1.5;}
    };
    const visibleDrawings = () => preview.drawing
        ? [...drawings.filter((_,i) => i !== preview.replace),preview.drawing] : drawings;

    const extendedMarks = (drawing: Extract<ManualChartDrawing, { type: 'extended' | 'computed' }>, pane: PaneSize): Mark[] => {
        const spacing = chartBarSpacing(scale);
        if (drawing.type === 'computed') {
            return drawing.paths.map((path, i) => ({
                kind:'line', points: path.flatMap(point => pixelAt(point,spacing) ?? []), dashed: i > 0 && drawing.tool === 'regression',
            }));
        }
        const nodes = drawing.points.map(p => {
            const pixel = drawing.coordinates === 'screen' ? {x:(p.barOffset ?? 0)*pane.width,y:p.price*pane.height}
                : pixelAt(p,spacing);
            return pixel && {...pixel, price:p.price};
        });
        if (nodes.some(p => p === undefined)) return [];
        return geometry(drawing.tool, nodes.filter(p => p !== undefined), pane.width, pane.height,
            v => candles.priceToCoordinate(v), v => candles.priceFormatter().format(v),drawing.text,drawing.image);
    };

    function handlesFor(drawing:Drawing) {
        if (drawing.type !== 'extended' || !isPositionDrawing(drawing)) return;
        const [entry,target,stop]=drawing.points;
        if (!positivePosition(drawing.tool,entry.price,target.price,stop.price)) return;
        const spacing=chartBarSpacing(scale);
        const a=pixelAt(entry,spacing), b=pixelAt(target,spacing), c=pixelAt(stop,spacing);
        if (a && b && c) return positionHandles(a,b,c);
    }

    function paintMarks(context: CanvasRenderingContext2D, pane: PaneSize, marks: Mark[], style?:DrawingStyle, highlighted=false) {
        for (const mark of marks) {
            context.save();
            if (mark.kind === 'label') {
                if (mark.plain) {
                    context.font = /\p{Extended_Pictographic}/u.test(mark.text) ? '20px system-ui' : '12px system-ui';
                    context.fillText(mark.text, mark.point.x, mark.point.y, 240);
                } else drawLabel(context, pane, mark.text, mark.point);
            } else if (mark.kind === 'image') {
                let image = imageElements.get(mark.src);
                if (!image) {
                    image = new Image();
                    image.onload = () => refresh?.();
                    image.src = mark.src;
                    imageElements.set(mark.src,image);
                }
                if (image.complete && image.naturalWidth) context.drawImage(image,mark.point.x,mark.point.y,mark.width,mark.height);
            } else if (mark.kind === 'ellipse') {
                if (mark.rx > 0 && mark.ry > 0) {
                    context.beginPath();
                    context.ellipse(mark.center.x,mark.center.y,mark.rx,mark.ry,0,mark.from ?? 0,mark.to ?? Math.PI*2);
                    context.stroke();
                }
            } else if (mark.points.length > 1 && mark.points.every(p => Number.isFinite(p.x) && Number.isFinite(p.y))) {
                context.beginPath();
                context.lineWidth = (style?.width ?? (mark.wide ? 5 : 1.6))+(highlighted?1:0);
                if (!style && mark.dashed) context.setLineDash([5,4]);
                if (mark.tint) {
                    context.fillStyle = mark.tint === 'up' ? '#2cbaa633' : '#ef535033';
                    context.strokeStyle = mark.tint === 'up' ? '#2cbaa6' : '#ef5350';
                }
                context.moveTo(mark.points[0].x,mark.points[0].y);
                mark.points.slice(1).forEach(p => context.lineTo(p.x,p.y));
                if (mark.closed) { context.closePath(); if (mark.tint || mark.wide) context.fill(); }
                context.stroke();
            }
            context.restore();
        }
    }

    function drawingIndexAt(point: Pixel, pane: PaneSize) {
        const spacing = chartBarSpacing(scale);
        const path = (points: Pixel[], closed = false): Mark[] => [{kind:'line',points,closed}];
        const horizontal = (x: number, price: number, end = pane.width) => {
            const y = candles.priceToCoordinate(price);
            return isCoordinate(y) ? path([{x,y},{x:end,y}]) : [];
        };
        return drawings.findLastIndex(drawing => {
            const tolerance=Math.max(7,(styleFor(drawing)?.width??2)/2+4);
            if (drawing.type === 'extended' || drawing.type === 'computed') return hitMarks(point,extendedMarks(drawing,pane),tolerance);
            if (drawing.type === 'horizontal_line') return hitMarks(point,horizontal(0,drawing.price),tolerance);
            if (drawing.type === DrawingTool.VerticalLine) {
                const x = xAt(drawing.time);
                return isCoordinate(x) && Math.abs(x-point.x) <= tolerance;
            }
            if (drawing.type === DrawingTool.Note) {
                const node = pixelAt(drawing.point,spacing);
                return node && hitMarks(point,[{kind:'label',point:node,text:drawing.text}]);
            }
            if (drawing.type === DrawingTool.Brush || drawing.type === DrawingTool.Highlighter) {
                return hitMarks(point,path(drawing.points.flatMap(p => pixelAt(p,spacing) ?? [])),drawing.type === DrawingTool.Highlighter ? 10 : 7);
            }
            if (drawing.type === 'price_zone' || drawing.type === DrawingTool.VolumeProfile) {
                const left = xAt(drawing.startTime), right = xAt(drawing.endTime);
                if (!isCoordinate(left) || !isCoordinate(right)) return false;
                const low = drawing.type === 'price_zone' ? drawing.low : drawing.profile.rows[0]?.low;
                const high = drawing.type === 'price_zone' ? drawing.high : drawing.profile.rows.at(-1)?.high;
                if (low === undefined || high === undefined) return false;
                const top = candles.priceToCoordinate(high), bottom = candles.priceToCoordinate(low);
                if(!isCoordinate(top)||!isCoordinate(bottom))return false;
                // Only a rectangle edge is a drawing hit; the shaded interior remains pannable.
                if(drawing.type==='price_zone')return hitMarks(point,path([{x:left,y:top},{x:right,y:top},{x:right,y:bottom},{x:left,y:bottom}],true),tolerance);
                const inset=spacing/2,width=Math.min((right-left+spacing)*.4,pane.width*.4);
                return point.x>=left-inset-tolerance&&point.x<=left-inset+width+tolerance&&point.y>=top-tolerance&&point.y<=bottom+tolerance;
            }
            if (drawing.type === 'candle_range') return false;
            const a = pixelAt(drawing.start,spacing), b = pixelAt(drawing.end,spacing);
            if (!a || !b) return false;
            if (drawing.type === DrawingTool.Fibonacci) return FIBONACCI_LEVELS.some(f => hitMarks(point,horizontal(Math.min(a.x,b.x),
                drawing.end.price+(drawing.start.price-drawing.end.price)*f,Math.max(a.x,b.x)),tolerance));
            if (drawing.type === DrawingTool.Ray) {
                const edge = b.x >= a.x ? pane.width : 0;
                return hitMarks(point,path([a,a.x === b.x ? {x:a.x,y:b.y >= a.y ? pane.height : 0}
                    : {x:edge,y:a.y+(b.y-a.y)*(edge-a.x)/(b.x-a.x)}]),tolerance);
            }
            return hitMarks(point,path([a,b]),tolerance);
        });
    }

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
                        context.fillStyle = patternColor?patternColor+'22':'rgba(99, 145, 247, 0.18)';
                        context.fillRect(left, 0, width, mediaSize.height);
                    } else {
                        const top = candles.priceToCoordinate(drawing.high);
                        const bottom = candles.priceToCoordinate(drawing.low);
                        if (!isCoordinate(top) || !isCoordinate(bottom) || !Number.isFinite(bottom - top)) continue;
                        const style=styleFor(drawing);
                        context.save();
                        context.fillStyle = manual ? style?style.color+'29':'rgba(103, 219, 197, 0.16)' : patternColor?patternColor+'2e':'rgba(183, 123, 250, 0.18)';
                        context.fillRect(left, top, width, bottom - top);
                        context.strokeStyle = manual ? color : patternColor??'#b77bfa';
                        context.lineWidth = 1;
                        context.setLineDash([4, 3]);
                        applyStyle(context,style,highlighted(drawing));
                        context.strokeRect(left, top, width, bottom - top);
                        context.restore();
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
                    const style=styleFor(drawing),selected=highlighted(drawing);
                    context.save();
                    applyStyle(context,style,selected);
                    try{
                    if(!manual&&patternLabel&&drawing.type==='price_zone'){
                        const x=xAt(drawing.startTime),r=xAt(drawing.endTime),top=candles.priceToCoordinate(drawing.high),bottom=candles.priceToCoordinate(drawing.low);
                        if(isCoordinate(x)&&isCoordinate(r)&&isCoordinate(top)&&isCoordinate(bottom)&&r>0&&x<mediaSize.width&&bottom>0&&top<mediaSize.height&&bottom-top>=8){
                            { const label=patternLabel+' · '+candles.priceFormatter().format(drawing.low)+'–'+candles.priceFormatter().format(drawing.high);
                                drawLabel(context,mediaSize,label,{x:Math.max(0,x),y:Math.max(0,top)+27}); }
                        }
                        continue;
                    }
                    if (drawing.type === 'extended'  || drawing.type === 'computed') {
                        paintMarks(context,mediaSize,extendedMarks(drawing,mediaSize),style,selected);
                        if (manual && drawing!==preview.drawing) handlesFor(drawing)?.forEach(({x,y},i)=>{
                            context.save();
                            context.strokeStyle=i===1 ? '#2cbaa6' : i===2 ? '#ef5350' : color;
                            context.fillStyle='#24262b';
                            context.beginPath(); context.arc(x,y,4,0,Math.PI*2); context.fill(); context.stroke();
                            context.restore();
                        });
                        continue;
                    }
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
                    if (drawing.type === DrawingTool.Brush || drawing.type === DrawingTool.Highlighter) {
                        const spacing = chartBarSpacing(scale);
                        context.save();
                        if (drawing.type === DrawingTool.Highlighter) {
                            context.strokeStyle = (style?.color??'#eac655')+'80';
                            context.lineWidth = (style?.width??10)+(selected?1:0);
                        }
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
                    const from = pixelAt(drawing.start, chartBarSpacing(scale));
                    const to = pixelAt(drawing.end, chartBarSpacing(scale));
                    if (!from || !to) continue;
                    if (drawing.type === DrawingTool.Fibonacci) {
                        const left = Math.min(from.x, to.x);
                        const right = Math.max(from.x, to.x);
                        context.save();
                        context.lineWidth = (style?.width??1)+(selected?1:0);
                        context.strokeStyle = style?.color??'#d7b67a';
                        context.fillStyle = style?.color??'#ebcb8c';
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
                        if(!style)context.setLineDash([4, 4]);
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
                        context.arc(x, y, selected?5:3, 0, Math.PI * 2);
                        context.fill();
                    }
                    }finally{context.restore();}
                }
                const shownNote = hoveredNote ?? openNote;
                if (shownNote?.type === 'extended' && shownNote.tool === 'anchoredNote' && shownNote.text && shownNote.points[0]) {
                    const p = shownNote.points[0];
                    drawLabel(context,mediaSize,shownNote.text,{x:(p.barOffset ?? 0)*mediaSize.width+5,y:p.price*mediaSize.height-12});
                }
                if (preview.snap) {
                    const p=pixelAt(preview.snap,chartBarSpacing(scale));
                    if (p) {
                        context.save();
                        context.strokeStyle='#ffd166';
                        context.lineWidth=2;
                        context.beginPath(); context.arc(p.x,p.y,6,0,Math.PI*2); context.stroke();
                        context.restore();
                    }
                }
                if (preview.anchor && !preview.drawing && !preview.snap) {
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
        detached: () => { refresh = undefined; imageElements.clear(); },
        paneViews: () => views,
        drawingIndexAt,
        positionHandleAt: point => {
            for (let index=drawings.length-1;index>=0;index--) {
                const handles=handlesFor(drawings[index]);
                let nearest:PositionHandle|undefined;
                let distance=10;
                handles?.forEach(({x,y},i)=>{
                    const d=Math.hypot(x-point.x,y-point.y);
                    if (d<distance) { distance=d; nearest=i as PositionHandle; }
                });
                if (nearest!==undefined) return {index,handle:nearest};
            }
        },
        targetNote: (point,pane,click) => {
            if (!click && !hoveredNote && !point) return;
            const hit = point && drawings[drawingIndexAt(point,pane)];
            const note = hit && hit.type === 'extended' && hit.tool === 'anchoredNote' ? hit : undefined;
            if (click) {
                openNote = openNote === note ? undefined : note;
                hoveredNote = undefined;
            } else if (hoveredNote === note) return;
            else hoveredNote = note;
            refresh?.();
        },
        setPreview: (next) => {
            preview = next;
            refresh?.();
        },
    };
}
