import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { fmpNewsTimestamp, fromFmpSymbol, normalizeFmpDividendYield, normalizeFmpNews, normalizeFmpProfile, normalizeFmpQuote, toFmpSymbol, tradingViewExchangeForFmp } from '@/lib/fmp';
import { formatNumber } from '@/lib/utils';

describe('FMP Stable adapters', () => {
    it('preserves optional values and converts absolute market cap exactly once', () => {
        const profile = normalizeFmpProfile({ symbol: 'AAPL', marketCap: 3_000_000_000_000 });
        expect(profile?.marketCapitalization).toBe(3_000_000);
        expect(formatNumber(profile!.marketCapitalization!)).toBe('3.00T');
        expect(normalizeFmpProfile({ symbol: 'AAPL', marketCap: 0 })?.marketCapitalization).toBe(0);
        expect(normalizeFmpProfile({ symbol: 'AAPL', marketCap: NaN })?.marketCapitalization).toBeUndefined();
        expect(normalizeFmpProfile({ symbol: 'AAPL', marketCap: -1 })?.marketCapitalization).toBeUndefined();
        expect(normalizeFmpProfile({})).toBeNull();
    });
    it('requires a positive finite price without manufacturing a timestamp or change', () => {
        for (const price of [undefined, 0, -1, NaN, Infinity]) expect(normalizeFmpQuote({ price })).toBeNull();
        expect(normalizeFmpQuote({ price: 120, change: 0, dayHigh: Infinity })).toMatchObject({ c: 120, d: 0, t: undefined, h: undefined });
        expect(normalizeFmpQuote({ price: 120, change: 1.8, changePercentage: 1.5, dayHigh: 125, dayLow: 115, open: 118, previousClose: 118.2, timestamp: 123 }))
            .toMatchObject({ c: 120, d: 1.8, dp: 1.5, h: 125, l: 115, o: 118, pc: 118.2, t: 123 });
    });
    it('uses TTM yield, including valid zero', () => {
        expect(normalizeFmpDividendYield({ dividendYieldTTM: 0.025 })?.toFixed(2)).toBe('2.50');
        expect(normalizeFmpDividendYield({ dividendYieldTTM: 0 })).toBe(0);
        for (const dividendYieldTTM of [undefined, NaN, Infinity, -1]) expect(normalizeFmpDividendYield({ dividendYieldTTM })).toBeNull();
    });
    it('maps only supported crypto pairs and known share classes', () => {
        expect(toFmpSymbol('brk.b')).toBe('BRK-B');
        expect(fromFmpSymbol('BRK-B', 'NYSE')).toBe('BRK.B');
        expect(toFmpSymbol('BINANCE:BTCUSDT')).toBe('BTCUSD');
        expect(fromFmpSymbol('BTCUSD', 'CRYPTO')).toBe('BINANCE:BTCUSDT');
        expect(fromFmpSymbol('TUSD', 'NASDAQ')).toBe('TUSD');
        expect(fromFmpSymbol('BTCUSD')).toBe('BTCUSD');
        expect(toFmpSymbol('BINANCE:ETHBTC')).toBeNull();
        expect(toFmpSymbol('XETR:SAP')).toBeNull();
        expect(tradingViewExchangeForFmp('NYSE ARCA')).toBe('AMEX');
        expect(tradingViewExchangeForFmp('unconfirmed')).toBeNull();
    });
    it('interprets zoneless US news in New York independently of server timezone', () => {
        expect(fmpNewsTimestamp('2026-01-15 10:00:00')).toBe(Date.parse('2026-01-15T15:00:00Z') / 1000);
        expect(fmpNewsTimestamp('2026-07-15 10:00:00')).toBe(Date.parse('2026-07-15T14:00:00Z') / 1000);
        expect(fmpNewsTimestamp('2026-07-15T10:00:00+02:00')).toBe(Date.parse('2026-07-15T08:00:00Z') / 1000);
        expect(fmpNewsTimestamp('2026-03-08 02:30:00')).toBeNull();
        expect(fmpNewsTimestamp('2026-11-01 01:30:00')).toBe(Date.parse('2026-11-01T05:30:00Z') / 1000);
        expect(fmpNewsTimestamp('2026-02-30 10:00:00')).toBeNull();
    });
    it('produces the same news instant in separate server timezones', () => {
        const moduleUrl = new URL('../lib/fmp.ts', import.meta.url).href;
        const source = `import { fmpNewsTimestamp } from ${JSON.stringify(moduleUrl)}; console.log(fmpNewsTimestamp('2026-07-15 10:00:00'));`;
        const outputs = ['UTC', 'Asia/Shanghai', 'America/Los_Angeles'].map((TZ) => {
            const result = spawnSync(process.execPath, ['--experimental-strip-types', '--input-type=module', '--eval', source], { env: { ...process.env, TZ }, encoding: 'utf8' });
            expect(result.status, result.stderr).toBe(0);
            return result.stdout.trim();
        });
        expect(new Set(outputs).size).toBe(1);
        expect(outputs[0]).toBe(String(Date.parse('2026-07-15T14:00:00Z') / 1000));
    });
    it('requires genuine news fields and keeps stable identity and ticker association', () => {
        const row = { title: ' News ', url: 'https://news.example/story', publishedDate: '2026-07-15 10:00:00', symbol: 'BRK-B' };
        const article = normalizeFmpNews(row);
        expect(article).toMatchObject({ headline: 'News', summary: 'News', image: '', related: 'BRK-B' });
        expect(normalizeFmpNews({ ...row, text: 'Changed text' })?.id).toBe(article?.id);
        for (const url of ['https://', 'javascript:alert(1)', 'https://user:pass@news.example/story']) expect(normalizeFmpNews({ ...row, url })).toBeNull();
        expect(normalizeFmpNews({ ...row, title: '' })).toBeNull();
        expect(normalizeFmpNews({ ...row, publishedDate: 'bad' })).toBeNull();
        expect(normalizeFmpNews(null)).toBeNull();
    });
});
