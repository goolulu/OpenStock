'use client';

import { useTranslations } from 'next-intl';
import Panel from '@/components/Panel';
import type { ChartPattern } from '@/lib/chart-patterns';

type Selection = {
    pattern?: ChartPattern;
    onSelect: (id: string) => void;
    candlesAvailable: boolean;
    currencyMatches: boolean;
};

type Props = {
    patterns: ChartPattern[] | null;
    selection?: Selection;
};

export default function ChartPatternPanel({ patterns, selection }: Props) {
    const t = useTranslations('ChartPatterns');
    if (patterns?.length === 0) return null;

    const pattern = selection?.pattern;
    return (
        <div data-chart-pattern-panel>
            <Panel title={t('title')} bodyClassName="space-y-3 p-4">
                {patterns === null ? (
                    <p className="text-sm text-faint">{t('loadFailed')}</p>
                ) : selection ? (
                    <>
                        <select className="form-input max-w-full" aria-label={t('choose')}
                            data-chart-pattern-selection value={pattern?.id ?? ''}
                            onChange={(event) => selection.onSelect(event.target.value)}>
                            {!pattern && <option disabled value="">{t('choose')}</option>}
                            {patterns.map(({ id, timeframe, label }) => (
                                <option key={id} value={id}>{timeframe.toUpperCase()} · {label}</option>
                            ))}
                        </select>
                        {pattern?.note && <p className="whitespace-pre-wrap break-words text-sm" dir="auto">{pattern.note}</p>}
                        {pattern && !selection.candlesAvailable && <p className="text-sm text-faint">{t('unavailable')}</p>}
                        {pattern && !selection.currencyMatches && <p className="text-sm text-faint">{t('currencyMismatch')}</p>}
                    </>
                ) : (
                    <>
                        <p className="text-sm text-faint">{t('unavailable')}</p>
                        {patterns.map(({ id, timeframe, label, note }) => (
                            <details key={id} className="border-t border-line pt-2">
                                <summary className="cursor-pointer text-sm font-semibold">
                                    <bdi>{timeframe.toUpperCase()} · {label}</bdi>
                                </summary>
                                {note && <p className="mt-2 whitespace-pre-wrap break-words text-sm" dir="auto">{note}</p>}
                            </details>
                        ))}
                    </>
                )}
            </Panel>
        </div>
    );
}
