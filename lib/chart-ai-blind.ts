import {
    chartAiJointPrompt,checkedChartAiJoint,type ChartAiSnapshot,type ChartAiResult,
} from './chart-ai';
import type {ChartDrawing} from './chart-patterns';
import {addDays} from './backtest';

// Make the date axis opaque but preserve day gaps, and the price/volume axes
// scale-free. The true symbol, dates, currency, source and wall-clock timestamp
// are only held in the local frozen job, never sent to Codex.
export function blindChartAnalysis(a:ChartAiSnapshot,b:ChartAiSnapshot,asOf:string){
    const daily=a.timeframe==='1d'?a:b;
    if(daily.bars.at(-1)?.time!==asOf||a.bars.some(v=>v.time>asOf)||b.bars.some(v=>v.time>asOf))throw Error('chart_data_invalid');
    const reference=daily.bars.at(-1)!.close;
    const anchor='2000-01-03',offset=(Date.parse(anchor)-Date.parse(asOf))/86400000;
    const date=(d:string)=>addDays(d,offset);
    const price=(p:number)=>100*(p/reference);
    const reverseDate=(d:string)=>addDays(d,-offset);
    const exactPrices=new Map<number,number>();
    const barsVolume=daily.bars.map(v=>v.volume).filter((n):n is number=>typeof n==='number'&&n>0);
    const volumeRef=barsVolume.length?barsVolume.reduce((x,y)=>x+y,0)/barsVolume.length:0;
    const maskPrice=(p:number)=>{const masked=price(p);exactPrices.set(masked,p);return masked;};
    const mask=(s:ChartAiSnapshot):ChartAiSnapshot=>({
        symbol:'BLIND',timeframe:s.timeframe,source:'Anonymous indexed observations',currency:'USD',capturedAt:anchor+'T00:00:00.000Z',
        bars:s.bars.map(v=>({time:date(v.time),open:maskPrice(v.open),high:maskPrice(v.high),low:maskPrice(v.low),close:maskPrice(v.close),
            ...(volumeRef&&v.volume!==undefined?{volume:v.volume/volumeRef}:{})})),
    });
    const am=mask(a),bm=mask(b);
    const realPrice=(p:number)=>exactPrices.get(p)??(p/100)*reference;
    const p=(v:number|null)=>v===null?null:realPrice(v);
    const drawing=(d:ChartDrawing):ChartDrawing=>d.type==='trend_line'?{...d,start:{time:reverseDate(d.start.time),price:realPrice(d.start.price)},end:{time:reverseDate(d.end.time),price:realPrice(d.end.price)}}:
        d.type==='price_zone'?{...d,startTime:reverseDate(d.startTime),endTime:reverseDate(d.endTime),low:realPrice(d.low),high:realPrice(d.high)}:{...d,startTime:reverseDate(d.startTime),endTime:reverseDate(d.endTime)};
    const unmask=(r:ChartAiResult):ChartAiResult=>({...r,
        pattern:r.pattern?{...r.pattern,drawings:r.pattern.drawings.map(drawing)}:null,
        keyLevels:r.keyLevels?.map(l=>({...l,low:realPrice(l.low),high:realPrice(l.high)})),
        signal:r.signal?{...r.signal,entryPrice:p(r.signal.entryPrice),stopLoss:p(r.signal.stopLoss),takeProfit:p(r.signal.takeProfit)}:null,
    });
    return {
        prompt:'盲测历史技术研究。所有价格都是最后日线收盘=100的匿名指数，USD仅为结构占位，不是真实币种；成交量以观测日线平均成交量为单位，日期为匿名平移锚点，不是真实日期。不要试图识别标的、日期或查询外部信息，不使用训练记忆补充数据。结构化字段必须使用给定匿名日期、指数价格（不做美元换算）。文字 summary、reason、note、rationale 仅叙述相对走势和条件，不复述匿名日期、价格数字或币种；百分比可以使用。截止日线已收盘，最后周线可能是部分周。'+chartAiJointPrompt(am,bm),
        decode(raw:unknown){
            // Validate on the anonymous axis first; unsupported geometry never
            // reaches the inverse transform. Validate again against real bars.
            const masked=checkedChartAiJoint(am,bm,raw);
            const primary=unmask(masked.result),companion=unmask(masked.companionResult);
            const decoded=checkedChartAiJoint(a,b,{daily:a.timeframe==='1d'?primary:companion,weekly:a.timeframe==='1w'?primary:companion,combinedSummary:masked.combinedSummary});
            return {...decoded,validationWarnings:[...masked.validationWarnings,...decoded.validationWarnings],companionValidationWarnings:[...masked.companionValidationWarnings,...decoded.companionValidationWarnings]};
        },
    };
}
