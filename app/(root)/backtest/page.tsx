import BacktestWorkspace from '@/components/backtest/BacktestWorkspace';
export const dynamic='force-dynamic';
export default async function BacktestPage({searchParams}:{searchParams:Promise<{symbol?:string}>}){const {symbol}=await searchParams;return <BacktestWorkspace initialSymbol={symbol}/>;}
