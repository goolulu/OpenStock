import { patternLabels, type ExtendedTool } from './chart-drawing-tools';
import { isPositionTool, positivePosition } from './chart-position';

import type { DrawingImage } from './chart-drawing-image';

export type Pixel = { x: number; y: number };
type Node = Pixel & { price: number };
export function positionHandles(a:Pixel,b:Pixel,c:Pixel):[Pixel,Pixel,Pixel] {
    // Preserve the chosen side; near the chart's right edge a new box opens to the left.
    const edge = Math.abs(b.x-a.x)>=Math.abs(c.x-a.x) ? b.x : c.x;
    const end=a.x+Math.sign(edge-a.x || 1)*Math.max(8,Math.abs(edge-a.x));
    return [a,{x:end,y:b.y},{x:end,y:c.y}];
}
export type Mark =
    | { kind: 'line'; points: Pixel[]; closed?: boolean; tint?: 'up' | 'down'; dashed?: boolean; wide?: boolean }
    | { kind: 'ellipse'; center: Pixel; rx: number; ry: number; from?: number; to?: number }
    | { kind: 'label'; point: Pixel; text: string; plain?: boolean }
    | { kind: 'image'; point: Pixel; width: number; height: number; src: string };

const fib = [0, .236, .382, .5, .618, .786, 1];
const periods = [0, 1, 2, 3, 5, 8, 13, 21, 34];
const mix = (a: Pixel, b: Pixel, t: number): Pixel => ({ x: a.x + (b.x-a.x)*t, y: a.y + (b.y-a.y)*t });
const add = (a: Pixel, x: number, y: number): Pixel => ({ x: a.x + x, y: a.y + y });
const clamp = (x: number, min: number, max: number) => Math.max(min, Math.min(max, x));

