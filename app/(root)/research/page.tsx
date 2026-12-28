import ResearchWorkspace from '@/components/research/ResearchWorkspace';
import {getUserWatchlist} from '@/lib/actions/watchlist.actions';
import {normalizeSymbol} from '@/lib/watchlist-lists';
export const dynamic='force-dynamic';
export default async function ResearchPage({searchParams}:{searchParams:Promise<{id?:string;version?:string;symbol?:string}>}){
 const [params,watchlist]=await Promise.all([searchParams,getUserWatchlist()]);
 return <ResearchWorkspace initialId={params.id} initialVersion={params.version&&/^\d{1,6}$/.test(params.version)?Number(params.version):undefined} initialSymbol={normalizeSymbol(params.symbol)??undefined} watchlist={watchlist.map((x:{symbol:string;company:string})=>({symbol:x.symbol,company:x.company}))}/>;
}
