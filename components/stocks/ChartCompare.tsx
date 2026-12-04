'use client';

import { useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';

export default function ChartCompare({ symbol, value, container, onApply, onClose }: {
    symbol: string;
    value: string;
    container?: HTMLElement | null;
    onApply: (value: string) => void;
    onClose: () => void;
}) {
    const t = useTranslations('StockChart.toolbar');
    const [draft, setDraft] = useState(value);
    const [error, setError] = useState(false);
    const apply = (event: FormEvent) => {
        event.preventDefault();
        const comparison = draft.trim().toUpperCase();
        if (!/^[A-Z0-9^][A-Z0-9.^:&=-]{0,24}$/.test(comparison) || comparison === symbol.toUpperCase()) {
            setError(true);
            return;
        }
        onApply(comparison);
    };
    return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
        <DialogContent container={container}>
            <DialogTitle>{t('compare')}</DialogTitle>
            <DialogDescription>{t('compareDescription')}</DialogDescription>
            <form onSubmit={apply} className="grid gap-3">
                <label className="grid gap-1.5 text-sm">{t('comparisonSymbol')}
                    <input className="form-input h-9 border px-2" required maxLength={25} placeholder="SPY"
                        value={draft} onChange={(event) => { setDraft(event.target.value); setError(false); }} aria-invalid={error} />
                </label>
                {error && <p role="alert" className="text-sm text-warn">{t('compareInvalid')}</p>}
                <div className="flex flex-wrap gap-2">
                    <button className="btn btn-primary" type="submit">{t('compare')}</button>
                    {!!value && <button className="btn btn-ghost" type="button" onClick={() => onApply('')}>{t('removeComparison')}</button>}
                </div>
            </form>
        </DialogContent>
    </Dialog>;
}
