/** Market prices are separate from the FMP fundamental and reference datasets. */
export const usesYahooMarketPrices = () => process.env.OPENSTOCK_MARKET_PRICE_SOURCE?.trim().toLowerCase() !== 'fmp';
