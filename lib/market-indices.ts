/** Stable index IDs are the Yahoo Finance symbols, never the tracking ETF tickers. */
export type MarketIndex = { symbol:string; name:string; market:string; tv:string; aliases:readonly string[] };

const row = (symbol:string, name:string, market:string, tv:string, ...aliases:string[]): MarketIndex =>
    ({symbol,name,market,tv,aliases});

export const MARKET_INDICES: readonly MarketIndex[] = [
    row('^GSPC','S&P 500','US','SP:SPX','SPX','GSPC','标普500','標普500','标普指数'),
    row('^NDX','Nasdaq 100','US','NASDAQ:NDX','NDX','纳斯达克100','纳指100','納指100'),
    row('^IXIC','Nasdaq Composite','US','NASDAQ:IXIC','IXIC','纳斯达克综合指数','纳指综指','納斯達克綜合指數'),
    row('^DJI','Dow Jones Industrial Average','US','DJ:DJI','DJI','DJIA','道琼斯指数','道指','道瓊'),
    row('^RUT','Russell 2000','US','TVC:RUT','RUT','罗素2000','羅素2000'),
    row('^VIX','CBOE Volatility Index (VIX)','US','CBOE:VIX','VIX','恐慌指数','波动率指数'),
    row('^HSI','Hang Seng Index','HK','HSI:HSI','HSI','恒生指数','恆生指數','恒指'),
    row('HSTECH.HK','Hang Seng TECH Index','HK','HSI:HSTECH','HSTECH','恒生科技指数','恒生科技','恒科','恆生科技'),
    row('^HSCE','Hang Seng China Enterprises Index','HK','HSI:HSCEI','HSCEI','HSCE','恒生国企指数','国企指数','H股指数'),
    row('000001.SS','Shanghai Composite','CN','SSE:000001','上证指数','上证综指','上證指數'),
    row('399001.SZ','Shenzhen Component','CN','SZSE:399001','深证成指','深成指'),
    row('399006.SZ','ChiNext Index','CN','SZSE:399006','创业板指','创业板指数','創業板指'),
    row('000300.SS','CSI 300','CN','SSE:000300','沪深300','滬深300'),
    row('^N225','Nikkei 225','JP','TVC:NI225','N225','日经225','日經225'),
    row('^KS11','KOSPI Composite','KR','KRX:KOSPI','KOSPI','韩国综合指数','韩国KOSPI'),
    row('^TWII','Taiwan Weighted Index','TW','TWSE:TAIEX','TAIEX','TWII','台湾加权指数','台灣加權指數'),
    row('^STI','Straits Times Index','SG','TVC:STI','STI','新加坡海峡时报指数','海峡时报'),
    row('^NSEI','Nifty 50','IN','NSE:NIFTY','NSEI','NIFTY','印度50'),
    row('^BSESN','BSE Sensex','IN','BSE:SENSEX','SENSEX','BSESN','印度Sensex'),
    row('^FTSE','FTSE 100','UK','TVC:UKX','UKX','富时100','富時100','英国富时'),
    row('^GDAXI','DAX','DE','XETR:DAX','GDAXI','德国DAX','德國DAX'),
    row('^FCHI','CAC 40','FR','EURONEXT:PX1','CAC40','FCHI','法国CAC40'),
    row('^STOXX50E','Euro Stoxx 50','EU','TVC:SX5E','SX5E','STOXX50E','欧元区斯托克50'),
    row('^AXJO','S&P/ASX 200','AU','ASX:XJO','ASX200','XJO','澳洲200'),
    row('^GSPTSE','S&P/TSX Composite','CA','TSX:TSX','GSPTSE','TSX Composite','加拿大综合指数'),
];
const indexBySymbol = new Map(MARKET_INDICES.map(index=>[index.symbol,index]));
const key = (s:string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
const rows=MARKET_INDICES.map(index=>({
    index, terms:[index.symbol,index.name,index.tv,...index.aliases].map(key),
}));
export const getMarketIndex=(symbol:string) => indexBySymbol.get(symbol.trim().toUpperCase());

export function searchMarketIndices(query:string): MarketIndex[] {
    const term=key(query);
    if (term.length<2) return [];
    if (isIndexCategoryQuery(query)) {
        const market:Record<string,string> = { '美股指数':'US','港股指数':'HK','a股指数':'CN' };
        return MARKET_INDICES.filter(index=>!market[term] || index.market===market[term]);
    }
    return rows.flatMap(({index,terms})=>{
        const score=terms.includes(term) ? 0 : terms.some(value=>value.startsWith(term)) ? 1
            : term.length>=3 && terms.some(value=>value.includes(term)) ? 2 : -1;
        return score<0 ? [] : [{index,score}];
    }).sort((a,b)=>a.score-b.score).map(({index})=>index);
}

export function isIndexCategoryQuery(query:string) {
    return ['index','indices','index list','指数','指數','美股指数','港股指数','a股指数'].map(key).includes(key(query));
}

export function isExactIndexQuery(query:string, index:MarketIndex) {
    const clean=query.normalize('NFKC').trim().toUpperCase();
    return clean===index.symbol || clean===index.tv || (/\p{Script=Han}/u.test(clean) && index.aliases.some(value=>key(value)===key(clean)));
}