export function geometry(
    tool: ExtendedTool, nodes: Node[], width: number, height: number, priceY: (n: number) => number | null,
    format: (n: number) => string, text = '', image?: DrawingImage,
): Mark[] {
    const [a, b, c, d] = nodes;
    if (!a) return [];
    const marks: Mark[] = [];
    const line = (points: Pixel[], opts?: Omit<Extract<Mark, { kind: 'line' }>, 'kind' | 'points'>) => {
        if (points.length > 1) marks.push({ kind: 'line', points, ...opts });
    };
    const label = (point: Pixel, value: string, plain = false) => { if (value) marks.push({ kind: 'label', point, text: value, plain }); };
    const rect = (left: number, right: number, top: number, bottom: number, tint?: 'up' | 'down') =>
        line([{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom }], { closed: true, tint });
    const level = (value: number, from: number, to: number, prefix: string) => {
        const y = priceY(value);
        if (y !== null && Number.isFinite(y)) {
            line([{x:from,y},{x:to,y}]);
            label({ x: Math.min(from,to) + 4, y: y-4 }, prefix + format(value), true);
        }
    };
    const vertical = (x: number) => line([{ x, y: 0 }, { x, y: height }], { dashed: true });
    const ray = (start: Pixel, end: Pixel, both = false) => {
        const dx = end.x - start.x, dy = end.y - start.y;
        if (dx === 0) {
            if (dy !== 0) line([both ? { x:start.x, y:dy > 0 ? 0 : height } : start, { x:start.x, y:dy > 0 ? height : 0 }]);
        } else {
            const edge = (x: number) => ({ x, y: start.y + (x-start.x)*dy/dx });
            line([both ? edge(dx > 0 ? 0 : width) : start, edge(dx > 0 ? width : 0)]);
        }
    };
    const arrow = (start: Pixel, end: Pixel, wide = false) => {
        line([start, end], { wide });
        const angle = Math.atan2(end.y - start.y, end.x - start.x), len = wide ? 15 : 10;
        const wing = (t: number) => add(end, -len*Math.cos(t), -len*Math.sin(t));
        line([wing(angle - .5), end, wing(angle + .5)], { closed: wide });
    };
    if (tool === 'horizontalRay' || tool === 'crossLine') {
        line([tool === 'crossLine' ? { x: 0, y: a.y } : a, { x: width, y: a.y }]);
        if (tool === 'crossLine') vertical(a.x);
        return marks;
    }
    if (tool === 'arrowUp' || tool === 'arrowDown') {
        const direction = tool === 'arrowUp' ? 1 : -1;
        arrow(add(a,0,24*direction), a, true);
        return marks;
    }
    if (tool === 'arrowLeft' || tool === 'arrowRight') {
        arrow(add(a,tool === 'arrowLeft' ? 22 : -22,0),a,true);
        return marks;
    }
    if (tool === 'flagMark') {
        line([a,add(a,0,-23)]);
        line([add(a,0,-23),add(a,17,-23),add(a,13,-17),add(a,17,-11),add(a,0,-11)],{closed:true,tint:'up'});
        return marks;
    }
    if (tool === 'anchoredNote') {
        line([add(a,0,-11),add(a,7,-11),add(a,7,-4),add(a,0,2),add(a,-7,-4),add(a,-7,-11)],{closed:true,tint:'up'});
        return marks;
    }
    if (tool === 'image') {
        if (!b || !image) return marks;
        const w = Math.abs(b.x-a.x), h = Math.abs(b.y-a.y);
        const ratio = Math.min(w/image.width,h/image.height);
        if (ratio > 0) marks.push({kind:'image',point:{
            x:Math.min(a.x,b.x)+(w-image.width*ratio)/2,
            y:Math.min(a.y,b.y)+(h-image.height*ratio)/2,
        },width:image.width*ratio,height:image.height*ratio,src:image.src});
        return marks;
    }
    if (tool === 'priceLabel' || tool === 'priceNote') {
        label(a, [format(a.price), text].filter(Boolean).join(' · '));
        return marks;
    }
    if (tool === 'sticker' || tool === 'text' || tool === 'anchoredText') { label(a,text,true); return marks; }
    if (['pin','callout','comment','signpost','table'].includes(tool)) {
        if (tool === 'table') {
            const rows = text.split(';').map(row => row.split('|'));
            const cellWidth = Math.min(128, Math.max(60, ...rows.flat().map(value => Math.min(value.length * 7 + 12, 128))));
            rows.forEach((row,i) => row.forEach((value,j) => {
                const x = a.x + j*cellWidth, y = a.y + i*22;
                rect(x,x+cellWidth,y,y+22,'up');
                label({x:x+4,y:y+15},value.slice(0,16),true);
            }));
        } else {
            const end = add(a, tool === 'signpost' ? 0 : 19, -20);
            line([a,end], { dashed: tool === 'comment' });
            label(add(end,0,20),tool === 'pin' ? '● ' + text : text);
        }
        return marks;
    }
    const labels = patternLabels[tool];
    if (labels) {
        line(nodes, { closed: nodes.length >= labels.length && ['xabcd','cypher','trianglePattern'].includes(tool) });
        if (tool === 'headShoulders' && nodes.length >= 5) line([nodes[2],nodes[4]], { dashed: true });
        if (['abcd','xabcd','cypher'].includes(tool)) {
            for (let i = 2; i < nodes.length; i++) {
                const p = nodes[i-2], q = nodes[i-1], r = nodes[i];
                const range = Math.abs(q.price-p.price);
                if (range > 0) label(mix(q,r,.5), (Math.abs(r.price-q.price)/range).toFixed(3));
            }
        }
        nodes.forEach((p,i) => label(add(p,4,-6),labels[i] ?? '',true));
        return marks;
    }
    if (!b) return marks;
    const left = Math.min(a.x,b.x), right = Math.max(a.x,b.x), top = Math.min(a.y,b.y), bottom = Math.max(a.y,b.y);
    const dx = b.x-a.x, dy = b.y-a.y;
    if (tool === 'extendedLine') ray(a,b,true);
    else if (tool === 'infoLine' || tool === 'trendAngle' || tool === 'forecastLine') {
        line([a,b], { dashed: tool === 'forecastLine' });
        const change = b.price-a.price;
        const angle = Math.atan2(-dy, Math.abs(dx))*180/Math.PI;
        const percent = a.price !== 0 ? (change/a.price*100).toFixed(2) + '%' : '—';
        if (tool === 'trendAngle') {
            line([a,{ x:b.x,y:a.y }], { dashed: true });
            const start = dx >= 0 ? 0 : Math.PI;
            const end = Math.atan2(dy,dx);
            const sweep = Math.atan2(Math.sin(end-start),Math.cos(end-start));
            line(Array.from({length:17},(_,i) => add(a,24*Math.cos(start+sweep*i/16),24*Math.sin(start+sweep*i/16))));
        }
        label(b,tool === 'trendAngle' ? angle.toFixed(1)+'°' : `${format(change)} (${percent})`);
    } else if (tool === 'parallelChannel' || tool === 'flatChannel' || tool === 'disjointChannel' || tool === 'rotatedRectangle') {
        if (!c) return [{kind:'line',points:[a,b]}];
        let offsetX = 0, offsetY = c.y-(dx ? a.y+(c.x-a.x)*dy/dx : a.y);
        if (tool === 'disjointChannel') { offsetX = c.x-a.x; offsetY = c.y-a.y; }
        if (tool === 'rotatedRectangle') {
            const len = Math.hypot(dx,dy);
            if (!len) return [];
            const normal = ((c.y-a.y)*dx-(c.x-a.x)*dy)/len;
            offsetX = -dy/len*normal; offsetY = dx/len*normal;
        }
        const p = tool === 'flatChannel' ? { x:a.x,y:c.y } : add(a,offsetX,offsetY);
        const q = tool === 'flatChannel' ? { x:b.x,y:c.y } : add(b,offsetX,offsetY);
        line([a,b,q,p], { closed: true, tint: 'up' });
        if (tool !== 'rotatedRectangle') line([mix(a,p,.5),mix(b,q,.5)], { dashed: true });
    } else if (['pitchfork','insidePitchfork','schiffPitchfork','modifiedSchiff'].includes(tool)) {
        if (!c) return [{kind:'line',points:[a,b]}];
        const origin = tool === 'modifiedSchiff' ? mix(a,b,.5)
            : tool === 'schiffPitchfork' ? {x:a.x,y:(a.y+b.y)/2} : tool === 'insidePitchfork' ? mix(a,c,.5) : a;
        const midpoint = mix(b,c,.5);
        ray(origin,midpoint);
        for (const p of [b,c]) ray(p,add(p,midpoint.x-origin.x,midpoint.y-origin.y));
        line([b,c],{dashed:true});
    } else if (tool === 'fibExtension') {
        if (!c) return [{kind:'line',points:[a,b]}];
        line([a,b,c], { dashed:true });
        for (const ratio of [...fib,1.272,1.618,2,2.618,3.618,4.236]) level(c.price+(b.price-a.price)*ratio,c.x,width,ratio+' · ');
    } else if (tool === 'fibChannel') {
        if (!c) return [{kind:'line',points:[a,b]}];
        const offset = c.y-(dx ? a.y+(c.x-a.x)*dy/dx : a.y);
        for (const f of [...fib,1.618,2.618]) {
            const p = add(a,0,offset*f), q = add(b,0,offset*f);
            ray(p,q);
            label(add(q,3,-4),String(f),true);
        }
    } else if (tool === 'fibTime' || tool === 'trendFibTime') {
        const origin = tool === 'trendFibTime' ? c : a;
        if (!origin) return [{kind:'line',points:[a,b]}];
        for (const n of periods) {
            const x = origin.x + n*dx;
            if (x >= 0 && x <= width) { vertical(x); label({x:x+4,y:14},String(n),true); }
        }
    } else if (tool === 'fibFan' || tool === 'gannFan') {
        const ratios = tool === 'fibFan' ? [.236,.382,.5,.618,.786,1] : [.125,.25,.333,.5,1,2,3,4,8];
        for (const ratio of ratios) {
            const end = add(a,dx,dy*ratio);
            ray(a,end);
            label(end,ratio.toFixed(3).replace(/0+$/,'').replace(/\.$/,''),true);
        }
    } else if (tool === 'fibCircles' || tool === 'fibArcs') {
        for (const ratio of fib.slice(1)) {
            const r = Math.hypot(dx,dy)*ratio;
            marks.push({kind:'ellipse',center: tool === 'fibArcs' ? b : a,rx:r,ry:r,
                ...(tool === 'fibArcs' ? {from:dy<0 ? 0 : Math.PI,to:dy<0 ? Math.PI : Math.PI*2} : {})});
        }
    } else if (tool === 'fibSpiral') {
        const rad = Math.hypot(dx,dy), heading = Math.atan2(dy,dx), phi = (1+Math.sqrt(5))/2;
        line(Array.from({length:271},(_,i) => {
            const t = (i-90)*Math.PI/90;
            const r = rad*phi**(t/(Math.PI/2));
            return add(a,r*Math.cos(heading+t),r*Math.sin(heading+t));
        }));
    } else if (tool === 'fibWedge' || tool === 'sector') {
        if (!c) return [{kind:'line',points:[a,b]}];
        const start = Math.atan2(dy,dx), end = Math.atan2(c.y-a.y,c.x-a.x);
        const sweep = Math.atan2(Math.sin(end-start),Math.cos(end-start));
        const radius = Math.hypot(dx,dy);
        const arc = (f:number) => Array.from({length:41},(_,i) =>
            add(a,radius*f*Math.cos(start+i*sweep/40),radius*f*Math.sin(start+i*sweep/40)));
        if (tool === 'sector') line([a,...arc(1)],{closed:true,tint:'up'});
        else {
            line([b,a,arc(1).at(-1)!]);
            for (const ratio of fib.slice(1)) line(arc(ratio));
        }
    } else if (tool === 'pitchfan') {
        if (!c) return [{kind:'line',points:[a,b]}];
        line([b,c],{dashed:true});
        for (const f of fib) ray(a,mix(b,c,f));
    } else if (tool === 'ghostFeed') {
        nodes.forEach((node,i) => {
            const open = nodes[i-1]?.y ?? node.y;
            const size = Math.max(4,Math.min(15,Math.abs(node.y-open)*.2));
            line([{x:node.x,y:Math.min(open,node.y)-size},{x:node.x,y:Math.max(open,node.y)+size}],{dashed:true});
            rect(node.x-4,node.x+4,Math.min(open,node.y),Math.max(open,node.y)+1,node.y <= open ? 'up' : 'down');
        });
    } else if (tool === 'gannBox' || tool === 'gannSquare' || tool === 'gannSquareFixed') {
        const sy = tool === 'gannSquareFixed' ? Math.sign(dy || 1)*Math.abs(dx) : dy;
        const end = add(a,dx,sy);
        rect(left,right,Math.min(a.y,end.y),Math.max(a.y,end.y),'up');
        for (const f of [.25,.5,.75]) {
            line([add(a,dx*f,0),add(a,dx*f,sy)],{dashed:true});
            line([add(a,0,sy*f),add(a,dx,sy*f)],{dashed:true});
            if (tool !== 'gannBox') {
                line([a,add(a,dx*f,sy)]); line([a,add(a,dx,sy*f)]);
                line(Array.from({length:33},(_,i) => add(a,dx*f*Math.cos(i*Math.PI/64),sy*f*Math.sin(i*Math.PI/64))));
            }
        }
        line([a,end]); line([{x:a.x,y:end.y},{x:end.x,y:a.y}]);
    } else if (tool === 'cyclicLines' || tool === 'timeCycles' || tool === 'sineLine') {
        const span = Math.abs(dx);
        if (span < 2) return [];
        if (tool === 'cyclicLines') {
            for (let x = left % span; x < width; x += span) vertical(x);
        } else if (tool === 'timeCycles') {
            for (let x=left % span; x<width; x+=span) marks.push({kind:'ellipse',center:{x:x+span/2,y:a.y},rx:span/2,ry:Math.max(8,Math.abs(dy)),from:Math.PI,to:Math.PI*2});
        } else {
            const n = Math.min(4096,Math.ceil(width/2)+1);
            const mid = (a.y+b.y)/2;
            line(Array.from({length:n},(_,i) => {
                const x = i*width/(n-1);
                return {x,y:mid+(a.y-mid)*Math.cos(Math.PI*(x-a.x)/span)};
            }));
        }
    } else if (isPositionTool(tool)) {
        if (!c) return [{kind:'line',points:[a,b]}];
        if (!positivePosition(tool,a.price,b.price,c.price)) return [];
        const [,target,stop]=positionHandles(a,b,c);
        const edge=target.x, left=Math.min(a.x,edge), right=Math.max(a.x,edge);
        rect(left,right,a.y,b.y,'up'); rect(left,right,a.y,c.y,'down');
        label({x:left,y:b.y}, 'Target ' + format(b.price));
        label({x:left,y:c.y}, 'Stop ' + format(c.price));
        label({x:left,y:a.y}, 'R/R ' + (Math.abs(b.price-a.price)/Math.abs(a.price-c.price)).toFixed(2));
    } else if (tool === 'priceRange' || tool === 'dateRange' || tool === 'datePriceRange') {
        rect(left,right,tool === 'dateRange' ? 0 : top,tool === 'dateRange' ? height : bottom,'up');
        label({x:left,y:top},text);
    } else if (tool === 'arrow' || tool === 'arrowMarker') arrow(a,b,tool === 'arrowMarker');
    else if (tool === 'circle' || tool === 'ellipse') {
        const circle = tool === 'circle', radius = Math.hypot(dx,dy);
        marks.push({kind:'ellipse',center:circle ? a : mix(a,b,.5),rx:circle ? radius : Math.abs(dx)/2,ry:circle ? radius : Math.abs(dy)/2});
    } else if (tool === 'triangle') line(nodes,{closed:!!c,tint:c ? 'up' : undefined});
    else if (tool === 'arc' && c) {
        // Circumcircle through the three clicked points; choose the arc that includes the middle one.
        const ux = b.x-a.x, uy = b.y-a.y, vx = c.x-a.x, vy = c.y-a.y;
        const det = 2*(ux*vy-uy*vx);
        if (Math.abs(det) < .001) line(nodes);
        else {
            const u = ux*ux+uy*uy, v = vx*vx+vy*vy;
            const center = add(a,(u*vy-v*uy)/det,(ux*v-vx*u)/det);
            const r = Math.hypot(a.x-center.x,a.y-center.y);
            if (r > 1e5) line(nodes);
            else {
                const angle = (p:Pixel) => Math.atan2(p.y-center.y,p.x-center.x);
                const norm = (t:number) => (t+Math.PI*2)%(Math.PI*2);
                const start = angle(a), middle = norm(angle(b)-start), end = norm(angle(c)-start);
                marks.push({kind:'ellipse',center,rx:r,ry:r,from:middle <= end ? start : start+end,to:middle <= end ? start+end : start+Math.PI*2});
            }
        }
    } else if ((tool === 'curve' || tool === 'doubleCurve') && c) {
        line(Array.from({length:41},(_,i) => {
            const t = i/40;
            return d ? mix(mix(mix(a,b,t),mix(b,c,t),t),mix(mix(b,c,t),mix(c,d,t),t),t) : mix(mix(a,b,t),mix(b,c,t),t);
        }));
    } else line(nodes,{closed:tool === 'polyline' && nodes.length > 2,tint:tool === 'polyline' && nodes.length > 2 ? 'up' : undefined});
    return marks;
}

