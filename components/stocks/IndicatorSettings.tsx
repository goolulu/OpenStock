'use client';

import { useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import {
    DEFAULT_INDICATOR_PARAMETERS, parameterLimits, parseMovingAveragePeriods, type IndicatorParameters,
} from '@/lib/chart-indicator-parameters';

const settingsKeys = {
    sma: ['smaPeriod'],
    ema: ['emaPeriods'],
    bollingerBands: ['bollingerPeriod', 'bollingerDeviation'],
    vwap: ['vwapWindow'],
    rsi: ['rsiPeriod'],
    macd: ['macdFast', 'macdSlow', 'macdSignal', 'macdOscillatorSma', 'macdSignalSma'],
    stochastic: ['stochasticPeriod', 'stochasticSignal'],
    atr: ['atrPeriod'],
    adx: ['adxPeriod'],
    roc: ['rocPeriod'],
    historicalVolatility: ['volatilityPeriod'],
    volumeMa: ['volumeMaPeriods'],
} as const satisfies Record<string, readonly (keyof IndicatorParameters)[]>;

export type IndicatorSettingsName = keyof typeof settingsKeys;
type PeriodListKey = 'emaPeriods' | 'volumeMaPeriods';
const isPeriodListKey = (key: keyof IndicatorParameters): key is PeriodListKey => key === 'emaPeriods' || key === 'volumeMaPeriods';

export default function IndicatorSettings({ indicator, title, parameters, container, onClose, onSave, onRestoreFocus }: {
    indicator: IndicatorSettingsName;
    title: string;
    parameters: IndicatorParameters;
    container?: HTMLElement | null;
    onClose: () => void;
    onSave: (parameters: IndicatorParameters) => void;
    onRestoreFocus: () => void;
}) {
    const t = useTranslations('StockChart');
    const [draft, setDraft] = useState<Partial<Record<keyof IndicatorParameters, string>>>({});
    const [invalidMacd, setInvalidMacd] = useState(false);
    const [invalidPeriods, setInvalidPeriods] = useState<PeriodListKey>();
    const keys = settingsKeys[indicator];

    const save = (event: FormEvent) => {
        event.preventDefault();
        const next = { ...parameters };
        for (const key of keys) {
            if (isPeriodListKey(key)) {
                const periods = parseMovingAveragePeriods(draft[key] ?? parameters[key].join(', '));
                if (!periods) {
                    setInvalidPeriods(key);
                    return;
                }
                next[key] = periods;
            } else {
                next[key] = Number(draft[key] ?? parameters[key]);
            }
        }
        if (indicator === 'macd' && next.macdFast >= next.macdSlow) {
            setInvalidMacd(true);
            return;
        }
        onSave(next);
    };

    return (
        <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
            <DialogContent container={container} className="max-h-[90dvh] overflow-y-auto"
                showCloseButton={false} onCloseAutoFocus={(event) => { event.preventDefault(); onRestoreFocus(); }}>
                <DialogTitle>{title}</DialogTitle>
                <DialogDescription>{t('settings.description')}</DialogDescription>
                <form onSubmit={save} className="grid gap-4">
                    <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
                    {keys.map((key) => {
                        const periodList = isPeriodListKey(key);
                        const value = draft[key] ?? (periodList ? parameters[key].join(', ') : String(parameters[key]));
                        const onChange = (value: string) => {
                            setDraft((previous) => ({ ...previous, [key]: value }));
                            if (periodList) setInvalidPeriods(undefined);
                            else setInvalidMacd(false);
                        };
                        const inputClass = 'min-w-0 w-full rounded border border-line bg-page px-2 py-1 text-foreground';
                        return <label key={key} className="grid min-w-0 gap-1 text-xs">
                            {t(`settings.${key}`)}
                            {periodList ?
                                <input type="text" required className={inputClass} value={value}
                                    placeholder={key === 'volumeMaPeriods' ? '5, 10, 20' : '9, 20, 50'}
                                    aria-invalid={invalidPeriods === key} onChange={(event) => onChange(event.target.value)} /> :
                                key === 'macdOscillatorSma' || key === 'macdSignalSma' ?
                                <select className={inputClass} value={value} onChange={(event) => onChange(event.target.value)}>
                                    <option value="0">EMA</option><option value="1">SMA</option>
                                </select> :
                                <input type="number" required className={inputClass} value={value} {...parameterLimits(key)}
                                    onChange={(event) => onChange(event.target.value)} />}
                        </label>;
                    })}
                    </div>
                    {invalidPeriods && <p role="alert" className="text-sm">
                        {t(invalidPeriods === 'emaPeriods' ? 'settings.emaError' : 'settings.volumeMaError')}
                    </p>}
                    {invalidMacd && <p role="alert" className="text-sm">{t('settings.macdError')}</p>}
                    <div className="flex flex-wrap justify-end gap-2">
                        <button className="btn btn-ghost" type="button" onClick={() => {
                            setDraft(Object.fromEntries(keys.map((key) => [key, String(DEFAULT_INDICATOR_PARAMETERS[key])])));
                            setInvalidMacd(false);
                            setInvalidPeriods(undefined);
                        }}>{t('settings.reset')}</button>
                        <button className="btn btn-ghost" type="button" onClick={onClose}>{t('settings.cancel')}</button>
                        <button className="btn btn-primary" type="submit">{t('settings.apply')}</button>
                    </div>
                </form>
            </DialogContent>
        </Dialog>
    );
}
