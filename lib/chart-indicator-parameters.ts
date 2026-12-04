// Defaults match the original native chart. A zero VWAP window keeps cumulative VWAP.
const numericDefaults = {
    smaPeriod: 20,
    bollingerPeriod: 20,
    bollingerDeviation: 2,
    vwapWindow: 0,
    rsiPeriod: 14,
    macdFast: 12,
    macdSlow: 26,
    macdSignal: 9,
    macdOscillatorSma: 0,
    macdSignalSma: 0,
    stochasticPeriod: 14,
    stochasticSignal: 3,
    atrPeriod: 14,
    adxPeriod: 14,
    rocPeriod: 12,
    volatilityPeriod: 20,
    volumeMaPeriod: 20,
};

export type IndicatorParameter = keyof typeof numericDefaults;
export type IndicatorParameters = typeof numericDefaults & { emaPeriods: readonly number[] };
export const DEFAULT_INDICATOR_PARAMETERS: IndicatorParameters = { ...numericDefaults, emaPeriods: [20] };
export const MAX_EMA_LINES = 10;
const validEmaPeriod = (value: unknown): value is number =>
    typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 1000;

export function parseEmaPeriods(value: string): number[] | undefined {
    const parts = value.trim().split(/[\s,，]+/u);
    if (parts.some((part) => !/^\d+$/.test(part))) return;
    const periods = [...new Set(parts.map(Number))];
    if (periods.length <= MAX_EMA_LINES && periods.every(validEmaPeriod)) return periods;
}
export const INDICATOR_LIMITS: Partial<Record<IndicatorParameter, { min: number; max: number; step: number }>> = {
    bollingerDeviation: { min: 0.1, max: 10, step: 0.1 },
    vwapWindow: { min: 0, max: 1000, step: 1 },
    volatilityPeriod: { min: 2, max: 1000, step: 1 },
    macdOscillatorSma: { min: 0, max: 1, step: 1 },
    macdSignalSma: { min: 0, max: 1, step: 1 },
};

export const parameterLimits = (key: IndicatorParameter) =>
    INDICATOR_LIMITS[key] ?? { min: 1, max: 1000, step: 1 };

export function normalizeIndicatorParameters(input: unknown): IndicatorParameters {
    const source = input && typeof input === 'object' ? input as Partial<IndicatorParameters> : {};
    const normalized = { ...numericDefaults };
    for (const key of Object.keys(normalized) as IndicatorParameter[]) {
        const value = source[key];
        const { min, max, step } = parameterLimits(key);
        if (typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
            && (step !== 1 || Number.isInteger(value))) normalized[key] = value;
    }
    if (normalized.macdFast >= normalized.macdSlow) {
        normalized.macdFast = DEFAULT_INDICATOR_PARAMETERS.macdFast;
        normalized.macdSlow = DEFAULT_INDICATOR_PARAMETERS.macdSlow;
    }
    const emaPeriods = Array.isArray(source.emaPeriods) ? [...new Set(source.emaPeriods.filter(validEmaPeriod))] : [];
    return { ...normalized, emaPeriods: emaPeriods.length ? emaPeriods.slice(0, MAX_EMA_LINES) : DEFAULT_INDICATOR_PARAMETERS.emaPeriods };
}

export function rollingVwap(values: readonly number[], volumes: readonly number[], window: number) {
    let volume = 0;
    let weighted = 0;
    return values.map((value, index) => {
        volume += volumes[index];
        weighted += value * volumes[index];
        if (index >= window) {
            volume -= volumes[index - window];
            weighted -= values[index - window] * volumes[index - window];
        }
        return index >= window - 1 && volume > 0 ? weighted / volume : undefined;
    });
}
