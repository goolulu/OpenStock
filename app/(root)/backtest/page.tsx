import BacktestWorkspace from '@/components/backtest/BacktestWorkspace';
export const dynamic='force-dynamic';
export default async function BacktestPage({searchParams}:{searchParams:Promise<{symbol?:string;chartJob?:string;timeframe?:string}>}){const {symbol,chartJob,timeframe}=await searchParams;return <BacktestWorkspace initialSymbol={symbol} initialChartJob={chartJob} initialTimeframe={timeframe}/>;}
