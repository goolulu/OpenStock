/** Price/volume studies return one slot per candle. Missing inputs stay missing. */
export function rateOfChange(closes: readonly number[], period: number) {
    return closes.map((close, i) => i >= period && closes[i - period] !== 0 ? (close / closes[i - period] - 1) * 100 : undefined);
}

export function historicalVolatility(closes: readonly number[], period: number, periodsPerYear: number) {
    const returns = closes.map((close, i) => close > 0 && closes[i - 1] > 0 ? Math.log(close / closes[i - 1]) : undefined);
    return returns.map((_, i) => {
        if (i < period) return;
        const window = returns.slice(i - period + 1, i + 1);
        if (window.some((value) => value === undefined)) return;
        const values = window as number[];
        const mean = values.reduce((sum, value) => sum + value, 0) / period;
        return Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (period - 1) * periodsPerYear) * 100;
    });
}

export function onBalanceVolume(closes: readonly number[], volumes: readonly (number | undefined)[]) {
    let balance = 0;
    return closes.map((close, i) => {
        const volume = volumes[i];
        if (volume === undefined || !Number.isFinite(volume) || volume < 0) { balance = 0; return; }
        if (i && volumes[i - 1] !== undefined) balance += Math.sign(close - closes[i - 1]) * volume;
        return balance;
    });
}

export function volumeAverage(volumes: readonly (number | undefined)[], period: number) {
    let sum = 0;
    let valid = 0;
    return volumes.map((volume, i) => {
        if (volume !== undefined) { sum += volume; valid++; }
        if (i >= period) {
            const old = volumes[i - period];
            if (old !== undefined) { sum -= old; valid--; }
        }
        return valid === period ? sum / period : undefined;
    });
}
