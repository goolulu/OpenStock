import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { parseCnnFearGreed } from '@/lib/cnn-fear-greed';
import en from '@/messages/en.json';

vi.mock('server-only', () => ({}));
vi.mock('next-intl/server', () => ({
    getTranslations: async () => (key: string, args?: { date: string }) => {
        const messages = en.Dashboard.fearGreed;
        if (key.startsWith('ratings.')) return messages.ratings[key.slice(8) as keyof typeof messages.ratings];
        const message = messages[key as 'title'];
        return args ? message.replace('{date}', args.date) : message;
    },
}));
vi.mock('@/components/CnnFearGreedHistory', () => ({
    default: ({ label }: { label: string }) => <div>{label}</div>,
}));

const input = {
    fear_and_greed: { score: 37.5, rating: 'fear', timestamp: '2026-12-02T21:00:00Z' },
    fear_and_greed_historical: { data: [
        { x: Date.parse('2026-12-02T22:00:00Z'), y: 37.5 },
        { x: Date.parse('2026-12-01T21:00:00Z'), y: 35 },
        { x: Date.parse('2026-12-02T13:00:00Z'), y: 12 },
        { x: Date.parse('2026-11-30'), y: 101 },
        { x: 50, y: 2 },
        { x: Date.parse('2026-11-27'), y: '28' },
        null,
    ] },
};

afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
});

describe('CNN Fear & Greed Overview panel', () => {
    it('keeps valid daily scores, latest observation per UTC date, and the original rating', () => {
        expect(parseCnnFearGreed(input)).toEqual({
            score: 37.5, rating: 'fear', updatedAt: '2026-12-02T21:00:00.000Z',
            history: [{ time: '2026-12-01', value: 35 }, { time: '2026-12-02', value: 37.5 }],
        });
    });

    it('accepts zero, validates timestamps and ratings, and rejects non-CNN values', () => {
        expect(parseCnnFearGreed({ fear_and_greed: { score: 0, timestamp: 'bogus', rating: 'unknown' } }))
            .toEqual({ score: 0, updatedAt: undefined, rating: undefined, history: [] });
        expect(parseCnnFearGreed({ fear_and_greed: { score: -1 } })).toBeNull();
        expect(parseCnnFearGreed('blocked')).toBeNull();
    });

    it('renders the score and historical panel, with one upstream request across concurrent reads', async () => {
        const mockFetch = vi.fn(async () => Response.json(input));
        vi.stubGlobal('fetch', mockFetch);
        const { default: Panel } = await import('@/components/CnnFearGreedPanel');
        const [panel] = await Promise.all([Panel({ locale: 'en' }), Panel({ locale: 'en' })]);
        expect(mockFetch).toHaveBeenCalledTimes(1);
        const html = renderToStaticMarkup(panel);
        expect(html).toContain('37.5');
        expect(html).toContain('Daily history');
        expect(html).toContain('https://www.cnn.com/markets/fear-and-greed');
    });

    it('offers the original CNN site without a fabricated chart when the source blocks access', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => new Response('blocked', { status: 418 })));
        const { default: Panel } = await import('@/components/CnnFearGreedPanel');
        const html = renderToStaticMarkup(await Panel({ locale: 'en' }));
        expect(html).toContain('CNN data is currently unavailable');
        expect(html).toContain('https://www.cnn.com/markets/fear-and-greed');
        expect(html).not.toContain('Daily history');
    });
});
