import { Suspense } from "react";
import { CandlestickChart } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import TradingViewWidget from "@/components/TradingViewWidget";
import StockHeader, { StockHeaderSkeleton } from "@/components/stocks/StockHeader";
import StockSentimentCard from "@/components/stocks/StockSentimentCard";
import AlphaiNewsCard from "@/components/stocks/AlphaiNewsCard";
import StockChart from "@/components/stocks/StockChart";
import { getChartHistory } from "@/lib/services/chart-history";
import TradeSignalPanel from "@/components/stocks/TradeSignalPanel";
import { requireUserIdForRead } from "@/lib/better-auth/auth";
import { readTradeSignals } from "@/lib/services/trade-signals";
import { readChartPatterns } from "@/lib/services/chart-patterns";
import ChartPatternPanel from "@/components/stocks/ChartPatternPanel";
import { readFundamentalAnalyses } from "@/lib/services/fundamental-analyses";
import { FundamentalResearch, FundamentalSummary, FundamentalEventPreview } from "@/components/stocks/FundamentalResearch";
import Panel from "@/components/Panel";
import {
    TECHNICAL_ANALYSIS_WIDGET_CONFIG,
    COMPANY_PROFILE_WIDGET_CONFIG,
    COMPANY_FINANCIALS_WIDGET_CONFIG,
} from "@/lib/constants";
import { getStockSentimentInsights } from '@/lib/actions/adanos.actions';
import { getAlphaiTickerNews } from '@/lib/actions/alphai.actions';
import { getStockMetrics, getTradingViewExchange } from '@/lib/actions/fmp.actions';
import { hasFmpCompanyData } from '@/lib/markets';
import { formatSymbolForTradingView, isChartEmbeddable, qualifyTradingViewSymbol, tradingViewSymbolUrl } from '@/lib/utils';
import type { Locale } from '@/i18n/config';

const scriptUrl = `https://s3.tradingview.com/external-embedding/embed-widget-`;

async function Sentiment({ symbol }: { symbol: string }) {
    const [insight, t] = await Promise.all([getStockSentimentInsights(symbol), getTranslations('StockPage')]);
    if (!insight) return null;
    return (
        <Panel title={t('sentimentTitle')} sub={t('sentimentSub')}>
            <StockSentimentCard insight={insight} />
        </Panel>
    );
}

async function AlphaiNews({ symbol }: { symbol: string }) {
    const [news, t] = await Promise.all([getAlphaiTickerNews(symbol), getTranslations('StockPage')]);
    if (!news) return null;
    return (
        <Panel title={t('alphaiNewsTitle')} sub={t('alphaiNewsSub')}>
            <AlphaiNewsCard news={news} />
        </Panel>
    );
}

async function DividendYield({ symbol }: { symbol: string }) {
    // Outside the US we can't tell "no dividend" from "no data", so show nothing rather than a misleading dash
    if (!hasFmpCompanyData(symbol)) return null;
    const [dividendYield, t] = await Promise.all([getStockMetrics(symbol), getTranslations('StockPage')]);
    return (
        <Panel title={t('dividendYieldTitle')}>
            <p className="text-2xl font-semibold text-white">
                {dividendYield !== null ? `${dividendYield.toFixed(2)}%` : "—"}
            </p>
        </Panel>
    );
}

// The technical-analysis widget refuses bare US tickers ("Permission denied"), so it gets NASDAQ:AAPL, AMEX:SPY, ...
async function Technicals({ symbol, tvSymbol, locale }: { symbol: string; tvSymbol: string; locale: Locale }) {
    const exchange = await getTradingViewExchange(symbol);
    return <TechnicalsPanel tvSymbol={qualifyTradingViewSymbol(tvSymbol, exchange)} locale={locale} />;
}

async function TechnicalsPanel({ tvSymbol, locale, loading }: { tvSymbol: string; locale: Locale; loading?: boolean }) {
    const t = await getTranslations('StockPage');
    return (
        <Panel title={t('technicalsTitle')} sub={t('technicalsSub')}>
            {loading ? (
                <div style={{ height: 400 }} />
            ) : (
                <TradingViewWidget
                    scriptUrl={`${scriptUrl}technical-analysis.js`}
                    config={TECHNICAL_ANALYSIS_WIDGET_CONFIG(tvSymbol, locale)}
                    height={400}
                />
            )}
        </Panel>
    );
}

