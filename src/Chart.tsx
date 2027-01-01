import {useEffect,useRef} from 'react'
import {createChart,CandlestickSeries,LineSeries,ColorType,type ISeriesPrimitive,type IPrimitivePaneView,type IPrimitivePaneRenderer,type SeriesAttachedParameter,type Time,type IChartApi,type ISeriesApi,type UTCTimestamp,type Logical} from 'lightweight-charts'
import {type Bar,type Drawing,type Shape,type Point,type Anchor,logicalIndex,hitTest,DAY,W,START} from './domain'
type Props={bars:Bar[];drawings:Drawing[];selected:string|null;onSelect:(x:string|null)=>void;onAnchor:(a:Anchor)=>void;tool:'select'|'level'|'line';style:'candles'|'line';context:boolean;week:number;weekStartAt?:number;priceDigits?:number;connected?:boolean;actualPaths?:{id:string;entry:Anchor;exit:Anchor;pnl:number}[]}
const colors={primary:'#657b8d',secondary:'#a0aebd',trend:'#5177ad',mentor:'#0d7e74',native:'#838e9d',draft:'#6758ad'}
class EvidencePrimitive implements ISeriesPrimitive<Time> {
 private a?:SeriesAttachedParameter<Time>; private shapes:Shape[]=[]; private props:Props; private host:HTMLElement
 constructor(props:Props,host:HTMLElement){this.props=props;this.host=host}
 attached(a:SeriesAttachedParameter<Time>){this.a=a}
 detached(){this.a=undefined}
 update(props:Props){this.props=props;this.a?.requestUpdate()}
 hits(p:Point){return hitTest(p,this.shapes,this.props.selected)}
 private project(a:Anchor):Point|null{
  if(!this.a)return null;let index=logicalIndex(this.props.bars,a.time);if(index===null){const endIndex=this.props.bars.findIndex(b=>b.end===a.time);if(endIndex>=0)index=endIndex+1;else return null}
  const x=this.a.chart.timeScale().logicalToCoordinate(index as Logical),y=this.a.series.priceToCoordinate(a.price);
  return x===null||y===null?null:{x,y}
 }
 private renderer: IPrimitivePaneRenderer={draw:(target)=>target.useMediaCoordinateSpace(({context:c,mediaSize:size})=>{
  if(!this.a)return;this.shapes=[];const w=size.width,h=size.height;
  c.save();c.beginPath();c.rect(0,0,w,h);c.clip();
  const line=(a:Point,b:Point,color:string,width=1,dash:number[]=[])=>{c.beginPath();c.strokeStyle=color;c.lineWidth=width;c.setLineDash(dash);c.moveTo(a.x,a.y);c.lineTo(b.x,b.y);c.stroke();c.setLineDash([])};
  const label=(s:string,p:Point,col:string)=>{c.font='11px system-ui';c.fillStyle='#ffffffdd';c.fillRect(p.x,p.y-12,c.measureText(s).width+8,15);c.fillStyle=col;c.fillText(s,p.x+4,p.y)}
  for(const b of this.props.bars){if((b.start-START)%DAY===0){const p=this.project({time:b.start,price:b.open});if(!p||p.x<0||p.x>w)continue;const weekly=(b.start-START)%W===0;line({x:p.x,y:0},{x:p.x,y:h},weekly?'#98a7b5':'#d9e2e8',weekly?1.7:1,[2,3])}}
  for(const trace of this.props.actualPaths??[]){const a=this.project(trace.entry),b=this.project(trace.exit);if(!a||!b)continue;const col=trace.pnl<0?'#b94761':'#167d76';line(a,b,col,1.6,[3,4]);for(const [p,up] of [[a,true],[b,false]] as const){c.beginPath();c.fillStyle=col;c.moveTo(p.x,p.y+(up?-5:5));c.lineTo(p.x-5,p.y+(up?4:-4));c.lineTo(p.x+5,p.y+(up?4:-4));c.closePath();c.fill()}label(trace.id,{x:b.x+3,y:b.y-4},col);}
  for(const d of this.props.drawings){
   const col=colors[d.layer],sel=d.id===this.props.selected,stroke=sel?'#087f76':col,editable=d.layer==='draft';
   if(d.kind==='level'){const y=this.a.series.priceToCoordinate(d.anchors[0].price);if(y===null)continue;const a={x:0,y},b={x:w,y};line(a,b,stroke,sel?2.2:1.2,d.layer==='secondary'?[5,4]:[]);label(this.props.connected?(d.label||d.id.slice(0,8)):d.id,{x:4,y:y-4},stroke);this.shapes.push({id:d.id,kind:'line',points:[a,b],editable:false});continue}
   const a=this.project(d.anchors[0]),b=this.project(d.anchors[1]);if(!a||!b)continue
   if(d.kind==='line'){line(a,b,stroke,sel?2.5:1.6,d.layer==='native'?[4,3]:[]);this.shapes.push({id:d.id,kind:'line',points:[a,b],editable});label(this.props.connected?(d.label||d.id.slice(0,8)):d.id,{x:a.x+5,y:a.y-5},stroke)}
   else if(d.sl!=null&&d.tp!=null){const sl=this.a.series.priceToCoordinate(d.sl),tp=this.a.series.priceToCoordinate(d.tp);if(sl===null||tp===null)continue;
    const l=Math.min(a.x,b.x),r=Math.max(a.x,b.x),width=r-l,t=Math.min(a.y,sl,tp),bt=Math.max(a.y,sl,tp)
    c.fillStyle='#bf56732a';c.fillRect(l,Math.min(a.y,sl),width,Math.abs(a.y-sl));c.fillStyle='#24947733';c.fillRect(l,Math.min(a.y,tp),width,Math.abs(a.y-tp));c.strokeStyle=stroke;c.lineWidth=sel?2:1.1;c.strokeRect(l,t,width,bt-t)
    line({x:l,y:a.y},{x:r,y:a.y},stroke,1.3);line({x:l,y:sl},{x:r,y:sl},'#b94761');line({x:l,y:tp},{x:r,y:tp},'#167d76');label(this.props.connected?(d.label||d.id.slice(0,8)):d.id,{x:l+3,y:t+14},stroke);if(this.props.connected&&sel){const digits=this.props.priceDigits??5;label('SL '+d.sl.toFixed(digits),{x:r+3,y:sl-3},'#b94761');label('Entry '+d.anchors[0].price.toFixed(digits),{x:r+3,y:a.y-3},stroke);label('TP '+d.tp.toFixed(digits),{x:r+3,y:tp-3},'#167d76')}
    this.shapes.push({id:d.id,kind:'box',points:[{x:l,y:t},{x:r,y:bt}],editable:false},{id:d.id,kind:'line',points:[{x:l,y:a.y},{x:r,y:a.y}]})
   }
   if(editable&&sel)for(const p of [a,b]){c.fillStyle='#ffffff';c.strokeStyle='#087f76';c.fillRect(p.x-4,p.y-4,8,8);c.strokeRect(p.x-4,p.y-4,8,8)}
  }
  c.restore();this.host.dataset.projection=JSON.stringify(this.shapes)
 })}
 private view:IPrimitivePaneView={zOrder:()=> 'top',renderer:()=>this.renderer}
 paneViews(){return [this.view]}
}
export function Chart(props:Props){
 const host=useRef<HTMLDivElement>(null), chart=useRef<IChartApi|null>(null), series=useRef<ISeriesApi<'Candlestick'>|ISeriesApi<'Line'>|null>(null), prim=useRef<EvidencePrimitive|null>(null), current=useRef(props)
 current.current=props;
 useEffect(()=>{const el=host.current!;const c=createChart(el,{autoSize:true,layout:{background:{type:ColorType.Solid,color:'#fff'},textColor:'#536578',attributionLogo:true,fontFamily:'system-ui'},rightPriceScale:{borderColor:'#d3dee6'},timeScale:{timeVisible:true,secondsVisible:false,borderColor:'#d3dee6',rightOffset:4,barSpacing:7},grid:{vertLines:{color:'#f0f4f6'},horzLines:{color:'#e9eef2'}},crosshair:{vertLine:{color:'#8899aa'},horzLine:{color:'#8899aa'}}})
 chart.current=c
 const precision=props.priceDigits??5,minMove=10**-precision;
 const s=props.style==='candles'?c.addSeries(CandlestickSeries,{upColor:'#fff',downColor:'#243342',borderUpColor:'#243342',borderDownColor:'#243342',wickUpColor:'#243342',wickDownColor:'#243342',priceFormat:{type:'price',precision,minMove}}):c.addSeries(LineSeries,{color:'#243342',lineWidth:1,priceFormat:{type:'price',precision,minMove}})
 series.current=s
 const p=new EvidencePrimitive(current.current,el);s.attachPrimitive(p);prim.current=p
 // Pointer-up selection is independent of the chart library's double-click suppression.
 // Pan/scroll gestures are not selection clicks; axes are excluded.
 let down:{x:number;y:number;id:number}|null=null
 const onDown=(e:PointerEvent)=>{if(e.button===0&&e.isPrimary)down={x:e.clientX,y:e.clientY,id:e.pointerId};else down=null}
 const onCancel=()=>{down=null}
 const onUp=(e:PointerEvent)=>{const start=down;down=null;if(!start||start.id!==e.pointerId||Math.hypot(e.clientX-start.x,e.clientY-start.y)>5)return;
 const rect=el.getBoundingClientRect(),point={x:e.clientX-rect.left,y:e.clientY-rect.top};
 if(point.x<0||point.y<0||point.x>=rect.width-c.priceScale('right').width()||point.y>=rect.height-c.timeScale().height())return;
 const prop=current.current;if(prop.tool==='select'){prop.onSelect(p.hits(point)[0]?.id??null);return}
 const t=c.timeScale().coordinateToTime(point.x),v=s.coordinateToPrice(point.y);if(typeof t==='number'&&v!==null)prop.onAnchor({time:t,price:+v.toFixed(prop.priceDigits??5)})}
 el.addEventListener('pointerdown',onDown,true);el.addEventListener('pointerup',onUp,true);el.addEventListener('pointercancel',onCancel,true)
 return()=>{el.removeEventListener('pointerdown',onDown,true);el.removeEventListener('pointerup',onUp,true);el.removeEventListener('pointercancel',onCancel,true);c.remove();chart.current=null;series.current=null;prim.current=null}
 },[props.style,props.priceDigits])
 useEffect(()=>{const s=series.current,c=chart.current;if(!s||!c)return
 if(props.style==='candles')(s as ISeriesApi<'Candlestick'>).setData(props.bars.map(b=>({time:b.start as UTCTimestamp,open:b.open,high:b.high,low:b.low,close:b.close})))
 else(s as ISeriesApi<'Line'>).setData(props.bars.map(b=>({time:b.start as UTCTimestamp,value:b.close})))
 if(props.bars.length){if(props.context)c.timeScale().fitContent();else{let first=props.bars.findIndex(b=>b.start>=(props.weekStartAt??START+props.week*W));if(first<0)first=Math.max(0,props.bars.length-120);c.timeScale().setVisibleLogicalRange({from:first-2,to:props.bars.length+3})}}
 },[props.bars,props.style,props.context,props.week,props.weekStartAt,props.priceDigits])
 useEffect(()=>prim.current?.update(props),[props])
 return <div className="chart" ref={host} data-testid="chart-host" aria-label={props.connected?"Historical price chart. Drawings can also be selected in the inspector.":"Synthetic price chart. Drawings can also be selected in the inspector."} />
}
