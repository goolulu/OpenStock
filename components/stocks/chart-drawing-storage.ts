import { CHART_INTERVALS, type ChartInterval } from '@/lib/chart-bars';
import type { ManualChartDrawing } from './chart-drawing-primitive';
import { isDrawingImage } from './chart-drawing-image';
import {validDrawingStyle} from './chart-drawing-edit';
import { isExtendedTool } from './chart-drawing-tools';

type SavedDrawings = Partial<Record<ChartInterval, ManualChartDrawing[]>>;
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const finite = (value: unknown) => typeof value === 'number' && Number.isFinite(value);
const time = (value: unknown) => finite(value) || typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
const point = (value: unknown) => object(value) && time(value.time) && finite(value.price)
    && (value.barOffset === undefined || finite(value.barOffset));
const points = (value: unknown) => Array.isArray(value) && value.length <= 15000 && value.every(point);
const word = (value: unknown) => typeof value === 'string' && value.length <= 1000;
const profile = (value: unknown) => object(value) && finite(value.peakVolume) && finite(value.pointOfControl)
    && finite(value.valueAreaLow) && finite(value.valueAreaHigh) && Array.isArray(value.rows) && value.rows.length <= 500
    && value.rows.every(row => object(row) && [row.high,row.low,row.upVolume,row.downVolume].every(finite));
const drawing = (value: unknown): value is ManualChartDrawing => {
    if (!object(value)||value.style!==undefined&&!validDrawingStyle(value.style)) return false;
    switch (value.type) {
        case 'horizontal_line': return finite(value.price);
        case 'vertical_line': return time(value.time);
        case 'note': return point(value.point) && word(value.text);
        case 'extended': return typeof value.tool === 'string' && isExtendedTool(value.tool) && points(value.points)
            && (value.tool === 'image' ? isDrawingImage(value.image) && Array.isArray(value.points) && value.points.length === 2 : value.image === undefined)
            && (value.text === undefined || word(value.text)) && (value.coordinates === undefined || value.coordinates === 'screen');
        case 'computed': return ['regression','anchoredVwap','barsPattern'].some(tool=>value.tool === tool)
            && point(value.point) && Array.isArray(value.paths) && value.paths.length <= 15000 && value.paths.every(points);
        case 'brush': case 'highlighter': return points(value.points);
        case 'price_zone': return time(value.startTime) && time(value.endTime) && finite(value.low) && finite(value.high);
        case 'volume_profile': return time(value.startTime) && time(value.endTime) && word(value.label) && profile(value.profile);
        case 'measure': return point(value.start) && point(value.end) && word(value.label);
        case 'fibonacci': case 'trend_line': case 'ray': return point(value.start) && point(value.end);
        default: return false;
    }
};

export function parseSavedDrawings(raw: string | null): SavedDrawings | undefined {
    if (!raw || raw.length > 4_000_000) return;
    try {
        const parsed: unknown = JSON.parse(raw);
        if (!object(parsed) || parsed.v !== 1 || !object(parsed.drawings)) return;
        const entries: SavedDrawings = {};
        for (const interval of CHART_INTERVALS) {
            const values=parsed.drawings[interval];
            if (Array.isArray(values)) entries[interval]=values.slice(0,500).filter(drawing);
        }
        return entries;
    } catch { /* Corrupt browser data is not applied to the chart. */ }
}

export const encodeSavedDrawings = (drawings: SavedDrawings) => JSON.stringify({v:1,drawings});
