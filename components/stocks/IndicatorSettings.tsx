'use client';

import { useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import {
    DEFAULT_INDICATOR_PARAMETERS, parameterLimits, parseEmaPeriods, type IndicatorParameter, type IndicatorParameters,
} from '@/lib/chart-indicator-parameters';

const groups = [
    { label: 'sma', keys: ['smaPeriod'] },
    { label: 'ema', keys: ['emaPeriods'] },
    { label: 'bollingerBands', keys: ['bollingerPeriod', 'bollingerDeviation'] },
    { label: 'vwap', keys: ['vwapWindow'] },
    { label: 'rsi', keys: ['rsiPeriod'] },
    { label: 'macd', keys: ['macdFast', 'macdSlow', 'macdSignal', 'macdOscillatorSma', 'macdSignalSma'] },
    { label: 'stochastic', keys: ['stochasticPeriod', 'stochasticSignal'] },
    { label: 'atr', keys: ['atrPeriod'] },
] as const;

export default function IndicatorSettings({ parameters, container, onClose, onSave, onRestoreFocus }: {
    parameters: IndicatorParameters;
    container?: HTMLElement | null;
    onClose: () => void;
    onSave: (parameters: IndicatorParameters) => void;
    onRestoreFocus: () => void;
}) {
    const t = useTranslations('StockChart');
    const [draft, setDraft] = useState<Partial<Record<IndicatorParameter | 'emaPeriods', string>>>({});
    const [invalidMacd, setInvalidMacd] = useState(false);
    const [invalidEma, setInvalidEma] = useState(false);

    const save = (event: FormEvent) => {
        event.preventDefault();
        const next = { ...parameters };
        const emaPeriods = parseEmaPeriods(draft.emaPeriods ?? parameters.emaPeriods.join(', '));
        if (!emaPeriods) {
            setInvalidEma(true);
            return;
        }
        next.emaPeriods = emaPeriods;
        for (const group of groups) for (const key of group.keys) {
            if (key !== 'emaPeriods') next[key] = Number(draft[key] ?? parameters[key]);
        }
        if (next.macdFast >= next.macdSlow) {
            setInvalidMacd(true);
            return;
        }
        onSave(next);
    };

    return (
        <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
            <DialogContent container={container} className="max-h-[90dvh] overflow-y-auto"
                showCloseButton={false} onCloseAutoFocus={(event) => { event.preventDefault(); onRestoreFocus(); }}>
                <DialogTitle>{t('settings.title')}</DialogTitle>
                <DialogDescription>{t('settings.description')}</DialogDescription>
                <form onSubmit={save} className="grid gap-4">
                    {groups.map(({ label, keys }) => (
                        <fieldset key={label} className="grid grid-cols-2 gap-2 rounded-lg border border-line p-2">
                            <legend className="px-1 text-sm font-medium">{t(`indicators.${label}`)}</legend>
                            {keys.map((key) => {
                                const value = draft[key] ?? (key === 'emaPeriods' ? parameters.emaPeriods.join(', ') : String(parameters[key]));
                                const onChange = (value: string) => {
                                    setDraft((previous) => ({ ...previous, [key]: value }));
                                    if (key === 'emaPeriods') setInvalidEma(false);
                                    else setInvalidMacd(false);
                                };
                                const inputClass = 'min-w-0 w-full rounded border border-line bg-page px-2 py-1 text-foreground';
                                return <label key={key} className="grid min-w-0 gap-1 text-xs">
                                    {t(`settings.${key}`)}
                                    {key === 'emaPeriods' ?
                                        <input type="text" required className={inputClass} value={value} placeholder="9, 20, 50"
                                            aria-invalid={invalidEma} onChange={(event) => onChange(event.target.value)} /> :
                                        key === 'macdOscillatorSma' || key === 'macdSignalSma' ?
                                        <select className={inputClass} value={value} onChange={(event) => onChange(event.target.value)}>
                                            <option value="0">EMA</option><option value="1">SMA</option>
                                        </select> :
                                        <input type="number" required className={inputClass} value={value} {...parameterLimits(key)}
                                            onChange={(event) => onChange(event.target.value)} />}
                                </label>;
                            })}
                        </fieldset>
                    ))}
                    {invalidEma && <p role="alert" className="text-sm">{t('settings.emaError')}</p>}
                    {invalidMacd && <p role="alert" className="text-sm">{t('settings.macdError')}</p>}
                    <div className="flex flex-wrap justify-end gap-2">
                        <button className="btn btn-ghost" type="button" onClick={() => {
                            setDraft(Object.fromEntries(Object.entries(DEFAULT_INDICATOR_PARAMETERS).map(([key, value]) => [key, String(value)])));
                            setInvalidMacd(false);
                            setInvalidEma(false);
                        }}>{t('settings.reset')}</button>
                        <button className="btn btn-ghost" type="button" onClick={onClose}>{t('settings.cancel')}</button>
                        <button className="btn btn-primary" type="submit">{t('settings.apply')}</button>
                    </div>
                </form>
            </DialogContent>
        </Dialog>
    );
}
