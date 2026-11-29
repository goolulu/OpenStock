import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
vi.mock('@/hooks/useLiveQuotes', () => ({ useLiveQuotes: () => ({}) }));
vi.mock('next-intl', () => ({ useTranslations: (namespace: string) => (key: string) => namespace === 'MarketData' ? 'FMP · USD reference price' : key }));
import PulseTile, { LocalizedPulseTile } from '@/components/PulseTile';

describe('FMP reference price display', () => {
    it('labels crypto USD while keeping the Binance chart/page identity', () => {
        const html = renderToStaticMarkup(<LocalizedPulseTile symbol="BINANCE:BTCUSDT" label="Bitcoin" initial={{ c: 90_000, dp: 0, d: 0 }} />);
        expect(html).toContain('USD reference price');
        expect(html).toContain(' USD');
        expect(html).toContain('/stocks/BINANCE%3ABTCUSDT');
        expect(html).not.toContain(' USDT</small>');
    });
    it('shows unavailable rather than a made-up zero quote', () => {
        const html = renderToStaticMarkup(<PulseTile symbol="AAPL" label="Apple" initial={null} />);
        expect(html).toContain('Quote unavailable');
        expect(html).not.toContain('$0.00');
    });
    it('does not invent a zero change when only the price is available', () => {
        const html = renderToStaticMarkup(<PulseTile symbol="AAPL" label="Apple" initial={{ c: 100 }} />);
        expect(html).not.toContain('0.00 vs prev close');
    });
});
