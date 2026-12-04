import { describe, expect, it } from 'vitest';
import { defaultPosition, adjustPosition, canAdjustPosition, magneticPrice } from '@/components/stocks/chart-position';
import { geometry, positionHandles } from '@/components/stocks/chart-drawing-geometry';

const entry={time:'2026-12-04',price:100,barOffset:.2};
describe('native long/short position controls',()=>{
    it('creates a valid three-level drawing immediately for both directions',()=>{
        const long=defaultPosition('longPosition',entry,10,4)!;
        const short=defaultPosition('shortPosition',entry,-10,4)!;
        expect(long.points.map(p=>p.price)).toEqual([100,108,96]);
        expect(short.points.map(p=>p.price)).toEqual([100,92,104]);
        expect(long.points[1].barOffset).toBeCloseTo(10.2);
        expect(short.points[1].barOffset).toBeCloseTo(-9.8);
        expect(defaultPosition('shortPosition',{...entry,price:.01},8,100)!.points[1].price).toBeGreaterThan(0);
    });
    it('keeps level anchors unchanged when adjusting price and prevents crossed levels',()=>{
        const long=defaultPosition('longPosition',entry,10,4)!;
        expect(adjustPosition(long,1,112).points[1]).toEqual({...long.points[1],price:112});
        expect(adjustPosition(long,2,100)).toBe(long);
        expect(adjustPosition(long,0,110)).toBe(long);
        expect(adjustPosition(long,0,101).points[0].price).toBe(101);
    });
    it('gives weak magnet a pixel threshold, strong magnet the closest allowed price, and off no effect',()=>{
        const drawing=defaultPosition('longPosition',entry,10,4)!;
        const priceToY=(v:number)=>500-v*3;
        const base={y:priceToY(99), levels:[85,100,101,106],priceToY, accept:(p:number)=>canAdjustPosition(drawing,1,p)};
        expect(magneticPrice({...base,mode:'off'})).toBeUndefined();
        expect(magneticPrice({...base,mode:'strong'})).toBe(101);
        expect(magneticPrice({...base,mode:'weak',y:priceToY(92)})).toBeUndefined();
        expect(magneticPrice({...base,mode:'strong',y:priceToY(92)})).toBe(101);
        expect(magneticPrice({...base,mode:'strong',levels:[80,95,100]})).toBeUndefined();
    });
    it('opens left near the right edge and places short target and stop labels on the correct levels',()=>{
        const a={x:400,y:100,price:100}, b={x:300,y:130,price:90}, c={x:300,y:70,price:110};
        expect(positionHandles(a,b,c)).toEqual([a,{x:300,y:130},{x:300,y:70}]);
        const marks=geometry('shortPosition',[a,b,c],420,200,()=>0,String);
        expect(marks.find(m=>m.kind==='label' && m.text==='Target 90')).toMatchObject({point:{x:300,y:130}});
        expect(marks.find(m=>m.kind==='label' && m.text==='Stop 110')).toMatchObject({point:{x:300,y:70}});
    });
});
