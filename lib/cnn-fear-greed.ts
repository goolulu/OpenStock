export const CNN_FEAR_GREED_PAGE = 'https://www.cnn.com/markets/fear-and-greed';

const cnnRatings = ['extreme fear', 'fear', 'neutral', 'greed', 'extreme greed'] as const;
export type CnnFearGreedRating = typeof cnnRatings[number];
export type CnnFearGreedPoint = { time: string; value: number };
export type CnnFearGreed = {
    score: number;
    rating?: CnnFearGreedRating;
    updatedAt?: string;
    history: CnnFearGreedPoint[];
};

const object = (value: unknown) => value && typeof value === 'object' ? value as Record<string, unknown> : undefined;
const validScore = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;

export function parseCnnFearGreed(input: unknown): CnnFearGreed | null {
    const body = object(input);
    const latest = object(body?.fear_and_greed);
    if (!validScore(latest?.score)) return null;
    const timestamp = typeof latest.timestamp === 'string' ? Date.parse(latest.timestamp) : NaN;
    const updatedAt = Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : undefined;
    const rating = cnnRatings.find(item => item === latest.rating);
    const historyRows = object(body?.fear_and_greed_historical)?.data;
    const byDay = new Map<string, { timestamp: number; value: number }>();
    if (Array.isArray(historyRows)) {
        for (const inputRow of historyRows) {
            const row = object(inputRow);
            if (!row || !validScore(row.y) || typeof row.x !== 'number' || row.x < 946684800000) continue;
            const time = new Date(row.x);
            if (!Number.isFinite(time.getTime())) continue;
            // Date buckets in the upstream series are UTC, independent of the viewer's timezone.
            const day = time.toISOString().slice(0, 10);
            if (row.x >= (byDay.get(day)?.timestamp ?? 0)) byDay.set(day, { timestamp: row.x, value: row.y });
        }
    }
    const history = [...byDay].sort(([a], [b]) => a.localeCompare(b))
        .slice(-760).map(([time, { value }]) => ({ time, value }));
    return { score: latest.score, rating, updatedAt, history };
}