export function distanceToSegment(p: Pixel, a: Pixel, b: Pixel) {
    const dx = b.x-a.x, dy = b.y-a.y;
    const t = dx || dy ? clamp(((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy),0,1) : 0;
    const closest = mix(a,b,t);
    return Math.hypot(p.x-closest.x,p.y-closest.y);
}

export function hitMarks(p: Pixel, marks: Mark[], tolerance = 7) {
    return marks.some(mark => {
        if (mark.kind === 'image') return p.x >= mark.point.x && p.x <= mark.point.x+mark.width
            && p.y >= mark.point.y && p.y <= mark.point.y+mark.height;
        if (mark.kind === 'label') {
            const x = p.x-mark.point.x, y = p.y-mark.point.y;
            return x >= -tolerance && x <= Math.min(180,mark.text.length*7)+tolerance && y >= -24 && y <= tolerance;
        }
        if (mark.kind === 'ellipse') {
            if (mark.rx < .01 || mark.ry < .01) return false;
            const dx = (p.x-mark.center.x)/mark.rx, dy = (p.y-mark.center.y)/mark.ry;
            if (Math.abs(Math.hypot(dx,dy)-1)*Math.min(mark.rx,mark.ry) > tolerance) return false;
            if (mark.from === undefined || mark.to === undefined) return true;
            const offset = ((Math.atan2(dy,dx)-mark.from)%(2*Math.PI)+2*Math.PI)%(2*Math.PI);
            return offset <= mark.to-mark.from;
        }
        return mark.points.some((a,i) => {
            const b = mark.points[i+1] ?? (mark.closed ? mark.points[0] : undefined);
            return b && distanceToSegment(p,a,b) <= tolerance;
        });
    });
}
