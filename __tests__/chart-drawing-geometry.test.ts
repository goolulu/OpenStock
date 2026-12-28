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
            if (tool === 'regression' || tool === 'anchoredVwap' || tool === 'shortPosition' || tool === 'image') continue;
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

    it('places directional marks and a flag at their selected point', () => {
        const point = node(70,110);
        expect(hitMarks({x:87,y:140},render('arrowLeft',[point]))).toBe(true);
        expect(hitMarks({x:53,y:140},render('arrowRight',[point]))).toBe(true);
        expect(hitMarks({x:53,y:140},render('arrowLeft',[point]))).toBe(false);
        expect(hitMarks({x:70,y:122},render('flagMark',[point]))).toBe(true);
        expect(labels(render('anchoredNote',[point],'Private note'))).toEqual([]);
        expect(labels(render('anchoredText',[point],'Pinned text'))).toEqual(['Pinned text']);
    });

    it('letterboxes image annotations without distorting the image or swallowing clicks outside it', () => {
        const image = {src:'data:image/webp;base64,YQ==',width:100,height:50};
        const marks = geometry('image',[node(55,100),node(255,200)],800,400,priceY,format,'',image);
        expect(marks).toEqual([{kind:'image',point:{x:55,y:50},width:200,height:100,src:image.src}]);
        const portrait = geometry('image',[node(55,100),node(155,200)],800,400,priceY,format,'',image);
        expect(hitMarks({x:100,y:95},portrait)).toBe(true);
        expect(hitMarks({x:100,y:55},portrait)).toBe(false);
    });

    it('restores uploaded raster annotations but rejects URL, SVG and oversized data in storage', () => {
        const image = {src:'data:image/png;base64,YQ==',width:10,height:10};
        const annotation = {type:'extended',tool:'image',image,points:[{time:'2026-01-01',price:1},{time:'2026-01-02',price:2}]} as const;
        expect(parseSavedDrawings(JSON.stringify({v:1,drawings:{'1d':[annotation]}}))).toEqual({'1d':[annotation]});
        const srcs = ['https://example.com/image.png','data:image/svg+xml;base64,YQ==','data:image/png;base64,'+'A'.repeat(190000)];
        const invalid = srcs.map(src => ({...annotation,image:{...image,src}}));
        expect(parseSavedDrawings(JSON.stringify({v:1,drawings:{'1d':invalid}}))).toEqual({'1d':[]});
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

it('edits trend anchor and stroke deterministically while preserving the original drawing and storage compatibility',async()=>{
    const {editableAnchors,editManualDrawing,validAnchorTime}=await import('@/components/stocks/chart-drawing-edit');
    const original={type:'trend_line' as const,start:{time:'2026-01-02',price:100},end:{time:'2026-01-03',price:104}};
    const anchors=editableAnchors(original).map(a=>a.point);
    const style={color:'#ff0000',width:4,dash:'dashed' as const};
    const changed=editManualDrawing(original,style,[anchors[0],{time:'2026-01-05',price:108}]);
    expect(changed).toEqual({...original,end:{time:'2026-01-05',price:108},style});
    expect(original.end.price).toBe(104);
    expect(parseSavedDrawings(encodeSavedDrawings({'1d':[changed!]}))).toEqual({'1d':[changed]});
    expect(editManualDrawing(original,style,[anchors[1],anchors[0]])).toBeUndefined();
    expect(editManualDrawing(original,{...style,width:99},anchors)).toBeUndefined();
    expect(validAnchorTime('2026-01-05','2026-01-03',new Set(['2026-01-06']))).toBe(false);
    expect(validAnchorTime('2026-01-03','2026-01-03',new Set())).toBe(true);
});
