// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { HistogramSeries, LineSeries, PriceScaleMode } from 'lightweight-charts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import StockChart from '@/components/stocks/StockChart';
import { FundamentalResearch } from '@/components/stocks/FundamentalResearch';
import en from '@/messages/en.json';
import { weeklyChartBars } from '@/lib/chart-bars';
import type { ChartHistory } from '@/lib/services/chart-history';
import type { TradeSignal } from '@/lib/services/trade-signals';
import type { ChartPattern } from '@/lib/chart-patterns';
import type { StockPortfolio } from '@/lib/ibkr-flex-core';

const chart = vi.hoisted(() => {
    type Range = { from: number; to: number };
    const view = {
        range: null as Range | null,
        listeners: new Set<(range: Range) => void>(),
        setCandles: vi.fn(),
        attachPrimitive: vi.fn(),
        setIndicator: vi.fn(),
        addedSeries: vi.fn(),
        removeSeries: vi.fn(),
        setPriceScale: vi.fn(),
        setCandleOptions: vi.fn(),
        setPortfolioMarkers: vi.fn(),
        detachPortfolioMarkers: vi.fn(),
        createPriceLine: vi.fn(() => ({})),
        removePriceLine: vi.fn(),
        doubleClick: undefined as ((event: { time?: string; paneIndex?: number }) => void) | undefined,
        crosshair: undefined as ((event: { time?: string; point?: { x: number; y: number }; paneIndex?: number }) => void) | undefined,
        move: (range: Range) => {
            view.range = range;
            for (const listener of view.listeners) listener(range);
        },
    };
    return view;
});

vi.mock('lightweight-charts', async (importOriginal) => {
    const lib = await importOriginal<typeof import('lightweight-charts')>();
    return {
        ...lib,
        createSeriesMarkers: (series: unknown, markers: unknown, options: unknown) => {
            chart.setPortfolioMarkers(series, markers, options);
            return { detach: chart.detachPortfolioMarkers };
        },
        createChart: () => {
            const scale = {
                getVisibleLogicalRange: () => chart.range,
                width: () => 600,
                timeToCoordinate: () => 210,
                coordinateToTime: () => chart.setCandles.mock.lastCall?.[0].at(-1)?.time,
                coordinateToLogical: () => (chart.setCandles.mock.lastCall?.[0].length ?? 1)-1,
                logicalToCoordinate: (index:number) => index*10,
                subscribeSizeChange: vi.fn(),
                unsubscribeSizeChange: vi.fn(),
                setVisibleLogicalRange: (range: NonNullable<typeof chart.range>) => {
                    // Chart layout can publish a wider transient range before the final range is applied.
                    chart.move({ from: range.from - 125, to: range.to });
                    chart.move(range);
                },
                subscribeVisibleLogicalRangeChange: (listener: Parameters<typeof chart.listeners.add>[0]) => chart.listeners.add(listener),
                unsubscribeVisibleLogicalRangeChange: (listener: Parameters<typeof chart.listeners.delete>[0]) => chart.listeners.delete(listener),
            };
            return {
                timeScale: () => scale,
                priceScale: (id: string, pane: number) => ({
                    applyOptions: (options: unknown) => chart.setPriceScale(id, pane, options),
                }),
                addSeries: (definition: unknown, options?: { title?: string; color?: string }, pane = 0) => {
                    chart.addedSeries(definition, options, pane);
                    return ({
                    seriesType: () => definition === lib.BarSeries ? 'Bar' : 'Line',
                    attachPrimitive: chart.attachPrimitive, detachPrimitive: vi.fn(),
                    createPriceLine: chart.createPriceLine, removePriceLine: chart.removePriceLine,
                    coordinateToPrice: (y:number) => 150-y*.2,
                    priceToCoordinate: (price:number) => (150-price)*5,
                    priceFormatter: () => ({ format:String }),
                    applyOptions: (next: unknown) => { if (definition === lib.CandlestickSeries) chart.setCandleOptions(next); },
                    setData: (data: unknown[]) => {
                        if (definition === lib.LineSeries) chart.setIndicator(options, data);
                        if (definition !== lib.CandlestickSeries) return;
                        chart.range ??= { from: data.length - 200, to: data.length - 1 };
                        chart.setCandles(data);
                    },
                    });
                },
                options: () => ({ handleScroll: {} }),
                applyOptions: vi.fn(),
                unsubscribeCrosshairMove: vi.fn(),
                removeSeries: chart.removeSeries,
                panes: () => [{ setStretchFactor: () => {}, getHeight: () => 400 }],
                subscribeDblClick: (callback: NonNullable<typeof chart.doubleClick>) => { chart.doubleClick = callback; },
                unsubscribeDblClick: () => { chart.doubleClick = undefined; },
                subscribeCrosshairMove: (callback: NonNullable<typeof chart.crosshair>) => { chart.crosshair = callback; },
                remove: () => { chart.listeners.clear(); chart.range = null; chart.crosshair = undefined; },
            };
        },
    };
});

const bar = (time: string) => ({ time, open: 100, high: 110, low: 99, close: 107 });
const bars = (from: string, count: number) => Array.from({ length: count }, (_, index) =>
    bar(new Date(Date.parse(from) + index * 86_400_000).toISOString().slice(0, 10)));
const initial: ChartHistory<string> = { source: 'FMP', currency: 'USD', bars: bars('2025-12-01', 140) };
const request = (fetch: ReturnType<typeof vi.fn>, index: number) => new URL(fetch.mock.calls[index][0], 'http://localhost').searchParams;
const settleChart = () => act(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));

function stubChartFetch(fetch: (url: string, options?: RequestInit) => unknown) {
    vi.stubGlobal('fetch', (url: string, options?: RequestInit) => url.startsWith('/api/chart-earnings?')
        ? Promise.resolve(Response.json({ events: [] }))
        : fetch(url, options));
}

function renderChart(history = initial, symbol = 'AAPL', signals: TradeSignal[] = [], patterns: ChartPattern[] = [], portfolio?: StockPortfolio,aiEnabled=false) {
    return render(<StrictMode><NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
        <FundamentalResearch analyses={[]}>
            <StockChart symbol={symbol} tvSymbol={`NASDAQ:${symbol}`} scriptUrl="" history={history} signals={signals} patterns={patterns} portfolio={portfolio} aiEnabled={aiEnabled} />
        </FundamentalResearch>
    </NextIntlClientProvider></StrictMode>);
}

