import type { ChartBar, ChartTime } from '@/lib/chart-bars';
import type { DrawingPoint } from './chart-drawing-primitive';

export function anchoredVwapPath(bars: readonly ChartBar<ChartTime>[]) {
    let sum = 0, volume = 0;
    const points: DrawingPoint[] = [];
    for (const bar of bars) {
        const v = bar.volume ?? 0;
        if (v > 0) { volume += v; sum += (bar.high + bar.low + bar.close) / 3 * v; }
        if (volume > 0) points.push({time:bar.time,price:sum/volume});
    }
    return points;
}

export function regressionPaths(bars: readonly ChartBar<ChartTime>[]) {
    const n = bars.length;
    if (n < 2) return [];
    const x = (n-1)/2;
    const y = bars.reduce((sum,bar) => sum+bar.close,0)/n;
    const numerator = bars.reduce((sum,bar,i) => sum+(i-x)*(bar.close-y),0);
    const denominator = n*(n*n-1)/12;
    const slope = numerator/denominator;
    const fit = (i:number) => y+(i-x)*slope;
    const deviation = Math.sqrt(bars.reduce((sum,bar,i) => sum+(bar.close-fit(i))**2,0)/n);
    return [0,2*deviation,-2*deviation].map(offset => [0,n-1].map(i => ({time:bars[i].time,price:fit(i)+offset})));
}
