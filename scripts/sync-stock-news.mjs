import { MongoClient } from 'mongodb';
import { createStockNewsService } from '../lib/stock-news-core.ts';
import { normalizeFmpNews, toFmpSymbol } from '../lib/fmp.ts';
import { normalizeAlphaiNews } from '../lib/actions/alphai.helpers.ts';
import { getMarketIndex } from '../lib/market-indices.ts';

// Bare US equities/ETFs (including US share classes), not market indices, international suffixes or prefixed crypto.
const eligible=symbol=>(/^[A-Z][A-Z0-9&-]{0,24}$/.test(symbol)||/^(BRK|BF)\.[AB]$/.test(symbol))&&!getMarketIndex(symbol);
const uri=process.env.MONGODB_URI;if(!uri)throw new Error('Missing MongoDB configuration');
const client=new MongoClient(uri,{serverSelectionTimeoutMS:6000});
try{await client.connect();const service=createStockNewsService(client.db(),{toFmpSymbol,normalizeFmpNews,normalizeAlphaiNews,eligible});await service.ensureIndexes();const results=await service.tick();
    // Aggregate outcomes only; no symbols, account details, credentials or provider error bodies in the journal.
    const counts=Object.values(results).reduce((outcome,result)=>({...outcome,[result]:(outcome[result]??0)+1}),{});console.log('Stock news refresh',JSON.stringify(counts));
}catch{console.error('Stock news synchronization failed');process.exitCode=1;}finally{await client.close();}
