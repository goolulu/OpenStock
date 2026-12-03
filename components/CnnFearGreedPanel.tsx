import { getTranslations } from 'next-intl/server';
import Panel from '@/components/Panel';
import CnnFearGreedHistory from '@/components/CnnFearGreedHistory';
import { CNN_FEAR_GREED_PAGE, type CnnFearGreedRating } from '@/lib/cnn-fear-greed';
import { getCnnFearGreed } from '@/lib/services/cnn-fear-greed';

const ratingKeys = {
    'extreme fear': 'extreme_fear', fear: 'fear', neutral: 'neutral', greed: 'greed', 'extreme greed': 'extreme_greed',
} as const satisfies Record<CnnFearGreedRating, string>;

export default async function CnnFearGreedPanel({ locale }: { locale: string }) {
    const [data, t] = await Promise.all([getCnnFearGreed(), getTranslations('Dashboard.fearGreed')]);
    const formatted = data && new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(data.score);
    const updated = data?.updatedAt && new Intl.DateTimeFormat(locale, {
        dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/New_York',
    }).format(new Date(data.updatedAt));
    return <Panel title={t('title')} sub={t('source')} action={
        <a className="shrink-0 text-sm text-foreground underline underline-offset-4" href={CNN_FEAR_GREED_PAGE} target="_blank" rel="noreferrer">
            {t('official')}
        </a>
    }>
        <div className="p-4">
            {!data ? <p role="status" className="text-sm text-faint">{t('unavailable')}</p> : <>
                <div className="grid min-w-0 grid-cols-1 items-center gap-4 sm:grid-cols-[9rem_minmax(0,1fr)]">
                    <div className="text-center">
                        <div className="relative mx-auto grid size-28 place-items-center" role="meter"
                            aria-label={t('title')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={data.score}>
                            <svg viewBox="0 0 112 112" className="absolute inset-0 size-full -rotate-90" aria-hidden="true">
                                <circle cx="56" cy="56" r="48" stroke="#454038" strokeWidth="7" fill="none" />
                                <circle cx="56" cy="56" r="48" stroke={data.rating === 'fear' || data.rating === 'extreme fear' ? '#f59e68' : data.rating === 'greed' || data.rating === 'extreme greed' ? '#7bd8ac' : '#e4cc79'}
                                    strokeWidth="7" strokeLinecap="round" pathLength="100" strokeDasharray={`${data.score} 100`} fill="none"
                                    visibility={data.score === 0 ? 'hidden' : undefined} />
                            </svg>
                            <bdi className="num text-3xl text-foreground">{formatted}<span className="block text-xs text-faint">/ 100</span></bdi>
                        </div>
                        {data.rating && <p className="mt-2 text-sm text-foreground">{t(`ratings.${ratingKeys[data.rating]}`)}</p>}
                    </div>
                    {data.history.length > 1
                        ? <CnnFearGreedHistory locale={locale} points={data.history} label={t('historical')} />
                        : <p className="text-sm text-faint">{t('historyUnavailable')}</p>}
                </div>
                {updated && <time className="mt-2 block text-xs text-faint" dateTime={data.updatedAt}>{t('updated', { date: updated })}</time>}
            </>}
        </div>
    </Panel>;
}
