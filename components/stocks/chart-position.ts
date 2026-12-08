import type { DrawingPoint, ManualChartDrawing } from './chart-drawing-primitive';

export type PositionTool = 'longPosition' | 'shortPosition';
export type PositionHandle = 0 | 1 | 2;
export type PositionDrawing = Omit<Extract<ManualChartDrawing,{type:'extended'}>,'tool'|'points'> & {
    tool: PositionTool;
    points: [DrawingPoint,DrawingPoint,DrawingPoint];
};

export const isPositionTool = (tool:string): tool is PositionTool => tool === 'longPosition' || tool === 'shortPosition';
export const isPositionDrawing = (drawing:ManualChartDrawing): drawing is PositionDrawing =>
    drawing.type === 'extended' && isPositionTool(drawing.tool) && drawing.points.length===3;
const direction = (tool:PositionTool) => tool==='longPosition' ? 1 : -1;
export const positivePosition = (tool:PositionTool,entry:number,target:number,stop:number) =>
    [entry,target,stop].every(Number.isFinite) && (target-entry)*direction(tool)>0 && (entry-stop)*direction(tool)>0;

export function defaultPosition(tool:PositionTool, entry:DrawingPoint, endOffset:number, risk:number, minPrice=0): PositionDrawing | undefined {
    const d=direction(tool);
    // Keep a positive lower level even for very low prices (including log charts).
    const distance=Math.min(risk,(entry.price-minPrice)*(d===1 ? .98 : .49));
    const target=entry.price+2*d*distance, stop=entry.price-d*distance;
    if (!positivePosition(tool,entry.price,target,stop) || Math.min(target,stop)<=minPrice) return;
    const end={...entry,barOffset:(entry.barOffset ?? 0)+endOffset};
    return {type:'extended',tool,points:[entry,{...end,price:target},{...end,price:stop}]};
}

export function canAdjustPosition(drawing:PositionDrawing,handle:PositionHandle,price:number) {
    const prices=drawing.points.map((p,i)=>i===handle ? price : p.price);
    return positivePosition(drawing.tool,prices[0],prices[1],prices[2]);
}

export function adjustPosition(drawing:PositionDrawing,handle:PositionHandle,price:number):PositionDrawing {
    if (!canAdjustPosition(drawing,handle,price)) return drawing;
    const points:[DrawingPoint,DrawingPoint,DrawingPoint]=[...drawing.points];
    points[handle]={...points[handle],price};
    return {...drawing,points};
}

export function magneticPrice(
    options:{mode:'off'|'weak'|'strong'; y:number; levels:readonly number[]; priceToY:(level:number)=>number|null; accept?:(price:number)=>boolean},
) {
    const {mode,y,levels,priceToY,accept}=options;
    if (mode==='off') return;
    let best=mode==='weak' ? 11 : Infinity;
    let result:number|undefined;
    for (const price of levels) {
        if (!Number.isFinite(price) || (accept && !accept(price))) continue;
        const coordinate=priceToY(price);
        if (coordinate===null || !Number.isFinite(coordinate)) continue;
        const distance=Math.abs(coordinate-y);
        if (distance<best) { best=distance; result=price; }
    }
    return result;
}
