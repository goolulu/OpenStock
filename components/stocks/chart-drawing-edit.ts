import type {ChartTime} from '@/lib/chart-bars';
import type {DrawingPoint,ManualChartDrawing} from './chart-drawing-primitive';
import {isPositionDrawing,positivePosition} from './chart-position';

export type DrawingStyle={color:string;width:number;dash:'solid'|'dashed'|'dotted'};
export const validDrawingStyle=(v:unknown):v is DrawingStyle=>{
    if(!v||typeof v!=='object')return false;
    const x=v as Partial<DrawingStyle>;
    return typeof x.color==='string'&&/^#[0-9a-f]{6}$/i.test(x.color)&&typeof x.width==='number'&&Number.isFinite(x.width)&&x.width>=1&&x.width<=10&&['solid','dashed','dotted'].includes(x.dash??'');
};
export function editableStroke(d:ManualChartDrawing) {
    return d.type!=='volume_profile'&&d.type!=='note'&&!(d.type==='extended'&&(d.tool==='image'||d.coordinates==='screen'||isPositionDrawing(d)));
}
export function defaultDrawingStyle(d:ManualChartDrawing):DrawingStyle{
    if(d.type==='fibonacci')return {color:'#d7b67a',width:1,dash:'solid'};
    if(d.type==='highlighter')return {color:'#eac655',width:10,dash:'solid'};
    if(d.type==='price_zone')return {color:'#67dbc5',width:1,dash:'dashed'};
    if(d.type==='measure')return {color:'#67dbc5',width:2,dash:'dashed'};
    return {color:'#67dbc5',width:2,dash:'solid'};
}
type AnchorField={label:string;point:DrawingPoint;time:boolean};
export function editableAnchors(d:ManualChartDrawing):AnchorField[]{
    switch(d.type){
        case 'trend_line':case 'ray':case 'fibonacci':return [{label:'Start',point:d.start,time:true},{label:'End',point:d.end,time:true}];
        case 'horizontal_line':return [{label:'Level',point:{time:0,price:d.price},time:false}];
        case 'vertical_line': return [{label:'Time',point:{time:d.time,price:0},time:true}];
        case 'price_zone':return [{label:'Start / lower',point:{time:d.startTime,price:d.low},time:true},{label:'End / upper',point:{time:d.endTime,price:d.high},time:true}];
        case 'note':return [{label:'Anchor',point:d.point,time:true}];
        case 'extended':
            if(d.coordinates==='screen'||d.points.length>8||['image','priceRange','dateRange','datePriceRange'].includes(d.tool))return [];
            if(isPositionDrawing(d))return d.points.map((point,i)=>({label:['Entry','Target','Stop'][i],point,time:false}));
            return d.points.map((point,i)=>({label:'Point '+(i+1),point,time:true}));
        default:return [];
    }
}
export function editManualDrawing(d:ManualChartDrawing,style:DrawingStyle|undefined,anchors:DrawingPoint[],text?:string):ManualChartDrawing|undefined{
    const previous=editableAnchors(d);
    if(anchors.length!==previous.length||anchors.some((p,i)=>!Number.isFinite(p.price)||typeof p.time!==typeof previous[i].point.time))return;
    if(style&&(!editableStroke(d)||!validDrawingStyle(style)))return;
    let next:ManualChartDrawing=d;
    switch(d.type){
        case 'trend_line':case 'ray':case 'fibonacci':{
            const [start,end]=anchors;
            if(start.time===end.time&&start.price===end.price&&(start.barOffset??0)===(end.barOffset??0)||d.type==='fibonacci'&&start.price===end.price)return;
            if(d.type==='trend_line'&&start.time>end.time)return;
            next={...d,start,end};break;
        }
        case 'horizontal_line':next={...d,price:anchors[0].price};break;
        case 'vertical_line':next={...d,time:anchors[0].time};break;
        case 'price_zone':{
            const [a,b]=anchors;if(a.time>=b.time||a.price>=b.price)return;
            next={...d,startTime:a.time,endTime:b.time,low:a.price,high:b.price};break;
        }
        case 'note':next={...d,point:anchors[0],text:text??d.text};break;
        case 'extended':{
            if(isPositionDrawing(d)&&!positivePosition(d.tool,anchors[0].price,anchors[1].price,anchors[2].price))return;
            next={...d,...(anchors.length?{points:anchors}:{}),...(typeof d.text==='string'&&text!==undefined?{text}:{})};break;
        }
    }
    if(text!==undefined&&(!text.trim()||text.length>1000))return;
    return style?{...next,style}:next;
}
export function validAnchorTime(next:ChartTime,original:ChartTime,available:Set<ChartTime>){
    return next===original||available.has(next);
}
