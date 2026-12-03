import { describe, expect, it } from 'vitest';
import { geometry, hitMarks, type Mark } from '@/components/stocks/chart-drawing-geometry';
import { anchoredVwapPath, regressionPaths } from '@/components/stocks/chart-drawing-data';
import { encodeSavedDrawings, parseSavedDrawings } from '@/components/stocks/chart-drawing-storage';
import { extendedTools, textTools, type ExtendedTool } from '@/components/stocks/chart-drawing-tools';

const node = (x: number,price: number) => ({x,y:250-price,price});
const format = (p: number) => p.toFixed(2);
const priceY = (p: number) => 250-p;
const render = (tool: ExtendedTool, points: ReturnType<typeof node>[], text?: string) =>
    geometry(tool,points,800,400,priceY,format,text);
const labels = (marks: Mark[]) => marks.flatMap(mark => mark.kind === 'label' ? mark.text : []);

describe('native chart drawing tools', () => {
    it('projects Fibonacci extension levels from the third price', () => {
        const marks = render('fibExtension',[node(60,100),node(160,120),node(240,105)]);
        expect(labels(marks)).toContain('1.618 · 137.36');
        expect(labels(marks)).toContain('0 · 105.00');
    });

    it('keeps parallel channel boundaries the same distance apart', () => {
        const marks=render('parallelChannel',[node(40,100),node(140,130),node(90,130)]);
        expect(marks[0]).toEqual({kind:'line',points:[node(40,100),node(140,130),{x:140,y:105},{x:40,y:135}],closed:true,tint:'up'});
    });

    it('separates target and stop, with real reward/risk and direction validation', () => {
        expect(labels(render('longPosition',[node(10,100),node(70,125),node(70,95)]))).toContain('R/R 5.00');
        expect(labels(render('shortPosition',[node(10,100),node(70,85),node(70,105)]))).toContain('R/R 3.00');
        expect(render('shortPosition',[node(10,100),node(70,125),node(70,95)])).toEqual([]);
    });

    it('numbers Elliott impulse points and annotates an ABCD ratio', () => {
        expect(labels(render('elliottImpulse',[0,1,2,3,4,5].map(i=>node(i*20,100+i%2*10))))).toEqual(['0','1','2','3','4','5']);
        expect(labels(render('abcd',[node(30,100),node(60,120),node(90,110),node(120,135)]))).toContain('0.500');
    });

    it('only erases within line tolerance and on the painted side of a ray', () => {
        const marks=render('horizontalRay',[node(100,130)]);
        expect(hitMarks({x:300,y:123},marks)).toBe(true);
        expect(hitMarks({x:70,y:120},marks)).toBe(false);
        expect(hitMarks({x:300,y:137},marks)).toBe(false);
    });

    it('emits drawable geometry for all non-data tools in the catalog', () => {
        const points=[node(30,100),node(77,130),node(145,90),node(180,150),node(240,112),node(275,105),node(300,114)];
        for (const [tool,count] of Object.entries(extendedTools) as [ExtendedTool,number][]) {
            if (tool === 'regression' || tool === 'anchoredVwap' || tool === 'shortPosition') continue;
            const text = textTools.has(tool) || tool === 'sticker' ? 'Chart note' : '';
            expect(render(tool,points.slice(0,count),text).length,tool).toBeGreaterThan(0);
        }
    });

    it('restores valid native drawings but rejects invalid cached tool data', () => {
        const data = encodeSavedDrawings({'1d':[{type:'horizontal_line',price:103}]});
        expect(parseSavedDrawings(data)).toEqual({'1d':[{type:'horizontal_line',price:103}]});
        expect(parseSavedDrawings('{"v":1,"drawings":{"1d":[{"type":"extended","tool":"nonexistent","points":[]}]}}')).toEqual({'1d':[]});
        expect(parseSavedDrawings('invalid')).toBeUndefined();
    });

    it('weights anchored VWAP by reported volume and recomputes regression bands', () => {
        const bars=[{time:'2025-01-01',open:10,high:12,low:8,close:10,volume:1},
            {time:'2025-01-02',open:10,high:22,low:18,close:20,volume:3},
            {time:'2025-01-03',open:20,high:33,low:27,close:30}];
        expect(anchoredVwapPath(bars).map(p=>p.price)).toEqual([10,17.5,17.5]);
        expect(regressionPaths(bars)[0].map(p=>p.price)).toEqual([10,30]);
        expect(regressionPaths(bars)[1]).toEqual(regressionPaths(bars)[2]);
    });
});
