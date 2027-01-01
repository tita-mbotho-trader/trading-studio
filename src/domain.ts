export type Bar={start:number;end:number;knownAt:number|null;open:number;high:number;low:number;close:number;quality:'complete'|'partial'}
export type Anchor={time:number;price:number}
export type Drawing={id:string;label?:string;run:string;week:number;layer:'primary'|'secondary'|'trend'|'mentor'|'native'|'draft';kind:'level'|'line'|'position';anchors:Anchor[];sl?:number;tp?:number;availableAt:number|null;retrospective:boolean}
export type Trade={id:string;run:string;week:number;side:'BUY'|'SELL';entry:Anchor;exit:Anchor;pnl:string}
export const H=3600, DAY=24*H, W=7*DAY
export const START=Date.UTC(2026,0,5)/1000, RUN='synthetic-run-1', RUN2='synthetic-run-2'
export const weekStart=(week:number)=>START+week*W
export const weeks=[3,4]
export const sourceBars:Bar[]=Array.from({length:5*5*24},(_,i)=>{
 const day=Math.floor(i/24),time=START+(Math.floor(day/5)*7+day%5)*DAY+i%24*H
 const open=+(1.109+Math.sin(i/19)*.0022+Math.sin(i/4)*.0004).toFixed(5)
 const close=+(1.109+Math.sin((i+1)/19)*.0022+Math.sin((i+1)/4)*.0004).toFixed(5)
 return {start:time,end:time+H,knownAt:time+H,open,close,high:+(Math.max(open,close)+.00028).toFixed(5),low:+(Math.min(open,close)-.00025).toFixed(5),quality:'complete' as const}
})
const t0=weekStart(3)
export const trades:Trade[]=[
 {id:'T01',run:RUN,week:3,side:'BUY',entry:{time:t0+12*H,price:1.1079},exit:{time:t0+27*H,price:1.1102},pnl:'22.50'},
 {id:'T02',run:RUN,week:3,side:'SELL',entry:{time:t0+65*H,price:1.1108},exit:{time:t0+77*H,price:1.1120},pnl:'-12.00'},
 {id:'T03',run:RUN,week:4,side:'BUY',entry:{time:weekStart(4)+25*H,price:1.1078},exit:{time:weekStart(4)+40*H,price:1.1100},pnl:'20.00'}
]
const mk=(id:string,layer:Drawing['layer'],kind:Drawing['kind'],anchors:Anchor[],retro:boolean,extra:Partial<Drawing>={}):Drawing=>({id,run:RUN,week:3,layer,kind,anchors,availableAt:retro?null:t0,retrospective:retro,...extra})
export const sourceDrawings:Drawing[]=[
 mk('P1','primary','level',[{time:t0,price:1.111}],false),mk('P2','primary','level',[{time:t0,price:1.107}],false),
 mk('S1','secondary','level',[{time:t0,price:1.109}],false),
 mk('M1','mentor','position',[{time:t0+12*H,price:1.108},{time:t0+32*H,price:1.108}],true,{sl:1.1068,tp:1.1104}),
 mk('M2','mentor','position',[{time:t0+65*H,price:1.1106},{time:t0+85*H,price:1.1106}],true,{sl:1.1118,tp:1.1082}),
 mk('L1','trend','line',[{time:t0+5*H,price:1.1073},{time:t0+45*H,price:1.1118}],true),
 mk('N1','native','line',[{time:t0+52*H,price:1.112},{time:t0+91*H,price:1.1079}],true)
]
export const runList=[{id:RUN,name:'Independent 1:1 · synthetic fixture',instrument:'EUR/USD (synthetic prices)',status:'Fixture'},{id:RUN2,name:'Independent repeat · empty fixture',instrument:'EUR/USD (synthetic prices)',status:'Planned'}]
export type Mode='preparation'|'entry'|'compare'|'weekly'
export type Query={run:string;week:number;mode:Mode;tradeId:string|null}
export function completedBars(bars:Bar[],from:number,to:number,cutoff:number){return bars.filter(b=>b.start>=from && b.end<=to && b.quality==='complete' && b.knownAt!==null && b.knownAt<=cutoff && b.end<=cutoff)}
export function aggregateBars(bars:Bar[],input:number,output:number):Bar[]{
 if(output<input||output%input!==0)return [];
 const count=output/input,map=new Map<number,Bar[]>();for(const b of bars){const k=b.start-b.start%output;map.set(k,[...(map.get(k)||[]),b])}
 return [...map].flatMap(([start,list])=>{const a=list.sort((a,b)=>a.start-b.start);if(a.length!==count||a.some((b,i)=>b.start!==start+i*input||b.end!==b.start+input||b.quality!=='complete'||b.knownAt===null))return [];
 return [{start,end:start+output,knownAt:Math.max(...a.map(x=>x.knownAt!)),open:a[0].open,high:Math.max(...a.map(x=>x.high)),low:Math.min(...a.map(x=>x.low)),close:a[count-1].close,quality:'complete' as const}]}).sort((a,b)=>a.start-b.start)
}
export const h4Bars=(bars:Bar[])=>aggregateBars(bars,H,4*H)
export function readReview(q:Query, drafts:Drawing[]=[]){
 const start=weekStart(q.week),end=start+W,t=trades.find(t=>t.id===q.tradeId&&t.run===q.run&&t.week===q.week)
 const blind=q.mode==='preparation'||q.mode==='entry', cutoff=q.mode==='preparation'?start:q.mode==='entry'?(t?.entry.time??start):end
 const available=q.run===RUN?completedBars(sourceBars,start-3*W,end,cutoff):[]
 const drawings=[...sourceDrawings,...drafts].filter(d=>d.run===q.run&&d.week===q.week&&(!blind||(!d.retrospective&&d.availableAt!==null&&d.availableAt<=cutoff&&d.anchors.every(a=>a.time<=cutoff))))
 const actual=q.run===RUN&&q.mode!=='preparation'?trades.filter(x=>x.run===q.run&&x.week===q.week&&x.entry.time<=cutoff).map(x=>blind?{id:x.id,side:x.side,entry:x.entry}:{id:x.id,side:x.side,entry:x.entry,exit:x.exit,pnl:x.pnl}):[]
 return {cutoff,blind,bars:available,drawings,actual}
}
export function logicalIndex(bars:Bar[],time:number):number|null{let lo=0,hi=bars.length-1;while(lo<=hi){const i=(lo+hi)>>1,b=bars[i];if(time<b.start)hi=i-1;else if(time>=b.end)lo=i+1;else return i+(time-b.start)/(b.end-b.start)}return null}
export type Point={x:number;y:number};export type Shape={id:string;kind:'line'|'box';points:Point[];editable?:boolean}
const dist=(p:Point,a:Point,b:Point)=>{const x=b.x-a.x,y=b.y-a.y;const d=x*x+y*y,t=d?Math.max(0,Math.min(1,((p.x-a.x)*x+(p.y-a.y)*y)/d)):0;return Math.hypot(p.x-a.x-t*x,p.y-a.y-t*y)}
export function hitTest(point:Point,shapes:Shape[],selected:string|null=null,tol=6){
 const h=shapes.flatMap(s=>{const [a,b]=s.points;if(!a||!b)return[];if(s.editable&&s.id===selected&&s.points.some(p=>Math.hypot(p.x-point.x,p.y-point.y)<=tol))return [{id:s.id,rank:0,distance:0}];
 if(s.kind==='line'){const distance=dist(point,a,b);return distance<=tol?[{id:s.id,rank:1,distance}]:[]}
 const l=Math.min(a.x,b.x),r=Math.max(a.x,b.x),t=Math.min(a.y,b.y),bt=Math.max(a.y,b.y)
 if(point.x<l-tol||point.x>r+tol||point.y<t-tol||point.y>bt+tol)return[]
 const edges=[ [{x:l,y:t},{x:r,y:t}],[{x:l,y:bt},{x:r,y:bt}],[{x:l,y:t},{x:l,y:bt}],[{x:r,y:t},{x:r,y:bt}]]
 const distance=Math.min(...edges.map(([p,q])=>dist(point,p,q)))
 return distance<=tol?[{id:s.id,rank:1,distance}]:point.x>=l&&point.x<=r&&point.y>=t&&point.y<=bt?[{id:s.id,rank:2,distance}]:[]
 })
 const unique=new Map<string,(typeof h)[number]>();for(const x of h.sort((a,b)=>a.rank-b.rank||a.distance-b.distance||a.id.localeCompare(b.id)))if(!unique.has(x.id))unique.set(x.id,x)
 return [...unique.values()]
}
export type DraftPackage={schema:'backtest-studio-spike-v1';run:string;week:number;drawings:Drawing[]}
export function validateDraftPackage(value:unknown):DraftPackage{
 if(!value||typeof value!=='object')throw Error('Package must be an object');const x=value as DraftPackage
 if(x.schema!=='backtest-studio-spike-v1'||!runList.some(r=>r.id===x.run)||!weeks.includes(x.week)||!Array.isArray(x.drawings)||x.drawings.length>500)throw Error('Invalid package envelope')
 const ids=new Set<string>()
 for(const d of x.drawings){if(!d||typeof d.id!=='string'||!d.id.startsWith('draft-')||ids.has(d.id)||d.run!==x.run||d.week!==x.week||d.layer!=='draft'||d.retrospective!==true||d.availableAt!==null||!['level','line','position'].includes(d.kind)||!Array.isArray(d.anchors)||d.anchors.length!==(d.kind==='level'?1:2))throw Error('Invalid draft drawing')
  if(d.anchors.some(a=>!a||!Number.isFinite(a.time)||!Number.isFinite(a.price)||a.price<=0||a.time<weekStart(x.week)||a.time>=weekStart(x.week+1)))throw Error('Invalid anchor')
  if(d.anchors.length===2&&d.anchors[1].time<=d.anchors[0].time)throw Error('Anchor times must increase')
  if(d.kind==='position'&&(!Number.isFinite(d.sl)||!Number.isFinite(d.tp)||d.sl!<=0||d.tp!<=0||!((d.sl!<d.anchors[0].price&&d.tp!>d.anchors[0].price)||(d.sl!>d.anchors[0].price&&d.tp!<d.anchors[0].price))))throw Error('Invalid protective levels')
  ids.add(d.id)
 }
 return structuredClone(x)
}