async function StockPriceChart({ symbol, tvSymbol }: { symbol: string; tvSymbol: string }) {
    const userId = await requireUserIdForRead();
    const [history, signals, patterns] = await Promise.all([
        getChartHistory(symbol), readTradeSignals(userId, symbol).catch(() => null),
        readChartPatterns(userId, symbol).catch(() => null),
    ]);
    if (history || isChartEmbeddable(tvSymbol)) {
        return <StockChart key={symbol} tvSymbol={tvSymbol} scriptUrl={`${scriptUrl}advanced-chart.js`}
            history={history ?? undefined} signals={signals} patterns={patterns} />;
    }

    const t = await getTranslations('StockPage');
    return (
        <>
            <Panel title={t('chartTitle')} sub={t('chartUnavailableSub')}>
                <div className="empty-state py-14">
                    <span className="empty-icon"><CandlestickChart className="size-5" /></span>
                    <h3>{t('chartUnavailableTitle')}</h3>
                    <p className="max-w-80 text-[13px]">{t('chartUnavailableBody', { exchange: tvSymbol.split(':')[0] })}</p>
                    <a href={tradingViewSymbolUrl(tvSymbol)} target="_blank" rel="noopener noreferrer" className="btn btn-ghost mt-2">
                        {t('openOnTradingView')}
                    </a>
                </div>
                <FundamentalEventPreview />
            </Panel>
            <TradeSignalPanel signals={signals} />
            <ChartPatternPanel patterns={patterns} />
        </>
    );
}

export default async function StockDetails({ params }: StockDetailsPageProps) {
    const { symbol: rawSymbol } = await params;
    const symbol = decodeURIComponent(rawSymbol).toUpperCase();
    const tvSymbol = formatSymbolForTradingView(symbol);
    const [t, locale, userId] = await Promise.all([getTranslations('StockPage'), getLocale(), requireUserIdForRead()]);
    const analyses = await readFundamentalAnalyses(userId, symbol).catch(() => null);

    return (
        <>
            <Suspense fallback={<StockHeaderSkeleton />}>
                <StockHeader symbol={symbol} />
            </Suspense>
            <FundamentalResearch key={symbol} analyses={analyses}>
                <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(320px,400px)]">
                    <div className="contents xl:flex xl:min-w-0 xl:flex-col xl:gap-3">
                        <div className="order-1 flex min-w-0 flex-col gap-3">
                            <Suspense fallback={<div className="tv-frame h-[560px] animate-pulse" />}>
                                <StockPriceChart symbol={symbol} tvSymbol={tvSymbol} />
                            </Suspense>
                        </div>
                        <Panel className="order-3" title={t('financialsTitle')} sub={t('financialsSub')}>
                            <TradingViewWidget
                                scriptUrl={`${scriptUrl}financials.js`}
                                config={COMPANY_FINANCIALS_WIDGET_CONFIG(tvSymbol, locale)}
                                height={500}
                            />
                        </Panel>
                    </div>

                    <div className="contents xl:flex xl:min-w-0 xl:flex-col xl:gap-3">
                        <div className="order-2 min-w-0"><FundamentalSummary /></div>
                        <div className="order-4 flex min-w-0 flex-col gap-3">
                            <Suspense fallback={<TechnicalsPanel tvSymbol={tvSymbol} locale={locale} loading />}>
                                <Technicals symbol={symbol} tvSymbol={tvSymbol} locale={locale} />
                            </Suspense>
                            <Suspense fallback={null}>
                                <DividendYield symbol={symbol} />
                            </Suspense>
                            <Suspense fallback={null}>
                                <Sentiment symbol={symbol} />
                            </Suspense>
                            <Suspense fallback={null}>
                                <AlphaiNews symbol={symbol} />
                            </Suspense>
                            <Panel title={t('profileTitle')} sub={t('profileSub')}>
                                <TradingViewWidget
                                    scriptUrl={`${scriptUrl}symbol-profile.js`}
                                    config={COMPANY_PROFILE_WIDGET_CONFIG(tvSymbol, locale)}
                                    height={440}
                                />
                            </Panel>
                        </div>
                    </div>
                </div>
            </FundamentalResearch>
        </>
    );
}
