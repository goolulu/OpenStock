import MonitoringWorkspace from '@/components/monitoring/MonitoringWorkspace';
import {getUserWatchlist} from '@/lib/actions/watchlist.actions';
import {normalizeSymbol} from '@/lib/watchlist-lists';
export const dynamic='force-dynamic';
export default async function MonitoringPage({searchParams}:{searchParams:Promise<{symbol?:string}>}){const [params,watchlist]=await Promise.all([searchParams,getUserWatchlist()]);return <MonitoringWorkspace initialSymbol={normalizeSymbol(params.symbol)??undefined} watchlist={watchlist.map((x:{symbol:string;company:string})=>({symbol:x.symbol,company:x.company}))}/>;}
