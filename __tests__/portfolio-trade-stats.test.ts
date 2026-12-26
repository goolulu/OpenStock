import { describe, expect, it } from 'vitest';
import type { FlexTrade } from '@/lib/ibkr-flex-core';
import { buildTradeStats, parseTradeStatsQuery, type TradeStatsQuery } from '@/lib/portfolio-trade-stats';
const f=(id:string,pnl:number|null,overrides:Partial<FlexTrade>={}):FlexTrade=>({conid:'1',symbol:'AAA',underlying:'AAA',appSymbol:'AAA',asset:'STK',currency:'USD',exchange:'NASDAQ',fx:1,multiplier:1,description:'Fixture',key:id,date:'2026-12-23',time:'10:00:00',side:'SELL',quantity:10,price:10,commission:-2,commissionCurrency:'USD',realizedBase:pnl,netCashBase:0,tradeID:id,execID:id,origTradeID:'',source:'activity',...overrides});
const query=(q:Partial<TradeStatsQuery>={}):TradeStatsQuery=>({view:'trade-stats',period:'ALL',asset:'all',symbol:'',group:'asset',mode:'auto',detail:'',page:0,...q});
const stats=(trades:FlexTrade[],q:Partial<TradeStatsQuery>={},truncated=false)=>buildTradeStats({trades,tradesTruncated:truncated,coverage:{from:'2026-08-01',to:'2026-12-24'},currency:'USD'},query(q));
describe('Trade Stats accounting',()=>{
    it('merges split closing fills before classifying wins, losses, and break-even; does not deduct commission twice',()=>{
        const rows=[f('a',120,{orderId:'winner',openClose:'close'}),f('b',-20,{orderId:'winner',openClose:'close'}),f('c',-50,{orderId:'loser',openClose:'close',side:'BUY',asset:'OPT',conid:'2',symbol:'AAA CALL'}),f('d',0,{orderId:'flat',openClose:'close'}),f('e',0,{orderId:'open',openClose:'open'}),f('a',120,{orderId:'winner',openClose:'close'})];
        const result=stats(rows,{detail:'stocks'});
        expect(result.mode).toBe('orders');
        expect(result.summary).toMatchObject({count:3,wins:1,losses:1,breakEven:1,winRate:expect.closeTo(100/3),avgWin:100,avgLoss:50,payoff:2,profitFactor:2,netPnl:50,expectancy:expect.closeTo(50/3)});
        expect(result.detail?.rows).toEqual(expect.arrayContaining([expect.objectContaining({fills:2,pnl:100}),expect.objectContaining({fills:1,pnl:0})]));
        expect(result.quality.partial).toBe(false);
        expect(JSON.stringify(result)).not.toContain('winner');
        expect(stats(rows,{asset:'options'}).summary.netPnl).toBe(-50);
        expect(stats(rows,{symbol:'AAA',group:'symbol'}).breakdown[0].metrics.count).toBe(3);
    });
    it('does not mix legacy executions into confirmed orders; ignores opening/unknown zero and unconfirmed confirmations',()=>{
        const rows=[f('a',30),f('b',-20),f('z',0),f('m',null),f('c',100,{source:'confirmation'}),f('o',0,{openClose:'open'}),f('flat',0,{openClose:'close'}),f('open-conflict',20,{openClose:'open'})];
        const result=stats(rows);
        expect(result.mode).toBe('executions');
        expect(result.summary).toMatchObject({count:3,wins:1,losses:1,breakEven:1,netPnl:10});
        expect(result.quality).toMatchObject({unknownClose:2,missingPnl:2,missingOrder:3,partial:true});
        const confirmed=stats([...rows,f('new',10,{orderId:'x',openClose:'close'})]);
        expect(confirmed.mode).toBe('orders');expect(confirmed.summary).toMatchObject({count:1,netPnl:10});
        expect(confirmed.quality.partial).toBe(true);
    });
    it('excludes an entire partially missing order, ignores original canceled trade and counts corrected order once',()=>{
        const rows=[f('a',100,{orderId:'bad',openClose:'close'}),f('b',null,{orderId:'bad',openClose:'close'}),f('old',40,{orderId:'c',openClose:'close'}),f('reversal',-40,{orderId:'c',openClose:'close',tradeStatus:'cancelled',origTradeID:'old'}),f('replacement',60,{orderId:'c',openClose:'close',tradeStatus:'corrected',origTradeID:'old'}),f('unknown-correction',30,{orderId:'ambiguous',openClose:'close',tradeStatus:'corrected'}),f('partial',20,{orderId:'ambiguous',openClose:'close'})];
        const result=stats(rows);
        expect(result.summary).toMatchObject({count:1,netPnl:60});
        expect(result.quality).toMatchObject({missingPnl:1,unresolvedCorrections:1,partial:true});
    });
    it('groups by last closing date, filters periods, and never merges different contracts of a multi-leg order',()=>{
        const rows=[f('a',50,{orderId:'split',openClose:'close',date:'2026-11-20'}),f('b',25,{orderId:'split',openClose:'close',date:'2026-12-01'}),f('c',-15,{orderId:'split',openClose:'close',date:'2026-12-02',conid:'2',asset:'OPT',symbol:'AAA PUT'}),f('d',100,{orderId:'different',openClose:'close',date:'2026-09-01'})];
        const result=stats(rows,{period:'1M',group:'month',detail:'2026-12'});
        expect(result.summary).toMatchObject({count:2,netPnl:60,wins:1,losses:1});
        expect(result.detail).toMatchObject({total:2,rows:expect.arrayContaining([expect.objectContaining({date:'2026-12-01',pnl:75,fills:2})])});
    });
    it('keeps unavailable ratios null and marks truncated records',()=>{
        const noLoss=stats([f('a',20,{orderId:'x',openClose:'close'})],{},true);
        expect(noLoss.summary).toMatchObject({winRate:100,payoff:null,profitFactor:null,netPnl:20});expect(noLoss.quality.partial).toBe(true);
        expect(stats([f('a',0)],{mode:'orders'}).summary).toMatchObject({count:0,netPnl:null,winRate:null,payoff:null,profitFactor:null,expectancy:null});
        const rows=Array.from({length:55},(_,i)=>f('id'+i,1,{orderId:'x'+i,openClose:'close'}));
        expect(stats(rows,{detail:'stocks',page:1}).detail).toMatchObject({total:55,page:1,rows:expect.any(Array)});
        expect(stats(rows,{detail:'stocks',page:1}).detail?.rows).toHaveLength(5);
        expect(stats(rows,{detail:'stocks',page:99}).detail?.page).toBe(1);
    });
    it('validates every filter before use',()=>{
        expect(parseTradeStatsQuery(new URLSearchParams('view=trade-stats&symbol=aaa&group=symbol&mode=orders'))).toMatchObject({symbol:'AAA',group:'symbol',period:'ALL',mode:'orders'});
        for(const q of ['period=bad','asset=bad','group=bad','mode=bad','page=-1','page=200','symbol=%00'])expect(parseTradeStatsQuery(new URLSearchParams('view=trade-stats&'+q))).toBeNull();
    });
});
