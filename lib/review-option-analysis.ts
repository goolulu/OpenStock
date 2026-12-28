import type {ReviewFill} from './trade-review';
import type {ReviewMarketContext} from './review-research';
const finite=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x);
const round=(n:number)=>Math.round((n+Number.EPSILON)*100)/100;
const day=(s:string)=>/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
export function parseReviewOption(symbol:string){
    const m=symbol.trim().match(/^([A-Z0-9.\-]{1,12})\s*(\d{6})([CP])(\d{8})$/i);if(!m)return null;
    const expiry='20'+m[2].slice(0,2)+'-'+m[2].slice(2,4)+'-'+m[2].slice(4);
    const strike=Number(m[4])/1000;
    return day(expiry)&&strike>0?{root:m[1].toUpperCase(),expiry,right:m[3].toUpperCase() as 'C'|'P',strike}:null;
}
type Leg={contract:string;underlying:string;openedDate:string|null;daysToExpiryAtOpen:number|null;currency:string;multiplier:number|null;right:'C'|'P'|null;expiry:string|null;strike:number|null;openSide:'BUY'|'SELL'|null;openQuantity:number;closeQuantity:number;remaining:number;entryPremium:number|null;exitPremium:number|null;grossCash:number|null;grossClosedPnl:number|null;brokerRealizedBase:number|null;feeCurrency:string|null;fees:number|null;openingBreakEven:number|null;openingMaxLoss:number|null;openingUnlimitedRisk:boolean;openingAssignmentNotional:number|null;standaloneAssignmentNotional:number|null;priorCloseAtOpen:number|null;strikeVsPriorClosePct:number|null;breakEvenVsPriorClosePct:number|null;standaloneBreakEven:number|null;standaloneMaxLoss:number|null;unlimitedRisk:boolean};
type Roll={date:string;oldContract:string;newContract:string;quantity:number;currency:string;creditBeforeFees:number;extensionDays:number;strikeChange:number};
export type ReviewOptionAnalysis={legs:Leg[];rolls:Roll[];chain:{currency:string;netPremiumCash:number;remainingContract:string;remainingQuantity:number;effectivePremiumPerShare:number;effectiveBreakEven:number|null;maxLossAtZero:number|null;expiry:string}|null;gaps:string[]};
export function analyzeReviewOptions(fills:readonly ReviewFill[],baseCurrency:string|null):ReviewOptionAnalysis|null{
    const options=fills.filter(f=>f.asset==='OPT');if(!options.length)return null;
    const grouped=new Map<string,ReviewFill[]>();for(const f of options)grouped.set(f.conid,[...(grouped.get(f.conid)??[]),f]);
    const gaps:string[]=[],legs:Leg[]=[];
    for(const group of grouped.values()){
        const f=group[0],parsed=parseReviewOption(f.symbol),ms=[...new Set(group.map(v=>v.multiplier))],m=ms.length===1&&finite(ms[0])&&ms[0]>0?ms[0]:null;
        const consistent=group.every(v=>v.currency===f.currency&&v.symbol===f.symbol&&finite(v.quantity)&&v.quantity>0&&finite(v.price)&&v.price>=0&&(v.openClose==='open'||v.openClose==='close'));
        const opens=group.filter(v=>v.openClose==='open'),closes=group.filter(v=>v.openClose==='close');
        const side=opens.length&&opens.every(v=>v.side===opens[0].side)&&closes.every(v=>v.side!==opens[0].side)?opens[0].side:null;
        const quantity=(rows:ReviewFill[])=>rows.reduce((n,v)=>n+v.quantity,0),openQuantity=quantity(opens),closeQuantity=quantity(closes);
        const verified=consistent&&!!side&&openQuantity>=closeQuantity;
        const avg=(rows:ReviewFill[])=>rows.length?round(rows.reduce((n,v)=>n+v.quantity*v.price,0)/quantity(rows)):null;
        const entryPremium=verified?avg(opens):null,exitPremium=verified?avg(closes):null;
        const grossCash=verified&&m!==null?round(group.reduce((n,v)=>n+(v.side==='SELL'?1:-1)*v.price*v.quantity*m,0)):null;
        const brokerRealizedBase=closes.length&&baseCurrency&&closes.every(v=>finite(v.realizedBase))?round(closes.reduce((n,v)=>n+v.realizedBase!,0)):null;
        const feeCurrency=group.every(v=>v.commissionCurrency===f.currency&&finite(v.commission))?f.currency:null;
        const fees=feeCurrency?round(group.reduce((n,v)=>n+v.commission!,0)):null;
        const remaining=verified&&openQuantity>closeQuantity?(openQuantity-closeQuantity)*(side==='SELL'?-1:1):0;
        // Only a standard unadjusted-looking OCC contract and an entirely unclosed leg
        // can receive a simple standalone expiry payoff. No margin/portfolio assumptions.
        const root=(f.underlying||f.appSymbol||'').toUpperCase();
        const standard=parsed&&m===100&&parsed.root===root&&group.every(v=>v.date<=parsed.expiry);
        const simple=verified&&standard&&entryPremium!==null&&remaining!==0&&closeQuantity===0;
        const openedDate=opens.map(v=>v.date).sort()[0]??null;
        const openingSimple=verified&&standard&&entryPremium!==null&&opens.length===1;
        let openingBreakEven:number|null=null,openingMaxLoss:number|null=null,openingUnlimitedRisk=false;
        if(openingSimple&&parsed&&entryPremium!==null){
            const buy=side==='BUY',call=parsed.right==='C',be=parsed.strike+(call?1:-1)*entryPremium;
            openingBreakEven=be>=0?round(be):null;
            if(buy)openingMaxLoss=round(entryPremium*m!*openQuantity);
            else if(call)openingUnlimitedRisk=true;
            else openingMaxLoss=round(Math.max(0,parsed.strike-entryPremium)*m!*openQuantity);
        }
        // For multiple additions, don't pretend weighted premium was the price at the very first entry.
        let standaloneBreakEven:number|null=null,standaloneMaxLoss:number|null=null,unlimitedRisk=false;
        if(simple&&parsed&&entryPremium!==null){
            const buy=side==='BUY',call=parsed.right==='C',be=parsed.strike+(call?1:-1)*entryPremium;
            standaloneBreakEven=be>=0?round(be):null;
            if(buy)standaloneMaxLoss=round(entryPremium*m!*Math.abs(remaining));
            else if(call)unlimitedRisk=true;
            else standaloneMaxLoss=round(Math.max(0,parsed.strike-entryPremium)*m!*Math.abs(remaining));
        }
        if(!verified||!standard)gaps.push(f.symbol+'：合约格式、开平链或标准交割乘数不充分；不推算到期风险。');
        if(remaining!==0&&closeQuantity>0)gaps.push(f.symbol+'：部分平仓后的余仓成本须按券商口径核对。');
        legs.push({contract:f.symbol,underlying:root,openedDate,daysToExpiryAtOpen:standard&&openedDate&&parsed?Math.round((Date.parse(parsed.expiry)-Date.parse(openedDate))/86400000):null,currency:f.currency,multiplier:m,right:parsed?.right??null,expiry:parsed?.expiry??null,strike:parsed?.strike??null,openSide:side,openQuantity,closeQuantity,remaining,entryPremium,exitPremium,grossCash,grossClosedPnl:verified&&remaining===0?grossCash:null,brokerRealizedBase,feeCurrency,fees,openingBreakEven,openingMaxLoss,openingUnlimitedRisk,openingAssignmentNotional:openingSimple&&parsed?.right==='P'&&side==='SELL'?round(parsed.strike*openQuantity*m!):null,standaloneAssignmentNotional:simple&&parsed?.right==='P'&&side==='SELL'?round(parsed.strike*Math.abs(remaining)*m!):null,priorCloseAtOpen:null,strikeVsPriorClosePct:null,breakEvenVsPriorClosePct:null,standaloneBreakEven,standaloneMaxLoss,unlimitedRisk});
    }
    const rolls:Roll[]=[];
    for(const date of [...new Set(options.map(f=>f.date))].sort()){
        const close=options.filter(f=>f.date===date&&f.openClose==='close'),open=options.filter(f=>f.date===date&&f.openClose==='open');
        if(close.length!==1||open.length!==1)continue;
        const a=close[0],b=open[0],pa=parseReviewOption(a.symbol),pb=parseReviewOption(b.symbol);
        if(!pa||!pb||a.conid===b.conid||pa.root!==pb.root||pa.right!==pb.right||a.side===b.side||a.currency!==b.currency||a.multiplier!==100||b.multiplier!==100||a.quantity!==b.quantity||!finite(a.quantity)||a.quantity<=0||!finite(a.price)||!finite(b.price)||a.price<0||b.price<0||date>pa.expiry||date>pb.expiry)continue;
        rolls.push({date,oldContract:a.symbol,newContract:b.symbol,quantity:a.quantity,currency:a.currency,creditBeforeFees:round((b.side==='SELL'?b.price-a.price:a.price-b.price)*a.quantity*100),extensionDays:Math.round((Date.parse(pb.expiry)-Date.parse(pa.expiry))/86400000),strikeChange:round(pb.strike-pa.strike)});
    }
    const outstanding=legs.filter(l=>l.remaining!==0),last=outstanding[0];
    const roots=legs.filter(l=>!rolls.some(r=>r.newContract===l.contract));
    const visited=new Set<string>();let cursor=roots.length===1?roots[0].contract:null;
    while(cursor&&!visited.has(cursor)){visited.add(cursor);const next=rolls.filter(r=>r.oldContract===cursor);if(next.length!==1)break;cursor=next[0].newContract;}
    const linked=roots.length===1&&visited.size===legs.length&&cursor===last?.contract&&new Set(rolls.map(r=>r.newContract)).size===rolls.length;
    let chain:ReviewOptionAnalysis['chain']=null;
    // Exactly one open short put, no extraneous stock/hedge legs, all other legs
    // fully closed, same quantity and currency, uniquely linked rolls.
    if(options.length===fills.length&&outstanding.length===1&&last?.remaining<0&&last.right==='P'&&last.standaloneBreakEven!==null&&last.expiry&&last.strike!==null&&legs.every(l=>l.right==='P'&&l.openSide==='SELL'&&l.multiplier===100&&l.currency===last.currency&&l.openQuantity===Math.abs(last.remaining)&&l.grossCash!==null&&(l===last||l.remaining===0&&l.closeQuantity===l.openQuantity))&&rolls.length===legs.length-1&&linked){
        const netPremiumCash=round(legs.reduce((n,l)=>n+l.grossCash!,0)),effectivePremiumPerShare=round(netPremiumCash/(Math.abs(last.remaining)*100));
        const be=last.strike-effectivePremiumPerShare;
        chain={currency:last.currency,netPremiumCash,remainingContract:last.contract,remainingQuantity:Math.abs(last.remaining),effectivePremiumPerShare,effectiveBreakEven:effectivePremiumPerShare>=0&&be>=0?round(be):null,maxLossAtZero:round(Math.max(0,be*Math.abs(last.remaining)*100)),expiry:last.expiry};
    }
    if(options.length!==fills.length)gaps.push('交易组含非期权成交，不将期权现金流等同于组合盈亏。');
    if(outstanding.length)gaps.push('新仓尚未结清；没有当时或当前隐含波动率、未实现盈亏、保证金/对冲快照，不能推定实际组合风险。');
    gaps.push('到期情景均为独立合约、未扣费用、持有至到期的理论计算，不等于止损价或保证金；券商净已实现单列。');
    return {legs,rolls,chain,gaps:[...new Set(gaps)]};
}

/** Historical prior close is contextual, never the true underlying quote at execution. */
export function annotateReviewOptionMarket(analysis:ReviewOptionAnalysis|null,market:readonly ReviewMarketContext[]):ReviewOptionAnalysis|null{
    if(!analysis)return null;
    return {...analysis,legs:analysis.legs.map(l=>{
        const m=market.find(c=>c.symbol===l.underlying&&c.currency===l.currency&&c.date===l.openedDate),p=m?.priorClose;
        if(p==null||p<=0)return l;
        return {...l,priorCloseAtOpen:p,strikeVsPriorClosePct:l.strike===null?null:round((l.strike/p-1)*100),breakEvenVsPriorClosePct:l.openingBreakEven===null?null:round((l.openingBreakEven/p-1)*100)};
    })};
}
