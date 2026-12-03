import 'server-only';

import { parseCnnFearGreed, type CnnFearGreed } from '@/lib/cnn-fear-greed';

const endpoint = 'https://production.dataviz.cnn.io/index/fearandgreed/graphdata';
let cached: { expires: number; result: Promise<CnnFearGreed | null> } | undefined;

export function getCnnFearGreed(): Promise<CnnFearGreed | null> {
    if (cached && cached.expires > Date.now()) return cached.result;
    const result = (async () => {
        try {
            const response = await fetch(endpoint, {
                headers: { Accept: 'application/json' },
                redirect: 'error',
                signal: AbortSignal.timeout(4000),
                next: { revalidate: 900 },
            });
            return response.ok ? parseCnnFearGreed(await response.json()) : null;
        } catch {
            return null;
        }
    })();
    const entry = { expires: Date.now() + 900_000, result };
    cached = entry;
    void result.then(value => {
        if (!value) entry.expires = Date.now() + 120_000;
    });
    return result;
}