beforeEach(() => {
    chart.setCandles.mockClear();
    chart.attachPrimitive.mockClear();
    chart.setIndicator.mockClear();
    chart.addedSeries.mockClear();
    chart.removeSeries.mockClear();
    chart.setPriceScale.mockClear();
    chart.setCandleOptions.mockClear();
    chart.setPortfolioMarkers.mockClear();
    chart.detachPortfolioMarkers.mockClear();
    chart.createPriceLine.mockClear();
    chart.removePriceLine.mockClear();
    localStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

it('shows the historical trade plan with semantic range labels, hides old patterns by default, and keeps independent toggles', async () => {
    stubChartFetch(() => Promise.resolve(Response.json({ events: [] })));
    const historic = { ...initial, bars: bars('2026-12-01', 20) };
    const signal: TradeSignal = { id:'hood', symbol:'HOOD', direction:'HOLD', timeframe:'1d', barTime:'2026-12-04', analyzedAt:'2026-12-04T21:00:00.000Z', createdAt:'2026-12-04T21:00:00.000Z', rationale:'日线收上 70.24 后回踩 69.50–70.00，止损为 66.60，第一目标区为 72.00–73.25，第二目标区为 75.87–76.61。', entryPrice:undefined, takeProfit:undefined, stopLoss:undefined, currency:'USD' };
    const pattern: ChartPattern = { id:'older', symbol:'HOOD', timeframe:'1d', currency:'USD', label:'Previous price levels', createdAt:signal.createdAt, drawings:[{type:'trend_line', start:{time:'2026-12-01',price:80}, end:{time:'2026-12-04',price:80}}] };
    renderChart(historic,'HOOD',[signal],[pattern]);
    const canvas=await screen.findByLabelText('Chart canvas');
    expect(canvas.getAttribute('data-trade-plan-active')).toBe('hood');
    expect(canvas.hasAttribute('data-chart-pattern-active')).toBe(false);
    expect(screen.getByText('回踩确认区')).toBeTruthy();
    expect(screen.getByText('75.87–76.61 USD')).toBeTruthy();
    expect(screen.getByText('跌破失效')).toBeTruthy();
    const nativePlan = chart.attachPrimitive.mock.calls.map(call=>call[0]).find(primitive=>primitive.paneViews?.()[0]?.zOrder?.() === 'bottom');
    expect(nativePlan?.paneViews().map((view:{zOrder:()=>string})=>view.zOrder())).toEqual(['bottom','top']);
    fireEvent.keyDown(screen.getByRole('button',{name:/Chart overlays/}),{key:'Enter'});
    fireEvent.click(await screen.findByRole('menuitemcheckbox',{name:/Show chart patterns/}));
    expect(canvas.getAttribute('data-chart-pattern-active')).toBe('older');
    fireEvent.click(screen.getByRole('button',{name:en.TradeSignals.show}));
    expect(canvas.hasAttribute('data-trade-plan-active')).toBe(false);
    expect(screen.queryByText('回踩确认区')).toBeNull();
    expect(canvas.getAttribute('data-chart-pattern-active')).toBe('older');
    fireEvent.click(screen.getByRole('button',{name:en.TradeSignals.show}));
    expect(canvas.getAttribute('data-trade-plan-active')).toBe('hood');
});

it('loads AMZN earnings on the native timeline and keeps the release date when switching to weekly', async () => {
    const history = { ...initial, bars: bars('2026-10-19', 20) };
    const fetch = vi.fn().mockImplementation(() => Promise.resolve(Response.json({
        events: [{ date:'2026-10-29', fiscalQuarter:'FY2026 Q3', epsActual:1.89 }],
    })));
    vi.stubGlobal('fetch', fetch);
    renderChart(history, 'AMZN');
    const marker = await screen.findByRole('button', { name: /Earnings report: Oct 29, 2026/ });
    expect(marker.closest('[data-earnings-timeline]')).not.toBeNull();
    expect(fetch.mock.calls.every(([url]) => url === '/api/chart-earnings?symbol=AMZN')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name:'1W' }));
    fireEvent.click(await screen.findByRole('button', { name: /Earnings report: Oct 29, 2026/ }));
    expect(screen.getByRole('tooltip').textContent).toContain('FY2026 Q3');
});

it('marks corporate actions along the timeline and shows amounts/ratios on daily and weekly charts', async () => {
    stubChartFetch(() => Promise.resolve(Response.json({ events: [] })));
    const history: ChartHistory<string> = { ...initial, bars: bars('2026-12-07', 12), corporateActions: [
        { date:'2026-12-08', kind:'dividend', amount:0.01, currency:'USD' },
        { date:'2026-12-09', kind:'split', numerator:1, denominator:10 },
    ] };
    renderChart(history, 'BMNR');
    const marker = await screen.findByRole('button', { name: /Corporate actions: Cash dividend.*Reverse split/ });
    expect(marker.closest('[data-corporate-action-timeline]')).not.toBeNull();
    fireEvent.click(marker);
    const tip = screen.getByRole('tooltip');
    expect(tip.textContent).toContain('USD 0.01');
    expect(tip.textContent).toContain('1:10');
    expect(tip.textContent).toContain('Dec 8, 2026');
    fireEvent.click(screen.getByRole('button', { name:'1W' }));
    fireEvent.click(await screen.findByRole('button', { name: /Corporate actions: Cash dividend.*Reverse split/ }));
    expect(screen.getByRole('tooltip').textContent).toContain('USD 0.01');
});

it('keeps exactly one earnings and corporate action timeline when both are present and the chart refreshes', async () => {
    const history: ChartHistory<string> = { ...initial, bars: bars('2026-12-01', 24), corporateActions: [
        { date:'2026-12-09', kind:'dividend', amount:0.4, currency:'USD' },
    ] };
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => Promise.resolve(Response.json({
        events: [{ date:'2026-12-10', epsActual:2.5 }],
    }))));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
        const view = renderChart(history, 'AMAT');
        await screen.findByRole('button', { name: /Earnings report: Dec 10, 2026/ });
        await screen.findByRole('button', { name: /Corporate actions: Cash dividend/ });
        const assertTimelines = () => {
            expect(view.container.querySelectorAll('[data-earnings-timeline]')).toHaveLength(1);
            expect(view.container.querySelectorAll('[data-corporate-action-timeline]')).toHaveLength(1);
            expect(errors.mock.calls.some(call => String(call[0]).includes('same key'))).toBe(false);
        };
        assertTimelines();
        for (const interval of ['1W', '1D', '1W', '1D']) {
            fireEvent.click(screen.getByRole('button', { name:interval }));
            await settleChart();
            assertTimelines();
        }
    } finally { errors.mockRestore(); }
});

it.each(['Long position','Short position'])('places %s from the real toolbar in one click with weak magnet on', async (label) => {
    stubChartFetch(() => Promise.resolve(Response.json([])));
    renderChart();
    const magnet=screen.getByRole('button',{name:en.StockChart.tools.snap});
    fireEvent.click(magnet);
    const menu=screen.getByRole('button',{name:'Forecasting and measurement tools'});
    fireEvent.keyDown(menu,{key:'Enter'});
    const item=await screen.findByRole('menuitem',{name:label});
    fireEvent.click(item);
    expect(screen.getByText(new RegExp(label+': click to place'))).toBeTruthy();
    const surface=screen.getByLabelText('Chart canvas');
    const send=(type:string,x:number,y:number) => {
        const e=new MouseEvent(type,{bubbles:true,clientX:x,clientY:y,button:0});
        Object.defineProperties(e,{isPrimary:{value:true},pointerId:{value:1},pointerType:{value:'mouse'}});
        fireEvent(surface,e);
    };
    send('pointerdown',210,217);
    send('pointerup',210,217);
    expect(screen.queryByText(new RegExp(label+': click to place'))).toBeNull();
    const primitive=chart.attachPrimitive.mock.lastCall?.[0];
    // At 217px the raw price is 106.6. The handle must land at the candle close, 107 (215px).
    expect(primitive.positionHandleAt({x:210,y:215})).toEqual({index:0,handle:0});
    const targetY=label==='Long position' ? 173 : 257;
    expect(primitive.positionHandleAt({x:330,y:targetY})).toEqual({index:0,handle:1});
    Object.defineProperty(surface,'setPointerCapture',{value:()=>{}});
    const adjustedY=label==='Long position' ? 200 : 237;
    const cursorY=label==='Long position' ? 202 : 237;
    send('pointerdown',330,targetY);
    send('pointermove',210,cursorY);
    send('pointerup',210,cursorY);
    const edited=chart.attachPrimitive.mock.lastCall?.[0];
    expect(edited.positionHandleAt({x:330,y:adjustedY})).toEqual({index:0,handle:1});
    expect(edited.positionHandleAt({x:330,y:targetY})).toBeUndefined();
    if (label==='Long position') {
        // Within the <10px handle radius, distinguish a snapped level at 200 from the raw 202.
        expect(edited.positionHandleAt({x:330,y:191})).toEqual({index:0,handle:1});
    }
});

