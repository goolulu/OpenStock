import type { ChartBar, ChartTime } from '@/lib/chart-bars';

/** One price band. Volume is expressed in the same units as the source candles. */
export type VolumeProfileRow = {
    low: number;
    high: number;
    upVolume: number;
    downVolume: number;
};

/** The estimated distribution for a fixed range of candles, including its 70% value area. */
export type VolumeProfile = {
    rows: VolumeProfileRow[];
    peakVolume: number;
    pointOfControl: number;
    valueAreaLow: number;
    valueAreaHigh: number;
};

const PROFILE_ROWS = 24;
const VALUE_AREA_SHARE = 0.7;

export function calculateVolumeProfile(bars: readonly ChartBar<ChartTime>[]): VolumeProfile | undefined {
    const reported = bars.filter((bar): bar is ChartBar<ChartTime> & { volume: number } =>
        typeof bar.volume === 'number' && Number.isFinite(bar.volume) && bar.volume > 0,
    );
    if (!reported.length) return;

    const low = Math.min(...reported.map((bar) => bar.low));
    const high = Math.max(...reported.map((bar) => bar.high));
    const rowSize = (high - low) / PROFILE_ROWS;
    const count = rowSize > 0 ? PROFILE_ROWS : 1;
    const rows = Array.from({ length: count }, (_, index): VolumeProfileRow => ({
        low: low + index * rowSize,
        high: index === count - 1 ? high : low + (index + 1) * rowSize,
        upVolume: 0,
        downVolume: 0,
    }));
    const rowIndex = (price: number) => count === 1 ? 0
        : Math.min(count - 1, Math.max(0, Math.floor((price - low) / rowSize)));

    // OHLCV does not include volume at each price. Allocate each candle's volume in
    // proportion to its overlap with a row so the profile accounts for the reported total.
    for (const bar of reported) {
        const key = bar.close >= bar.open ? 'upVolume' : 'downVolume';
        const first = rowIndex(bar.low);
        const last = rowIndex(bar.high);
        const span = bar.high - bar.low;
        if (first === last) {
            rows[first][key] += bar.volume;
            continue;
        }
        for (let index = first; index <= last; index++) {
            const row = rows[index];
            const overlap = Math.max(0, Math.min(row.high, bar.high) - Math.max(row.low, bar.low));
            row[key] += bar.volume * (overlap / span);
        }
    }

    const totals = rows.map(({ upVolume, downVolume }) => upVolume + downVolume);
    const peakVolume = Math.max(...totals);
    if (!Number.isFinite(peakVolume) || peakVolume <= 0) return;
    const peak = totals.indexOf(peakVolume);
    const target = totals.reduce((sum, volume) => sum + volume, 0) * VALUE_AREA_SHARE;
    let first = peak;
    let last = peak;
    let included = peakVolume;
    // Expand the contiguous area around the busiest row until it covers the target share.
    while (included < target && (first > 0 || last < count - 1)) {
        const below = totals[first - 1] ?? -1;
        const above = totals[last + 1] ?? -1;
        included += above >= below ? totals[++last] : totals[--first];
    }

    return {
        rows,
        peakVolume,
        pointOfControl: rows[peak].low + (rows[peak].high - rows[peak].low) / 2,
        valueAreaLow: rows[first].low,
        valueAreaHigh: rows[last].high,
    };
}
