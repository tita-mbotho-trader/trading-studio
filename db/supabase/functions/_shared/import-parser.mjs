// Portable, server-only import parser. No DOM, shell, filesystem or binary-float price arithmetic.
// The Python implementation remains a reference oracle during migration.
import decodeEntities from 'parse-entities';
const MAX_ROWS=10000,HOUR=3600000,LIMIT=10*1024*1024;
const need=(ok,code)=>{if(!ok)throw new Error(code)};
const own=(o,k)=>Object.hasOwn(o,k);
const decode=bytes=>new TextDecoder('utf-8',{fatal:true}).decode(bytes);
const isObject=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const rows=(v,limit=MAX_ROWS)=>{need(Array.isArray(v)&&v.length<=limit,'row_limit');return v};
const text=(v,limit=500,empty=false)=>{need(typeof v==='string'&&[...v].length<=limit&&(empty||v.trim())&&!v.includes('\0'),'invalid_text');return v};
const one=(v,code)=>{need(v.length===1,code);return v[0]};
// Preserve original numeric lexemes and reject duplicate keys (including escaped aliases).
function decodeJson(bytes){
 const s=decode(bytes);let i=0;
 const ws=()=>{while(i<s.length&&/[ \r\n\t]/.test(s[i]))i++};
 const string=()=>{need(s[i]==='"','malformed_source');const start=i++;
  while(i<s.length){const c=s[i++];if(c==='"')return JSON.parse(s.slice(start,i));if(c==='\\')i++}
  throw Error('malformed_source')};
 const value=depth=>{
  need(depth<=100,'malformed_source');ws();const c=s[i];
  if(c==='"')return string();
  if(c==='{'||c==='['){i++;ws();const obj=c==='{',end=obj?'}':']',v=obj?Object.create(null):[];
   if(s[i]===end){i++;return v}
   while(true){ws();if(obj){const k=string();need(!own(v,k),'duplicate_json_key');ws();need(s[i++]===':','malformed_source');v[k]=value(depth+1)}else v.push(value(depth+1));
    ws();if(s[i]===end){i++;return v}need(s[i++]===',','malformed_source')}
  }
  for(const [literal,result] of [['true',true],['false',false],['null',null]])if(s.startsWith(literal,i)){i+=literal.length;return result}
  const rx=/-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;rx.lastIndex=i;const m=rx.exec(s);need(m,'malformed_source');i=rx.lastIndex;return m[0];
 };
 const v=value(0);ws();need(i===s.length&&isObject(v),'malformed_source');return v
}
// Exact decimal normalization and comparison with scaled integers.
function exact(v,{positive=false,nonnegative=false,places=12}={}){
 need(typeof v==='string'&&v.length<=64&&/^[+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d{1,2})?$/.test(v),'invalid_decimal');
 const m=/^([+-]?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(v);
 let digits=m[2]+(m[3]||''),p=m[2].length+Number(m[4]||0);
 const leading=digits.match(/^0*/)[0].length;digits=digits.slice(leading);p-=leading;
 if(!digits)return positive?(()=>{throw Error('nonpositive_decimal')})():'0';
 need(p<=18,'decimal_out_of_range');
 const negative=m[1]==='-';need(!positive||!negative,'nonpositive_decimal');need(!nonnegative||!negative,'negative_decimal');
 let result=p<=0?'0.'+'0'.repeat(-p)+digits:p>=digits.length?digits+'0'.repeat(p-digits.length):digits.slice(0,p)+'.'+digits.slice(p);
 if(result.includes('.'))result=result.replace(/0+$/,'').replace(/\.$/,'');
 need((result.split('.')[1]?.length||0)<=places,'decimal_precision_exceeded');
 return (negative?'-':'')+result
}
const pos=v=>exact(v,{positive:true});
function scale(v,places=40){const [a,b='']=v.replace(/^-/,'').split('.');return (v.startsWith('-')?-1n:1n)*BigInt(a+b.padEnd(places,'0'))}
function fromScale(n,places){const neg=n<0n;const s=(neg?-n:n).toString().padStart(places+1,'0');return exact((neg?'-':'')+s.slice(0,-places)+'.'+s.slice(-places))}
function roundAnchor(v){const n=scale(v),sign=n<0n?-1n:1n,abs=n*sign,div=10n**28n,q=abs/div,r=abs%div;return fromScale(sign*(q+(r*2n>div||r*2n===div&&q%2n===1n?1n:0n)),12)}
function number(s,positive=false){s=text(s).trim();need(/^[+-]?(?:\d+|\d{1,3}(?:[,'’\u00a0 ]\d{3})+)(?:\.\d+)?$/.test(s),'invalid_report_number');return exact(s.replace(/[, '’\u00a0]/g,''),{positive})}
function integer(v,lo=0,hi=32535215999000){need(typeof v==='string'&&v.length<=16&&/^-?\d+$/.test(v),'invalid_integer');const n=Number(v);need(Number.isSafeInteger(n)&&n>=lo&&n<=hi,'integer_out_of_range');return n}
const isoMs=v=>new Date(integer(v,1)).toISOString();
function stamp(v){need(typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(v),'utc_timestamp_required');const d=new Date(v),canon=v.slice(0,19)+'.'+(v.slice(19,-1).replace('.','')).padEnd(3,'0')+'Z';need(!v.startsWith('0000')&&!Number.isNaN(+d)&&d.toISOString()===canon,'invalid_timestamp');return canon}
function reportTime(v,offset){need(typeof v==='string'&&/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(v),'invalid_report_time');return new Date(Date.parse(stamp(v.replace(' ','T')+'Z'))-offset*60000).toISOString()}
const fx=v=>{need(typeof v==='string'&&/^[A-Z]{3}\/[A-Z]{3}$/.test(v),'single_fx_instrument_required');return v};
const currency=v=>{need(typeof v==='string'&&/^[A-Z]{3}$/.test(v),'invalid_currency');return v};
const optional=(o,k,d=null)=>own(o,k)?o[k]:d;
const same=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i]);
// Restricted report tokenizer. Text only, never render or execute source. Handle
// JForex's omitted closing table cell/row tags and quoted attributes.
function tables(raw){
 const source=decode(raw),out=[],body=[];let table=null,row=null,cell=null,ignore=[];
 const finishCell=()=>{if(cell!==null){row.push(cell.join('').trim());cell=null}};
 const finishRow=()=>{finishCell();row=null};
 const data=s=>{if(ignore.length)return;const t=decodeEntities(s);body.push(t);if(cell!==null)cell.push(t)};
 const rx=/<!--[\s\S]*?-->|<![^>]*>|<\/?[A-Za-z][\w:-]*(?:"[^"]*"|'[^']*'|[^'"<>])*?>|[^<]+|</gy;
 let cursor=0;
 while(cursor<source.length){rx.lastIndex=cursor;const m=rx.exec(source);need(m,'malformed_source');cursor=rx.lastIndex;const token=m[0];
  if(token.startsWith('<!--')||token.startsWith('<!'))continue;
  const tag=/<(\/?)([\w:-]+)/.exec(token);
  if(!tag){data(token);continue}
  const close=tag[1]==='/',name=tag[2].toLowerCase();
  if(['script','style','template'].includes(name)){
   if(!close){
    if(name==='script'||name==='style'){const end=new RegExp('</'+name+'\\s*>','ig');end.lastIndex=cursor;const match=end.exec(source);need(match,'malformed_source');cursor=end.lastIndex;}
    else ignore.push(name)
   }else if(ignore.at(-1)===name)ignore.pop();
   continue
  }
  if(ignore.length)continue;
  if(!close){
   if(name==='table'){need(table===null,'nested_report_table');table=[];out.push(table)}
   else if(name==='tr'&&table!==null){finishRow();row=[];table.push(row)}
   else if((name==='td'||name==='th')&&row!==null){finishCell();cell=[]}
  }else if((name==='td'||name==='th')&&cell!==null)finishCell();
  else if(name==='tr')finishRow();
  else if(name==='table'){finishRow();table=null}
 }
 need(table===null&&row===null&&!ignore.length,'unclosed_table');return [out.filter(t=>t.length),body.join(' ')]
}
function jforexReport(raw,offset){
 const [ts,body]=tables(raw);
 const has=(t,keys)=>keys.every(k=>t[0].includes(k));
 const hasRows=(t,keys)=>keys.every(k=>t.some(r=>r[0]===k));
 const header=one(ts.filter(t=>has(t,['Label','Open date','Close date','Close price'])),'closed_table_not_unique');
 const log=one(ts.filter(t=>has(t,['Event type','Event text','Time'])),'event_table_not_unique');
 const details=one(ts.filter(t=>hasRows(t,['First tick time','Last tick time'])),'details_not_unique');
 const summary=one(ts.filter(t=>hasRows(t,['Initial Equity','Final Equity','Account Currency'])),'summary_not_unique');
 const get=(t,k)=>one(t.filter(r=>r.length===2&&r[0]===k).map(r=>r[1]),'missing_or_duplicate_'+k.replaceAll(' ','_'));
 function* records(t,required){need(new Set(t[0]).size===t[0].length&&has(t,required),'report_columns');for(const r of rows(t.slice(1))){need(r.length===t[0].length,'report_row_width');yield Object.fromEntries(t[0].map((k,i)=>[k,r[i]]))}}
 const instrument=fx(one([...body.matchAll(/Report for\s+([A-Z]{3}\/[A-Z]{3})\s+instrument\(s\)\s+from/gi)].map(m=>m[1]),'report_instrument')),cur=currency(get(summary,'Account Currency'));
 const raw_start=get(details,'First tick time'),raw_end=get(details,'Last tick time'),start=reportTime(raw_start,offset),end=reportTime(raw_end,offset);need(start<=end,'report_range');
 const fills=new Map(),closes=new Map(),overnights=new Map(),others=[];
 for(const r of records(log,['Time','Event type','Event text'])){
  const at=reportTime(r.Time,offset),s=r['Event text'],kind=r['Event type'];need(start<=at&&at<=end,'event_outside_report');
  if(kind==='Order filled'){
   const m=/^Order \[([^,]+), ([^,]+), (BUY|SELL), ([\d.]+) at ([\d.]+)\] filled$/.exec(s);need(m,'unrecognized_fill');const [,label,sym,side,units,price]=m;need(!fills.has(label),'partial_or_duplicate_fill');fills.set(label,[sym,side,pos(units),pos(price),at,r])
  }else if(kind==='Position closed'){
   const m=/^Position \[([^,]+), ([^,]+), (BUY|SELL), ([\d.]+) at ([\d.]+)\] closed (?:by |in result of )(.+?), amount ([\d.]+) at ([\d.]+)$/.exec(s);need(m,'unrecognized_close');const [,label,sym,side,iu,ip,reason,units,price]=m;need(!closes.has(label),'partial_or_duplicate_close');closes.set(label,[sym,side,pos(units),pos(price),at,reason,r,pos(iu),pos(ip)])
  }else{others.push(r);if(kind==='Overnights'){
   const m=/^Overnight swap \[([+-]?[\d.]+)\] points applied to position \[([^,]+), ([^,]+), (BUY|SELL), ([\d.]+)\]$/.exec(s);if(m){const [,points,label,sym,side,units]=m;const values=overnights.get(label)||[];values.push([at,sym,side,pos(units),exact(points),r]);overnights.set(label,values)}
  }}
 }
 const trades=[],ids=new Set(),warnings=[];
 for(const r of records(header,['Label','Direction','Amount','Open date','Close date','Open price','Close price','Profit/Loss','Profit/Loss in pips'])){
  const key=text(r.Label);need(!ids.has(key)&&fills.has(key)&&closes.has(key),'unreconciled_trade');ids.add(key);
  const f=fills.get(key),c=closes.get(key),side=r.Direction,opened=reportTime(r['Open date'],offset),closed=reportTime(r['Close date'],offset);
  const units=pos(number(r.Amount,true)+'e6'),adjusted=number(r['Open price'],true),exit=number(r['Close price'],true);
  need(f[0]===instrument&&c[0]===instrument&&f[1]===side&&c[1]===side&&f[2]===units&&c[2]===units&&c[7]===units&&c[3]===exit&&f[4]===opened&&c[4]===closed&&start<=opened&&opened<=closed&&closed<=end,'execution_detail_mismatch');
  if(f[3]!==c[8]){need(adjusted===c[8]&&(overnights.get(key)||[]).some(x=>opened<=x[0]&&x[0]<=closed&&same(x.slice(1,4),[instrument,side,units])&&x[4]!=='0'),'unreconciled_close_basis');warnings.push('overnight_adjusted_close_basis_preserved')}
  if(adjusted!==f[3])warnings.push('summary_entry_differs_from_original_fill');
  trades.push({key,side:side.toLowerCase(),opened,closed,entry:f[3],summary_entry:adjusted,exit,units,pnl:number(r['Profit/Loss']),pips:number(r['Profit/Loss in pips']),reason:text(c[5]),raw:{summary:r,fill:f[5],close:c[6]}})
 }
 need(ids.size===fills.size&&ids.size===closes.size,'open_or_partial_positions_unsupported');
 need(integer(get(details,'Closed positions'),0,MAX_ROWS)===trades.length,'reported_trade_count_mismatch');
 return [{instrument,currency:cur,start,end,raw_start,raw_end,initial:number(get(summary,'Initial Equity'),true),final:number(get(summary,'Final Equity')),closed_count:trades.length,other_events:others},trades,warnings]
}
function mt5Report(raw){
 const r=decodeJson(raw);need(r.schema==='trading_studio_mt5_report_v1','unsupported_mt5_report');
 const instrument=fx(r.instrument),cur=currency(r.currency),start=stamp(r.start),end=stamp(r.end);need(start<=end,'report_range');
 const ids=new Set(),out=[];
 for(const t of rows(r.positions)){
  const key=text(t.key);need(!ids.has(key),'duplicate_trade_key');ids.add(key);const side=t.side;need(['buy','sell'].includes(side),'trade_side');
  const opened=stamp(t.opened),closed=stamp(t.closed);need(start<=opened&&opened<=closed&&closed<=end,'trade_range');
  const entry=pos(t.entry);out.push({key,side,opened,closed,entry,summary_entry:entry,exit:pos(t.exit),units:pos(t.units),pnl:exact(t.pnl),pips:t.pips==null?null:exact(t.pips),reason:text(optional(t,'reason','unknown')),raw:t})
 }
 need(integer(r.closed_count,0,MAX_ROWS)===out.length&&integer(r.open_count,0,MAX_ROWS)===0,'reported_trade_count_mismatch_or_open_positions');
 return [{instrument,currency:cur,start,end,raw_start:r.start,raw_end:r.end,initial:pos(r.initial_equity),final:exact(r.final_equity),closed_count:out.length,other_events:[]},out,['MT5 proposed explicit summary exchange contract; no native execution ledger']]
}
function chart(raw,adapter){
 const c=decodeJson(raw);need(c.schema===(adapter==='jforex-v1'?'position_sketch_chart_export_v1':'trading_studio_mt5_chart_v1'),'unsupported_chart_schema');
 const tf=c.period,span=({M30:1800000,H1:HOUR})[tf];need(span&&(adapter!=='jforex-v1'||tf==='H1')&&integer(c.period_ms)===span,'unsupported_timeframe');
 const instrument=fx(c.instrument),cur=currency(c.replay_currency),side=c.offer_side;need(['BID','ASK'].includes(side),'unsupported_offer_side');
 const start=integer(c.start_ms,1),end=integer(c.end_ms,1),req=integer(c.requested_start_ms,1);need(start<=req&&req<end&&req-start<span&&end-start<=371*24*HOUR,'invalid_chart_range');
 integer(c.price_digits,0,8);const captured=isoMs(c.captured_at);need(captured>=isoMs(c.end_ms),'capture_before_cutoff');
 const bars=[];let prev=null,gaps=0;
 for(const b of rows(c.bars)){
  need(Array.isArray(b)&&b.length===6,'invalid_bar');const t=integer(b[0],1);need(t>=start&&t+span<=end&&(prev===null||t>=prev+span),'duplicate_overlap_or_out_of_range_bar');
  if(prev===null?t>start:t>prev+span)gaps++;prev=t;
  const [o,h,l,cl]=b.slice(1,5).map(pos),[O,H,L,C]=[o,h,l,cl].map(x=>scale(x,12));need(H>=O&&H>=C&&H>=L&&L<=O&&L<=C,'invalid_ohlc');
  bars.push({start:isoMs(b[0]),end:isoMs(String(t+span)),open:o,high:h,low:l,close:cl,volume:b[5]===null?null:exact(b[5],{nonnegative:true})})
 }
 need(bars.length,'empty_bars');if(prev+span<end)gaps++;
 const drawings=[],keys=new Set(),warnings=rows(optional(c,'warnings',[]),1000).map(w=>text(w,1000));
 if(gaps)warnings.push('unclassified_chart_gaps:'+gaps);
 for(const d of rows(c.native_drawings)){
  const key=text(d.key),kind=text(d.type,80);need(!keys.has(key),'duplicate_native_drawing');keys.add(key);const anchors=[];
  for(const p of rows(d.points,100)){
   need(Array.isArray(p)&&p.length===2,'invalid_drawing_anchor');const t=integer(p[0]);let v=null;
   if(p[1]!==null){const rawAnchor=exact(p[1],{places:40});v=roundAnchor(rawAnchor);if(rawAnchor!==v)warnings.push('native_drawing_anchor_rounded_for_display_raw_preserved')}
   if(t||v!==null)anchors.push({time:t?isoMs(p[0]):null,price:v})
  }
  const supported=['HLINE','VLINE','SHORT_LINE','LONG_LINE','RAY_LINE','TREND','RECTANGLE','POLYLINE','TEXT','CHANNEL','TRENDBYANGLE'].includes(kind);
  const status=!supported||d.error?'unsupported':anchors.length?'supported':'invalid_geometry',style=Object.fromEntries(['color','opacity','width','style'].filter(k=>own(d,k)).map(k=>[k,d[k]]));
  if(style.color!=null)need(typeof style.color==='string'&&/^#[0-9a-fA-F]{6}$/.test(style.color),'invalid_color');
  if(style.style!=null)need(['solid','dash','dot','dash_dot'].includes(style.style),'invalid_style');
  drawings.push({namespace:'native',key,kind,label:d.text==null?null:text(d.text,4096,true),style,locked:optional(d,'locked'),hidden:null,status,anchors,raw:d,plan:null})
 }
 const boxes=c.position_sketch;
 if(boxes==null)warnings.push('position_sketch_snapshot_missing');
 else{
  const seen=new Set();
  for(const b of rows(boxes.boxes,128)){
   const key=String(integer(b.id,1,1000000000));need(!seen.has(key),'duplicate_position_box');seen.add(key);
   const side=b.side.toLowerCase();need(['buy','sell'].includes(side),'position_side');const start=isoMs(b.start),end=isoMs(b.end);
   const [entry,sl,tp]=['entry','sl','tp'].map(k=>pos(b[k])),[E,S,T]=[entry,sl,tp].map(x=>scale(x,12));need(start<end&&(side==='buy'?S<E&&E<T:T<E&&E<S),'invalid_position_geometry');
   const risk=b.risk_settings;need(risk.basis==='MANUAL'&&typeof risk.percent==='boolean','unsupported_position_risk');const risk_value=pos(risk.risk);need(!risk.percent||scale(risk_value,12)<=scale('100',12),'position_risk');
   const plan={side,entry,sl,tp,start,end,risk_basis:risk.percent?'percent':'fixed_money',risk_value,balance:pos(risk.manual_balance),currency:cur};
   drawings.push({namespace:'position_sketch',key,kind:'position_plan',label:null,style:{},locked:optional(b,'locked'),hidden:b.hidden||optional(boxes,'hide_all',false),status:'supported',anchors:[{time:start,price:entry},{time:end,price:entry},{time:start,price:sl},{time:start,price:tp}],raw:b,plan})
  }
 }
 for(const d of drawings){need(d.locked===null||typeof d.locked==='boolean','invalid_locked');need(d.hidden===null||typeof d.hidden==='boolean','invalid_hidden')}
 if(drawings.some(d=>d.status!=='supported'))warnings.push('unsupported_or_invalid_native_drawings_preserved');
 return [{instrument,currency:cur,timeframe:tf,offer_side:side,start:isoMs(c.start_ms),requested_start:isoMs(c.requested_start_ms),end:isoMs(c.end_ms),captured,chart_gaps:gaps},bars,drawings,warnings]
}
export function parseImport(adapter,offset,rawChart,rawReport){
 need(['jforex-v1','mt5-v1'].includes(adapter),'unsupported_adapter');need(Number.isInteger(offset)&&offset>=-720&&offset<=840&&(adapter!=='mt5-v1'||offset===0),'invalid_report_offset');
 need([rawChart,rawReport].every(b=>b instanceof Uint8Array&&b.length>0&&b.length<=LIMIT),'file_size');
 const [report,trades,wr]=adapter==='jforex-v1'?jforexReport(rawReport,offset):mt5Report(rawReport),[meta,bars,drawings,wc]=chart(rawChart,adapter);
 need(report.instrument===meta.instrument&&report.currency===meta.currency,'source_pair_mismatch');need(report.end<=meta.end,'chart_does_not_cover_report_end');
 for(const t of trades)need(meta.start<=t.opened&&t.opened<=t.closed&&t.closed<=meta.end,'trade_outside_chart_range');
 return {meta:{chart:meta,report,offset_minutes:offset,adapter,warnings:[...new Set([...wr,...wc])].sort()},bars,trades,drawings}
}