it('preserves earlier corporate actions when loading older chart pages', async () => {
    const history: ChartHistory<string> = { ...initial, source:'Yahoo Finance', corporateActions: [{ date:'2026-01-02', kind:'dividend', amount:0.01, currency:'USD' }] };
    const fetch = vi.fn().mockResolvedValue(Response.json({ source:'Yahoo Finance', currency:'USD', bars:[bar('2025-11-28')],
        corporateActions:[{ date:'2025-11-28', kind:'split', numerator:2, denominator:1 }] }));
    stubChartFetch(fetch);
    renderChart(history);
    await screen.findByTitle('Zoom in');
    await settleChart();
    act(() => chart.move({ from: 4, to: 97 }));
    const marker = await screen.findByRole('button', { name: /Corporate actions:.*Stock split.*Cash dividend/ });
    fireEvent.click(marker);
    expect(screen.getByRole('tooltip').textContent).toContain('2:1');
    expect(screen.getByRole('tooltip').textContent).toContain('USD 0.01');
});

describe('scrolling into older stock chart data', () => {
    it('loads one page during a drag, preserves the current view, and shares the history with the weekly chart', async () => {
        localStorage.setItem('openstock:chart-candle-style', 'solid');
        let deliver: (response: Response) => void = () => {};
        const first = new Promise<Response>((resolve) => { deliver = resolve; });
        const fetch = vi.fn().mockReturnValueOnce(first)
            .mockResolvedValueOnce(Response.json({ source: 'FMP', bars: [] }));
        stubChartFetch(fetch);

        renderChart();
        await screen.findByTitle('Zoom in');
        await settleChart();
        expect(chart.range).toEqual({ from: 49, to: 142 });
        expect(fetch).not.toHaveBeenCalled();

        act(() => {
            chart.move({ from: 12, to: 105 });
            chart.move({ from: 4, to: 97 });
        });
        expect(fetch).toHaveBeenCalledTimes(1);
        expect(request(fetch, 0).get('before')).toBe('2025-12-01');
        expect(request(fetch, 0).get('source')).toBe('FMP');
        expect(screen.getByText('Loading earlier candles…')).toBeTruthy();

        const older = bars('2025-10-27', 35).map((item) => ({ ...item, volume: 10 }));
        await act(async () => {
            chart.move({ from: 3, to: 96 });
            deliver(Response.json({ source: 'FMP', bars: [...older, initial.bars[0]] }));
            await first;
        });
        const loaded = [...older, ...initial.bars];
        expect(chart.setCandles.mock.lastCall?.[0]).toEqual(loaded);
        expect(chart.range).toEqual({ from: 38, to: 131 });
        expect(fetch).toHaveBeenCalledTimes(1);

        fireEvent.click(screen.getByRole('button', { name: '1W' }));
        expect(chart.setCandles.mock.lastCall?.[0]).toEqual(weeklyChartBars(loaded));
        await settleChart();
        act(() => chart.move({ from: -4, to: 26 }));
        await screen.findByText('No earlier candles available.');
        expect(request(fetch, 1).get('interval')).toBe('1d');
        expect(request(fetch, 1).get('before')).toBe('2025-10-27');
        act(() => chart.move({ from: -10, to: 20 }));
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('automatically requests additional pages if a large drag still exposes missing history', async () => {
        localStorage.setItem('openstock:chart-candle-style', 'solid');
        const older1 = bars('2025-11-11', 20);
        const older2 = bars('2025-10-02', 40);
        const fetch = vi.fn()
            .mockResolvedValueOnce(Response.json({ source:'FMP', bars:older1 }))
            .mockResolvedValueOnce(Response.json({ source:'FMP', bars:older2 }));
        stubChartFetch(fetch);
        renderChart();
        await screen.findByTitle('Zoom in');
        await settleChart();
        act(() => chart.move({ from:-50, to:100 }));
        await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
        await waitFor(() => expect(chart.setCandles.mock.lastCall?.[0]).toEqual([...older2, ...older1, ...initial.bars]));
        await settleChart();
        expect(chart.range).toEqual({ from:10, to:160 });
        expect(request(fetch, 1).get('before')).toBe(older1[0].time);
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('fits available candles and prevents dragging into pre-listing blank space after history is exhausted', async () => {
        const fetch = vi.fn().mockResolvedValue(Response.json({ source:'FMP', bars:[] }));
        stubChartFetch(fetch);
        renderChart();
        await screen.findByTitle('Zoom in');
        await settleChart();
        act(() => chart.move({ from:-200, to:120 }));
        await screen.findByText('No earlier candles available.');
        await settleChart();
        expect(chart.range).toEqual({ from:-1, to:142 });
        act(() => chart.move({ from:-40, to:50 }));
        await settleChart();
        expect(chart.range).toEqual({ from:-1, to:89 });
        expect(fetch).toHaveBeenCalledTimes(1);
        act(() => chart.move({ from:10, to:100 }));
        await settleChart();
        expect(chart.range).toEqual({ from:10, to:100 });
    });

    it('retries a failed annual page using the same oldest candle and retains the loaded bars', async () => {
        localStorage.setItem('openstock:chart-candle-style', 'solid');
        const annual = [bar('2025-01-01'), bar('2026-01-01')];
        const fetch = vi.fn()
            .mockResolvedValueOnce(Response.json({ source: 'Yahoo Finance', bars: annual }))
            .mockResolvedValueOnce(new Response(null, { status: 502 }))
            .mockResolvedValueOnce(Response.json({ source: 'Yahoo Finance', bars: [bar('2022-01-01'), bar('2023-01-01'), bar('2024-01-01')] }));
        stubChartFetch(fetch);

        renderChart();
        await screen.findByTitle('Zoom in');
        fireEvent.keyDown(screen.getByRole('button', { name: 'Interval: 1D' }), { key: 'Enter' });
        fireEvent.click(await screen.findByRole('menuitem', { name: '1Y' }));
        await waitFor(() => expect(chart.setCandles.mock.lastCall?.[0]).toEqual(annual));
        await settleChart();
        expect(fetch).toHaveBeenCalledTimes(1);

        act(() => chart.move({ from: -3, to: 2 }));
        await screen.findByText('Couldn’t load earlier candles.');
        expect(chart.setCandles.mock.lastCall?.[0]).toEqual(annual);
        fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
        await waitFor(() => expect(chart.setCandles.mock.lastCall?.[0]).toEqual([bar('2022-01-01'), bar('2023-01-01'), bar('2024-01-01'), ...annual]));
        expect(request(fetch, 1).toString()).toBe(request(fetch, 2).toString());
        expect(request(fetch, 2).get('before')).toBe('2025-01-01');
        expect(chart.range).toEqual({ from: 0, to: 5 });
    });
});

describe('configuring stock chart indicators', () => {
    const openIndicatorMenu = () => fireEvent.keyDown(screen.getByRole('button', { name: 'Saved indicators' }), { key: 'Enter' });

    async function openSettings(name = /indicator settings:.*ema/i) {
        openIndicatorMenu();
        fireEvent.click(await screen.findByRole('menuitem', { name }));
        return screen.findByRole('dialog', { name });
    }

    it('applies multiple EMA lines, replaces the defaults, and restores settings after reloading', async () => {
        localStorage.setItem('openstock:chart-indicators', JSON.stringify(['STD;EMA']));
        const first = renderChart();
        await screen.findByTitle('Zoom in');
        expect(chart.setIndicator).toHaveBeenCalledWith(expect.objectContaining({ title: 'EMA 20' }), expect.any(Array));
        await openSettings();
        const periods = screen.getByLabelText('EMA periods (comma separated)');
        expect((periods as HTMLInputElement).value).toBe('20');
        fireEvent.change(periods, { target: { value: '9, 20, 50' } });
        chart.setIndicator.mockClear();
        fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
        await waitFor(() => expect(chart.setIndicator.mock.calls.map(([options]) => options.title)).toEqual(['EMA 9', 'EMA 20', 'EMA 50']));
        expect(chart.setIndicator.mock.calls.map(([, points]) => points.length)).toEqual([132, 121, 91]);
        expect(new Set(chart.setIndicator.mock.calls.map(([options]) => options.color)).size).toBe(3);
        expect(chart.removeSeries).toHaveBeenCalledTimes(1);
        first.unmount();
        chart.setIndicator.mockClear();

        renderChart();
        await screen.findByTitle('Zoom in');
        expect(new Set(chart.setIndicator.mock.calls.map(([options]) => options.title))).toEqual(new Set(['EMA 9', 'EMA 20', 'EMA 50']));
    });

    it('applies and restores multiple MAVOL periods from the indicator settings', async () => {
        localStorage.setItem('openstock:chart-indicators', JSON.stringify(['TECH_MAVOL']));
        const history: ChartHistory<string> = { ...initial, bars: initial.bars.map(candle => ({ ...candle, volume: 180_514_785 })) };
        const first = renderChart(history);
        await screen.findByTitle('Zoom in');
        const name = /indicator settings:.*volume moving average/i;
        await openSettings(name);
        const periods = screen.getByLabelText('MAVOL periods (comma separated)');
        expect((periods as HTMLInputElement).value).toBe('20');
        fireEvent.change(periods, { target: { value: '5, 10, 20' } });
        chart.setIndicator.mockClear();
        fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
        await waitFor(() => expect(chart.setIndicator.mock.calls.map(([options]) => options.title)).toEqual(['MAVOL 5', 'MAVOL 10', 'MAVOL 20']));
        expect(new Set(chart.setIndicator.mock.calls.map(([options]) => options.color)).size).toBe(3);
        first.unmount();
        chart.setIndicator.mockClear();
        renderChart(history);
        await screen.findByTitle('Zoom in');
        expect(new Set(chart.setIndicator.mock.calls.map(([options]) => options.title))).toEqual(new Set(['MAVOL 5', 'MAVOL 10', 'MAVOL 20']));
    });

    it('does not save invalid periods and can reset the draft to defaults', async () => {
        renderChart();
        await screen.findByTitle('Zoom in');
        await openSettings();
        fireEvent.change(screen.getByLabelText('EMA periods (comma separated)'), { target: { value: '9,-1' } });
        fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
        expect(screen.getByRole('alert').textContent).toContain('EMA periods');
        expect(localStorage.getItem('openstock:chart-indicator-parameters')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Reset defaults' }));
        expect((screen.getByLabelText('EMA periods (comma separated)') as HTMLInputElement).value).toBe('20');
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        await openSettings(/indicator settings: macd/i);
        fireEvent.change(screen.getByLabelText('Fast period'), { target: { value: '30' } });
        fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
        expect(screen.getByRole('alert').textContent).toContain('MACD fast period');
    });

    it('searches by indicator abbreviation and configures only the selected indicator without toggling it on', async () => {
        localStorage.setItem('openstock:chart-indicator-parameters', JSON.stringify({ rsiPeriod: 25, emaPeriods: [9, 50] }));
        renderChart();
        await screen.findByTitle('Zoom in');
        openIndicatorMenu();
        const search = await screen.findByRole('searchbox', { name: 'Search indicators' });
        await waitFor(() => expect(document.activeElement).toBe(search));
        fireEvent.change(search, { target: { value: 'nothing here' } });
        expect(screen.getByRole('status').textContent).toBe('No matching indicators');
        fireEvent.change(search, { target: { value: 'eMa' } });
        expect(screen.queryByRole('menuitemcheckbox', { name: 'RSI' })).toBeNull();
        const ema = screen.getByRole('menuitemcheckbox', { name: /exponential ma/i });
        fireEvent.keyDown(search, { key: 'ArrowDown' });
        expect(document.activeElement).toBe(ema);
        fireEvent.click(screen.getByRole('menuitem', { name: /indicator settings:.*ema/i }));
        await screen.findByRole('dialog', { name: /indicator settings:.*ema/i });
        expect(screen.queryByLabelText('RSI period')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Reset defaults' }));
        fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
        expect(JSON.parse(localStorage.getItem('openstock:chart-indicator-parameters') ?? '{}'))
            .toMatchObject({ rsiPeriod: 25, emaPeriods: [20] });
        expect(localStorage.getItem('openstock:chart-indicators')).toBeNull();
        openIndicatorMenu();
        expect((await screen.findByRole('searchbox') as HTMLInputElement).value).toBe('');
        expect(screen.getByRole('menuitemcheckbox', { name: 'RSI' })).toBeTruthy();
    });

    it('uses two opt-in, daily market breadth charts without mixing them into the stock studies', async () => {
        const preferenceKey = 'openstock:chart-indicators';
        const first = renderChart();
        await screen.findByTitle('Zoom in');
        expect(screen.queryByRole('heading', { name: /nasdaq 100 breadth/i })).toBeNull();
        openIndicatorMenu();
        const search = await screen.findByRole('searchbox', { name: 'Search indicators' });
        fireEvent.change(search, { target: { value: 'ma200' } });
        const nasdaq = screen.getByRole('menuitemcheckbox', { name: /nasdaq 100 breadth/i });
        const sp500 = screen.getByRole('menuitemcheckbox', { name: /s&p 500 breadth/i });
        expect(screen.queryByRole('menuitem', { name: /indicator settings/i })).toBeNull();
        fireEvent.click(nasdaq);
        fireEvent.click(sp500);
        expect(JSON.parse(localStorage.getItem(preferenceKey) ?? '[]')).toEqual(['BREADTH_NDX', 'BREADTH_SPX']);
        fireEvent.keyDown(search, { key: 'Escape' });
        await screen.findByRole('heading', { name: /s&p 500 breadth/i });
        expect(chart.setIndicator).not.toHaveBeenCalled();
        const readWidgets = (root: HTMLElement) => [...root.querySelectorAll('.tradingview-widget-container script')]
            .map((script) => JSON.parse(script.textContent ?? '{}'));
        expect(readWidgets(first.container)).toEqual([
            expect.objectContaining({ symbol: 'INDEX:NDTH', interval: '1D', hide_volume: true, disabled_features: ['use_localstorage_for_settings'] }),
            expect.objectContaining({ symbol: 'INDEX:S5TH', interval: '1D', hide_volume: true, disabled_features: ['use_localstorage_for_settings'] }),
        ]);
        first.unmount();

        const second = renderChart();
        await screen.findByRole('heading', { name: /nasdaq 100 breadth/i });
        expect(readWidgets(second.container)).toHaveLength(2);
        openIndicatorMenu();
        fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: /nasdaq 100 breadth/i }));
        expect(JSON.parse(localStorage.getItem(preferenceKey) ?? '[]')).toEqual(['BREADTH_SPX']);
        expect(readWidgets(second.container)).toEqual([expect.objectContaining({ symbol: 'INDEX:S5TH' })]);
    });
});


describe('IBKR chart settings', () => {
    const portfolio: StockPortfolio = {
        reportDate: '2026-04-19', currency: 'USD', accountCurrency: 'USD',
        positions: [], quantity: 10, costPrice: 100, unrealizedBase: 70, valueBase: 1070,
        realizedBase: 0, costLineAllowed: true,
        trades: [{ conid:'100', symbol:'AAPL', underlying:'AAPL', appSymbol:'AAPL', asset:'STK',
            currency:'USD', exchange:'NASDAQ', fx:1, multiplier:1, description:'Apple',
            key:'example', date:'2025-12-02', time:'10:00:00', side:'BUY', quantity:10, price:100,
            commission:-1, commissionCurrency:'USD', realizedBase:0, netCashBase:-1001,
            tradeID:'example', execID:'example', origTradeID:'', source:'activity' }],
    };

    async function openSettings() {
        fireEvent.keyDown(screen.getByRole('button', { name:'Chart settings' }), { key:'Enter' });
        return screen.findByRole('menu');
    }

    it('uses independent checkbox settings rather than header buttons and toggles the real chart layers', async () => {
        stubChartFetch(() => Promise.resolve(Response.json({ events: [] })));
        renderChart(initial, 'AAPL', [], [], portfolio);
        await screen.findByLabelText('Chart canvas');
        expect(screen.queryByText('IBKR layers')).toBeNull();
        expect(chart.setPortfolioMarkers).not.toHaveBeenCalled();
        expect(chart.createPriceLine).not.toHaveBeenCalled();
        await openSettings();
        const trades = screen.getByRole('menuitemcheckbox', { name:'Trades' });
        const cost = screen.getByRole('menuitemcheckbox', { name:'Cost line' });
        expect(trades.getAttribute('aria-checked')).toBe('false');
        expect(cost.getAttribute('aria-checked')).toBe('false');
        fireEvent.click(trades);
        expect(trades.getAttribute('aria-checked')).toBe('true');
        expect(chart.setPortfolioMarkers).toHaveBeenLastCalledWith(expect.anything(),
            [expect.objectContaining({ time:'2025-12-02', text:'IBKR B 10 @100' })], { autoScale:false });
        fireEvent.click(cost);
        expect(cost.getAttribute('aria-checked')).toBe('true');
        expect(chart.createPriceLine).toHaveBeenCalledWith(expect.objectContaining({ price:100, title:'IBKR cost' }));
        fireEvent.click(trades);
        fireEvent.click(cost);
        expect(chart.detachPortfolioMarkers).toHaveBeenCalled();
        expect(chart.removePriceLine).toHaveBeenCalled();
        expect(trades.getAttribute('aria-checked')).toBe('false');
        expect(cost.getAttribute('aria-checked')).toBe('false');
    });

    it('retains cost-line safety restrictions and hides the IBKR section without portfolio data', async () => {
        stubChartFetch(() => Promise.resolve(Response.json({ events: [] })));
        const first = renderChart(initial, 'AAPL', [], [], { ...portfolio, currency:'HKD' });
        await screen.findByLabelText('Chart canvas');
        await openSettings();
        expect(screen.getByRole('menuitemcheckbox', { name:'Cost line' }).getAttribute('aria-disabled')).toBe('true');
        first.unmount();
        renderChart();
        await screen.findByLabelText('Chart canvas');
        await openSettings();
        expect(screen.queryByText('IBKR layers')).toBeNull();
    });
});

describe('setting the native chart price scale', () => {
    async function openChartSettings() {
        fireEvent.keyDown(screen.getByRole('button', { name: 'Chart settings' }), { key: 'Enter' });
        return screen.findByRole('menu');
    }

    it('updates only the price pane, preserves chart data and zoom, and remembers the selection', async () => {
        const first = renderChart();
        await screen.findByTitle('Zoom in');
        await settleChart();
        expect(chart.setPriceScale).toHaveBeenLastCalledWith('right', 0, { mode: PriceScaleMode.Normal });
        const range = chart.range;
        const renders = chart.setCandles.mock.calls.length;
        await openChartSettings();
        fireEvent.click(screen.getByRole('menuitemradio', { name: 'Logarithmic' }));
        expect(chart.setPriceScale).toHaveBeenLastCalledWith('right', 0, { mode: PriceScaleMode.Logarithmic });
        expect(chart.range).toEqual(range);
        expect(chart.setCandles.mock.calls.length).toBe(renders);
        expect(localStorage.getItem('openstock:chart-price-scale')).toBe('logarithmic');
        first.unmount();

        renderChart();
        await screen.findByTitle('Zoom in');
        expect(chart.setPriceScale).toHaveBeenLastCalledWith('right', 0, { mode: PriceScaleMode.Logarithmic });
        await openChartSettings();
        expect(screen.getByRole('menuitemradio', { name: 'Logarithmic' }).getAttribute('aria-checked')).toBe('true');
        fireEvent.click(screen.getByRole('menuitemradio', { name: 'Linear' }));
        expect(chart.setPriceScale).toHaveBeenLastCalledWith('right', 0, { mode: PriceScaleMode.Normal });
    });

    it('falls back to linear for nonpositive prices without erasing the preference', async () => {
        localStorage.setItem('openstock:chart-price-scale', 'logarithmic');
        renderChart({ ...initial, bars: initial.bars.map((candle, index) => index ? candle : { ...candle, low: -1 }) });
        await screen.findByTitle('Zoom in');
        expect(chart.setPriceScale).toHaveBeenLastCalledWith('right', 0, { mode: PriceScaleMode.Normal });
        await openChartSettings();
        expect(screen.getByRole('menuitemradio', { name: 'Logarithmic' }).getAttribute('aria-disabled')).toBe('true');
        expect(screen.getByText('Logarithmic scaling requires positive prices.')).toBeTruthy();
        expect(localStorage.getItem('openstock:chart-price-scale')).toBe('logarithmic');
    });
});


describe('candle change readout', () => {
    it('shows the selected bar’s move from the previous close, not its own open', async () => {
        const history: ChartHistory<string> = { ...initial, bars: initial.bars.slice(0, 12).map((candle, index) => ({
            ...candle, open: 90, close: [100,108,99,99][index] ?? (index === 11 ? 102 : 100),
        })) };
        const view = renderChart(history);
        await screen.findByTitle('Zoom in');
        const surface = view.container.querySelector('[data-stock-candles]')!;
        Object.defineProperties(surface, { clientWidth: { value: 800 }, clientHeight: { value: 500 } });
        const change = screen.getByTitle('Change vs. previous close');
        const move = (i: number) => act(() => chart.crosshair?.({ time: history.bars[i].time, point: { x: 80, y: 100 }, paneIndex: 0 }));
        expect(change.textContent).toContain('+2.00%');
        move(1);
        expect(change.textContent).toContain('+8.00%');
        move(2);
        expect(change.textContent).toContain('-8.33%');
        move(3);
        expect(change.textContent).toContain('0.00%');
        move(0);
        expect(change.textContent).toContain('—');
        act(() => chart.crosshair?.({}));
        expect(change.textContent).toContain('+2.00%');
    });
});

describe('candle volume readout', () => {
    it('shows the latest volume, follows the crosshair, and distinguishes zero from missing data', async () => {
        const history: ChartHistory<string> = { ...initial, bars: initial.bars.slice(0, 12).map((candle, index) => ({
            ...candle, volume: index === 0 ? 0 : index === 1 ? undefined : index === 11 ? 156_530_000 : 1_250_000,
        })) };
        const view = renderChart(history);
        await screen.findByTitle('Zoom in');
        const surface = view.container.querySelector('[data-stock-candles]')!;
        Object.defineProperties(surface, { clientWidth: { value: 800 }, clientHeight: { value: 500 } });
        const move = (i: number) => act(() => chart.crosshair?.({ time: history.bars[i].time, point: { x: 80, y: 100 }, paneIndex: 0 }));
        expect(screen.getByTitle('Vol: 156,530,000').textContent).toContain('156.53M');
        move(2);
        expect(screen.getByTitle('Vol: 1,250,000').textContent).toContain('1.25M');
        move(0);
        expect(screen.getByTitle('Vol: 0').textContent).toContain('0');
        move(1);
        expect(screen.getByTitle('Vol').textContent).toContain('—');
        act(() => chart.crosshair?.({}));
        expect(screen.getByTitle('Vol: 156,530,000').textContent).toContain('156.53M');
    });
});

describe('volume pane visibility', () => {
    it('can hide volume and MAVOL together from the indicator menu while keeping the header and saving the preference', async () => {
        localStorage.setItem('openstock:chart-indicators', JSON.stringify(['TECH_MAVOL']));
        localStorage.setItem('openstock:chart-indicator-parameters', JSON.stringify({ volumeMaPeriods: [2, 3] }));
        const history: ChartHistory<string> = { ...initial, bars: initial.bars.slice(0, 12).map(candle => ({ ...candle, volume: 100_000_000 })) };
        const first = renderChart(history);
        await screen.findByTitle('Zoom in');
        const hasVolume = () => chart.addedSeries.mock.calls.some(([definition, , pane]) => definition === HistogramSeries && pane === 1);
        const hasMavol = () => chart.addedSeries.mock.calls.some(([definition, options]) => definition === LineSeries && /^MAVOL /.test(options.title));
        expect(hasVolume()).toBe(true);
        expect(hasMavol()).toBe(true);
        fireEvent.keyDown(screen.getByRole('button', { name: 'Saved indicators' }), { key: 'Enter' });
        const volume = await screen.findByRole('menuitemcheckbox', { name: 'Volume' });
        expect(volume.getAttribute('aria-checked')).toBe('true');
        chart.addedSeries.mockClear();
        fireEvent.click(volume);
        await waitFor(() => expect(chart.addedSeries.mock.calls.length).toBeGreaterThan(0));
        expect(volume.getAttribute('aria-checked')).toBe('false');
        expect(hasVolume()).toBe(false);
        expect(hasMavol()).toBe(false);
        expect(screen.getByTitle('Vol: 100,000,000').textContent).toContain('100M');
        expect(localStorage.getItem('openstock:chart-volume-visible')).toBe('false');
        first.unmount();
        chart.addedSeries.mockClear();
        renderChart(history);
        await screen.findByTitle('Zoom in');
        expect(hasVolume()).toBe(false);
        expect(hasMavol()).toBe(false);
        fireEvent.keyDown(screen.getByRole('button', { name: 'Saved indicators' }), { key: 'Enter' });
        fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Volume' }));
        await waitFor(() => expect(hasVolume() && hasMavol()).toBe(true));
        expect(localStorage.getItem('openstock:chart-volume-visible')).toBe('true');
    });
});

describe('MAVOL volume display', () => {
    it('overlays multiple MAVOL lines on the volume histogram and uses K/M/B/T in the scale and tooltip', async () => {
        localStorage.setItem('openstock:chart-indicators', JSON.stringify(['TECH_MAVOL']));
        localStorage.setItem('openstock:chart-indicator-parameters', JSON.stringify({ volumeMaPeriods: [2, 3] }));
        const history: ChartHistory<string> = { ...initial, bars: initial.bars.slice(0, 12).map(candle => ({
            ...candle, volume: 180_514_785,
        })) };
        const view = renderChart(history);
        await screen.findByTitle('Zoom in');
        const volumeSeries = chart.addedSeries.mock.calls.find(([definition, , pane]) => definition === HistogramSeries && pane === 1);
        expect(volumeSeries).toBeDefined();
        const volumeMa = chart.addedSeries.mock.calls.filter(([definition, options]) => definition === LineSeries && /^MAVOL /.test(options.title));
        expect(new Set(volumeMa.map(([, options]) => options.title))).toEqual(new Set(['MAVOL 2', 'MAVOL 3']));
        for (const [, options, pane] of volumeMa) {
            expect(pane).toBe(1);
            expect(options.priceFormat).toEqual(volumeSeries![1].priceFormat);
            const format = options.priceFormat.formatter as (value: number) => string;
            expect([1_250, 180_514_785, 1_250_000_000, 1_250_000_000_000].map(format)).toEqual(['1.25K', '180.51M', '1.25B', '1.25T']);
        }
        const surface = view.container.querySelector('[data-stock-candles]')!;
        Object.defineProperties(surface, { clientWidth: { value: 800 }, clientHeight: { value: 500 } });
        act(() => chart.crosshair?.({ time: history.bars[4].time, point: { x: 80, y: 100 }, paneIndex: 1 }));
        const tooltip = screen.getByRole('tooltip');
        expect(tooltip.textContent).toContain('180.51M');
        expect(tooltip.textContent).not.toContain('180,514,785');
    });
});

describe('historical indicator readouts', () => {
    it('follows the crosshair, displays exactly two decimals, and does not substitute a newer value', async () => {
        localStorage.setItem('openstock:chart-indicators', JSON.stringify(['STD;EMA']));
        localStorage.setItem('openstock:chart-indicator-parameters', JSON.stringify({ emaPeriods: [2] }));
        const history: ChartHistory<string> = { ...initial, bars: initial.bars.slice(0, 12).map((candle, index) => ({
            ...candle, close: index === 2 ? 104 : 100,
        })) };
        const view = renderChart(history);
        await screen.findByTitle('Zoom in');
        const surface = view.container.querySelector('[data-stock-candles]')!;
        Object.defineProperties(surface, { clientWidth: { value: 800 }, clientHeight: { value: 500 } });
        const move = (index: number, x: number) => act(() => chart.crosshair?.({ time: history.bars[index].time, point: { x, y: 100 }, paneIndex: 0 }));
        move(2, 55);
        const tooltip = screen.getByRole('tooltip');
        expect(tooltip.textContent).toContain(history.bars[2].time);
        expect(tooltip.textContent).toContain('EMA 2');
        expect(tooltip.textContent).toContain('102.67');
        expect(tooltip.style.left).toBe('67px');
        move(1, 85);
        expect(tooltip.textContent).toContain('100.00');
        expect(tooltip.style.left).toBe('97px');
        move(0, 95);
        expect(tooltip.textContent).toContain('—');
        expect(tooltip.textContent).not.toContain('100.00');
        act(() => chart.crosshair?.({}));
        expect(screen.queryByRole('tooltip')).toBeNull();
    });
});

describe('native candle styles', () => {
    it('defaults to hollow candles with the previous close determining color and can restore solid candles', async () => {
        const history: ChartHistory<string> = { ...initial, bars: [
            { ...bar('2025-12-01'), open: 100, close: 105 },
            { ...bar('2025-12-02'), open: 101, close: 103 },
            { ...bar('2025-12-03'), open: 109, close: 104 },
            { ...bar('2025-12-04'), open: 107, close: 106 },
            { ...bar('2025-12-05'), open: 108, close: 102 },
        ] };
        renderChart(history);
        await screen.findByTitle('Zoom in');
        expect(chart.setCandleOptions).toHaveBeenLastCalledWith({ borderVisible: true });
        expect(chart.setCandles.mock.lastCall?.[0]).toMatchObject([
            { color: 'transparent', borderColor: '#26a69a', wickColor: '#26a69a' },
            { color: 'transparent', borderColor: '#ef5350', wickColor: '#ef5350' },
            { color: '#26a69a', borderColor: '#26a69a', wickColor: '#26a69a' },
            { color: '#26a69a', borderColor: '#26a69a', wickColor: '#26a69a' },
            { color: '#ef5350', borderColor: '#ef5350', wickColor: '#ef5350' },
        ]);
        fireEvent.keyDown(screen.getByRole('button', { name: 'Chart settings' }), { key: 'Enter' });
        fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Solid candles' }));
        expect(chart.setCandleOptions).toHaveBeenLastCalledWith({ borderVisible: false });
        expect(chart.setCandles.mock.lastCall?.[0]).toEqual(history.bars);
        expect(localStorage.getItem('openstock:chart-candle-style')).toBe('solid');
    });
});

describe('intraday entry', () => {
    it('opens today from the toolbar and the selected history date from a daily candle', async () => {
        const fetch = vi.fn().mockImplementation(() => Promise.resolve(new Response(null, { status: 404 })));
        stubChartFetch(fetch);
        renderChart();
        fireEvent.click(screen.getByRole('button', { name: 'Intraday' }));
        expect(await screen.findByRole('dialog', { name: 'AAPL · Intraday' })).toBeTruthy();
        await waitFor(() => expect(fetch).toHaveBeenCalled());
        expect(request(fetch, 0).get('date')).toBeNull();
        expect(await screen.findByText(/No intraday data for this trading date/)).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Close' }));
        await screen.findByTitle('Zoom in');
        act(() => chart.doubleClick?.({ time: '2025-12-02', paneIndex: 0 }));
        expect(await screen.findByRole('dialog', { name: 'AAPL · Intraday' })).toBeTruthy();
        await waitFor(() => expect(fetch.mock.calls.some(([uri]) => String(uri).includes('date=2025-12-02'))).toBe(true));
    });
});

describe('Supercharts-style chart toolbar', () => {
    it('opens the existing symbol search and supports interval favorites without introducing replay', async () => {
        const openSearch = vi.fn();
        window.addEventListener('open-search', openSearch);
        try {
            renderChart();
            const toolbar = await screen.findByRole('toolbar', { name: 'Chart actions' });
            fireEvent.click(within(toolbar).getByRole('button', { name: 'Search symbol: AAPL' }));
            expect(openSearch).toHaveBeenCalledOnce();
            expect(within(toolbar).queryByRole('button', { name: /backtest|replay/i })).toBeNull();
            fireEvent.keyDown(within(toolbar).getByRole('button', { name: 'Interval: 1D' }), { key: 'Enter' });
            fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Toggle favorite interval: 1Y' }));
            expect(localStorage.getItem('openstock:favorite-chart-intervals')).toBe('["1d","1w","1y"]');
            fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
            expect(await within(toolbar).findByRole('button', { name: '1Y' })).toBeTruthy();
        } finally {
            window.removeEventListener('open-search', openSearch);
        }
    });

    it('allows changing the chart type and accessing a grouped drawing tool', async () => {
        renderChart();
        await screen.findByTitle('Zoom in');
        fireEvent.keyDown(screen.getByRole('button', { name: 'Chart type' }), { key: 'Enter' });
        fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Line' }));
        await waitFor(() => expect(chart.setIndicator).toHaveBeenCalledWith(expect.objectContaining({ lineWidth: 2 }), expect.any(Array)));
        fireEvent.keyDown(screen.getByRole('button', { name: 'Trend tools' }), { key: 'Enter' });
        fireEvent.click(await screen.findByRole('menuitem', { name: 'Horizontal line' }));
        expect(screen.getByRole('button', { name: 'Horizontal line' }).getAttribute('aria-pressed')).toBe('true');
    });

    it('keeps the chart pointer interactive when a drawing menu closes', async () => {
        renderChart();
        await screen.findByTitle('Zoom in');
        const trigger = screen.getByRole('button', { name: 'Trend tools' });
        fireEvent.keyDown(trigger, { key: 'Enter' });
        const item = await screen.findByRole('menuitem', { name: 'Horizontal line' });
        expect(document.body.style.pointerEvents).not.toBe('none');
        expect(item.closest('[data-radix-popper-content-wrapper]')).not.toBeNull();
        fireEvent.click(item);
        expect(screen.queryByRole('menu')).toBeNull();
        expect(document.querySelector('[data-radix-popper-content-wrapper]')).toBeNull();
        expect(screen.getByRole('button', { name: 'Horizontal line' }).getAttribute('aria-pressed')).toBe('true');
    });

    it('pins a drawing shortcut without activating it or closing the menu, then restores it after reload', async () => {
        const original = renderChart();
        const menuTrigger = await screen.findByRole('button',{name:'Geometric shapes'});
        fireEvent.keyDown(menuTrigger,{key:'Enter'});
        fireEvent.click(await screen.findByRole('menuitemcheckbox',{name:'Favorite Arrow mark left'}));
        expect(screen.getByRole('menu')).toBeTruthy();
        expect(screen.getByRole('menuitemcheckbox',{name:'Favorite Arrow mark left'}).getAttribute('aria-checked')).toBe('true');
        fireEvent.keyDown(screen.getByRole('menu'),{key:'Escape'});
        const bar = await screen.findByRole('group',{name:'Favorite drawing tools'});
        const arrow = within(bar).getByRole('button',{name:'Arrow mark left'});
        expect(arrow.getAttribute('aria-pressed')).toBe('false');
        fireEvent.click(arrow);
        expect(arrow.getAttribute('aria-pressed')).toBe('true');
        original.unmount();

        renderChart();
        await screen.findByRole('group',{name:'Favorite drawing tools'});
        const toggle = screen.getByRole('button',{name:'Show favorite drawing tools'});
        fireEvent.click(toggle);
        expect(screen.queryByRole('group',{name:'Favorite drawing tools'})).toBeNull();
        fireEvent.click(toggle);
        fireEvent.keyDown(screen.getByRole('button',{name:'Geometric shapes'}),{key:'Enter'});
        fireEvent.click(await screen.findByRole('menuitemcheckbox',{name:'Favorite Arrow mark left'}));
        expect(screen.queryByRole('group',{name:'Favorite drawing tools'})).toBeNull();
    });

    it('saves and restores a chart layout for this browser', async () => {
        renderChart();
        await screen.findByTitle('Zoom in');
        fireEvent.click(screen.getByRole('button', { name: '1W' }));
        fireEvent.keyDown(screen.getByRole('button', { name: 'Layouts' }), { key: 'Enter' });
        fireEvent.click(await screen.findByRole('menuitem', { name: 'Save to layout 2' }));
        expect(JSON.parse(localStorage.getItem('openstock:chart-layouts') ?? '{}')['2'].interval).toBe('1w');
        fireEvent.click(screen.getByRole('button', { name: '1D' }));
        fireEvent.keyDown(screen.getByRole('button', { name: 'Layouts' }), { key: 'Enter' });
        fireEvent.click(await screen.findByRole('menuitem', { name: 'Load layout 2' }));
        expect(screen.getByRole('button', { name: '1W' }).getAttribute('aria-pressed')).toBe('true');
    });

    it('shows a benchmark rebased to the same starting bar', async () => {
        const fetch = vi.fn().mockResolvedValue(Response.json({ source: 'FMP', bars: initial.bars.slice(0, 4) }));
        stubChartFetch(fetch);
        renderChart();
        await screen.findByTitle('Zoom in');
        fireEvent.click(screen.getByRole('button', { name: 'Compare symbol' }));
        fireEvent.change(screen.getByRole('textbox', { name: 'Comparison symbol' }), { target: { value: 'spy' } });
        fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Compare symbol' }));
        expect(await screen.findByText(/Comparison: AAPL \/ SPY/)).toBeTruthy();
        expect(request(fetch, fetch.mock.calls.length - 1).get('symbol')).toBe('SPY');
    });
});

it('runs chart AI from the chart toolbar and saves each preview only after explicit confirmation',async()=>{
    const historic={...initial,bars:bars('2026-12-01',20)};
    const selected={id:'chart-job',symbol:'V',timeframe:'1d',status:'succeeded',createdAt:'2026-12-23T00:00:00Z',snapshot:{first:'2026-12-01',last:'2026-12-20',count:20,source:'FMP',currency:'USD',capturedAt:'2026-12-23T00:00:00Z'},result:{summary:'Conditional breakout',pattern:{label:'AI Range',note:'Observe',drawings:[{type:'candle_range',startTime:'2026-12-01',endTime:'2026-12-20'}]},signal:{direction:'HOLD',rationale:'Await confirmation',entryPrice:null,stopLoss:null,takeProfit:null}}};
    const pattern={...selected.result.pattern,id:'ai-pattern',symbol:'V',timeframe:'1d',currency:'USD',createdAt:selected.createdAt};
    const signal={id:'ai-signal',symbol:'V',timeframe:'1d',direction:'HOLD',barTime:'2026-12-20',rationale:'Await confirmation',analyzedAt:selected.createdAt,createdAt:selected.createdAt,currency:'USD'};
    let current:typeof selected|null=null;
    const actions:string[]=[];
    stubChartFetch((url,options)=>{
        if(url.startsWith('/api/chart-ai?'))return Promise.resolve(Response.json({enabled:true,job:current}));
        if(url==='/api/chart-ai'){
            const {action}=JSON.parse(options?.body as string);actions.push(action);
            if(action==='generate'){current=selected;return Promise.resolve(Response.json(selected,{status:202}));}
            return Promise.resolve(Response.json(action==='save-pattern'?{pattern}:{signal}));
        }
        return Promise.resolve(Response.json({events:[]}));
    });
    renderChart(historic,'V');
    await screen.findByLabelText('Chart canvas');
    fireEvent.click(screen.getByTitle('AI K-line analysis'));
    const panel=screen.getByRole('region',{name:'AI chart analysis'});
    const generate=within(panel).getByRole('button',{name:'Generate D/W'});
    await waitFor(()=>expect(generate).not.toHaveProperty('disabled',true));
    fireEvent.click(generate);
    await within(panel).findByText('Conditional breakout');
    expect(actions).toEqual(['generate']);
    fireEvent.click(within(panel).getByRole('button',{name:'Confirm & save pattern'}));
    await waitFor(()=>expect(actions).toEqual(['generate','save-pattern']));
    await within(panel).findByRole('button',{name:'Saved ✓'});
    fireEvent.click(within(panel).getByRole('button',{name:'Confirm & save signal'}));
    await waitFor(()=>expect(actions).toEqual(['generate','save-pattern','save-signal']));
    await waitFor(()=>expect(within(panel).getAllByRole('button',{name:'Saved ✓'})).toHaveLength(2));
});

it('loads multiple AI versions on chart entry, selects a historical version and independently toggles overlays',async()=>{
    const historic={...initial,bars:bars('2026-11-01',60)};
    const make=(id:string,day:string,last:string,label:string)=>({id,symbol:'MP',timeframe:'1d',status:'succeeded',createdAt:day+'T00:00:00Z',finishedAt:day+'T00:05:00Z',snapshot:{first:'2026-11-01',last,count:20,source:'fixture',currency:'USD',capturedAt:day+'T00:00:00Z'},result:{summary:label,pattern:null,signal:{direction:'HOLD',rationale:'wait',entryPrice:null,stopLoss:null,takeProfit:null},keyLevels:[{kind:'support',label,low:99,high:100,reason:'Observed'}]}});
    const older=make('older-ai','2026-11-10','2026-11-09','Old Support'),latest=make('latest-ai','2026-12-20','2026-12-19','New Support');
    stubChartFetch(url=>Promise.resolve(Response.json(url.startsWith('/api/chart-ai?')?{enabled:true,job:latest,versions:[latest,older],nextCursor:null}:{events:[]})));
    renderChart(historic,'MP',[],[],undefined,true);
    const canvas=await screen.findByLabelText('Chart canvas');await waitFor(()=>expect(canvas.getAttribute('data-ai-version-count')).toBe('1'));
    fireEvent.click(screen.getByTitle('AI K-line analysis'));
    const panel=screen.getByRole('region',{name:'AI chart analysis'});
    await within(panel).findByText('New Support',{selector:'p'});
    fireEvent.change(within(panel).getByRole('combobox',{name:'分析版本'}),{target:{value:'history'}});
    await waitFor(()=>expect(canvas.getAttribute('data-ai-version-count')).toBe('2'));
    fireEvent.change(within(panel).getByRole('combobox',{name:'分析版本'}),{target:{value:'specified'}});
    fireEvent.change(within(panel).getByRole('combobox',{name:'指定分析版本'}),{target:{value:'older-ai'}});
    await within(panel).findByText('Old Support',{selector:'p'});expect(canvas.getAttribute('data-ai-version-count')).toBe('1');
    fireEvent.keyDown(screen.getByRole('button',{name:/Chart overlays/}),{key:'Enter'});
    fireEvent.click(await screen.findByRole('menuitemcheckbox',{name:'AI 关键价位'}));
    expect(canvas.getAttribute('data-ai-levels-active')).toBe('false');
});

it('selects one native line, edits its price and stroke, deletes separately, undoes and persists without stealing blank pan',async()=>{
    stubChartFetch(()=>Promise.resolve(Response.json({events:[]})));
    const key='openstock:chart-drawings:NASDAQ:AAPL';
    const lineA={type:'horizontal_line',price:105},lineB={type:'horizontal_line',price:120};
    localStorage.setItem(key,JSON.stringify({v:1,drawings:{'1d':[lineA,lineB]}}));
    const read=()=>JSON.parse(localStorage.getItem(key)!).drawings['1d'];
    const view=renderChart();
    const surface=await screen.findByLabelText('Chart canvas');
    await waitFor(()=>expect(chart.attachPrimitive.mock.lastCall?.[0].drawingIndexAt({x:210,y:225},{width:600,height:400})).toBe(0));
    const send=(type:string,x:number,y:number)=>{
        const e=new MouseEvent(type,{bubbles:true,clientX:x,clientY:y,button:0});
        Object.defineProperties(e,{isPrimary:{value:true},pointerId:{value:1},pointerType:{value:'mouse'}});
        fireEvent(surface,e);
    };
    send('pointerdown',210,225);send('pointerup',210,225);
    await screen.findByRole('button',{name:'Delete selected drawing'});
    // Blank chart drag is sent to the normal chart pan handler; it must not move a drawing.
    send('pointerdown',400,100);send('pointermove',490,120);send('pointerup',490,120);
    expect(read()).toEqual([lineA,lineB]);expect(screen.getByRole('button',{name:'Delete selected drawing'})).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:'Drawing parameters'}));
    fireEvent.change(screen.getByRole('spinbutton',{name:'Level price'}),{target:{value:'106'}});
    fireEvent.change(screen.getByLabelText('Drawing color'),{target:{value:'#ff0000'}});
    fireEvent.change(screen.getByLabelText('Drawing width'),{target:{value:'4'}});
    fireEvent.change(screen.getByLabelText('Drawing style'),{target:{value:'dashed'}});
    fireEvent.click(screen.getByRole('button',{name:'Save parameters'}));
    await waitFor(()=>expect(read()).toEqual([{...lineA,price:106,style:{color:'#ff0000',width:4,dash:'dashed'}},lineB]));
    fireEvent.click(screen.getByRole('button',{name:'Delete selected drawing'}));
    await waitFor(()=>expect(read()).toEqual([lineB]));
    expect(screen.queryByRole('button',{name:'Delete selected drawing'})).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:en.StockChart.toolbar.undoDrawing}));
    await waitFor(()=>expect(read()).toHaveLength(2));
    fireEvent.click(screen.getByRole('button',{name:en.StockChart.toolbar.redoDrawing}));
    await waitFor(()=>expect(read()).toEqual([lineB]));
    view.unmount();renderChart();
    await waitFor(()=>expect(chart.attachPrimitive.mock.lastCall?.[0].drawingIndexAt({x:210,y:150},{width:600,height:400})).toBe(0));
    const newSurface=screen.getByLabelText('Chart canvas');
    const click=(type:string,x:number,y:number)=>{const e=new MouseEvent(type,{bubbles:true,clientX:x,clientY:y,button:0});Object.defineProperties(e,{isPrimary:{value:true},pointerId:{value:1},pointerType:{value:'mouse'}});fireEvent(newSurface,e);};
    click('pointerdown',210,150);click('pointerup',210,150);await screen.findByRole('button',{name:'Delete selected drawing'});
    click('pointerdown',410,100);click('pointerup',410,100);
    expect(screen.queryByRole('button',{name:'Delete selected drawing'})).toBeNull();expect(read()).toEqual([lineB]);
});
