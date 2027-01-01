"""Stage 07.5 trusted, bounded offline parser. Never executes uploaded HTML."""
import sys, json, base64, re
from datetime import datetime, timezone, timedelta
from decimal import Decimal, InvalidOperation, localcontext, ROUND_HALF_EVEN
from html.parser import HTMLParser

MAX_ROWS = 10_000
HOUR = 3_600_000

def require(ok, code):
    if not ok:
        raise ValueError(code)

def obj(pairs):
    out = {}
    for k, v in pairs:
        require(k not in out, "duplicate_json_key")
        out[k] = v
    return out

def decode_json(raw):
    # Retain number lexemes before any binary floating-point conversion.
    v = json.loads(raw.decode("utf-8-sig"), parse_int=str, parse_float=str,
                   parse_constant=lambda _: (_ for _ in ()).throw(ValueError("non_finite_json")), object_pairs_hook=obj)
    return v

def text(v, limit=500, allow_empty=False):
    require(isinstance(v, str) and len(v) <= limit and (allow_empty or bool(v.strip())) and "\x00" not in v, "invalid_text")
    return v

def exact(v, positive=False, nonnegative=False, places=12):
    require(isinstance(v, str) and len(v) <= 64 and re.fullmatch(r"[+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d{1,2})?", v), "invalid_decimal")
    try:
        d = Decimal(v)
    except InvalidOperation:
        raise ValueError("invalid_decimal")
    require(d.is_finite() and abs(d) < Decimal("1e18"), "decimal_out_of_range")
    require(not positive or d > 0, "nonpositive_decimal")
    require(not nonnegative or d >= 0, "negative_decimal")
    f = format(d, "f")
    f = f.rstrip("0").rstrip(".") if "." in f else f
    require("." not in f or len(f.split(".")[1]) <= places, "decimal_precision_exceeded")
    return "0" if d == 0 else f

def number(s, positive=False):
    s = text(s).strip()
    # Accept ungrouped or consistently grouped report numbers, never comma-as-decimal.
    require(re.fullmatch(r"[+-]?(?:\d+|\d{1,3}(?:[,'’\u00a0 ]\d{3})+)(?:\.\d+)?", s), "invalid_report_number")
    return exact(re.sub(r"[, '’\u00a0]", "", s), positive)

def integer(v, lo=0, hi=32_535_215_999_000):
    require(isinstance(v, str) and len(v)<=16 and re.fullmatch(r"-?\d+",v), "invalid_integer")
    n=int(v); require(lo<=n<=hi, "integer_out_of_range"); return n

def iso_ms(v):
    n=integer(v,1)
    return (datetime(1970,1,1,tzinfo=timezone.utc)+timedelta(milliseconds=n)).isoformat(timespec="milliseconds").replace("+00:00","Z")

def report_time(v, offset):
    require(isinstance(v,str) and re.fullmatch(r"\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}",v), "invalid_report_time")
    d=datetime.strptime(v,"%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone(timedelta(minutes=offset)))
    return d.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00","Z")

def timestamp(v):
    require(isinstance(v,str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z",v), "utc_timestamp_required")
    return datetime.fromisoformat(v.replace("Z","+00:00")).isoformat(timespec="milliseconds").replace("+00:00","Z")

def fx(v):
    require(isinstance(v,str) and re.fullmatch(r"[A-Z]{3}/[A-Z]{3}",v), "single_fx_instrument_required");return v

def currency(v):
    require(isinstance(v,str) and re.fullmatch(r"[A-Z]{3}",v),"invalid_currency");return v

def rows(v,limit=MAX_ROWS):
    require(isinstance(v,list) and len(v)<=limit,"row_limit");return v

class Tables(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True);self.tables=[];self.table=None;self.row=None;self.cell=None;self.body=[];self.ignore=0
    def finish_cell(self):
        if self.cell is not None:
            self.row.append("".join(self.cell).strip());self.cell=None
    def finish_row(self):
        self.finish_cell();self.row=None
    def handle_starttag(self,tag,attrs):
        if tag in ("script","style","template"):self.ignore+=1;return
        if self.ignore:return
        if tag=="table":
            require(self.table is None,"nested_report_table");self.table=[];self.tables.append(self.table)
        elif tag=="tr" and self.table is not None:
            self.finish_row();self.row=[];self.table.append(self.row)
        elif tag in ("td","th") and self.row is not None:
            self.finish_cell();self.cell=[]
    def handle_endtag(self,tag):
        if tag in ("script","style","template"):self.ignore=max(0,self.ignore-1);return
        if self.ignore:return
        if tag in ("td","th") and self.cell is not None:
            self.finish_cell()
        elif tag=="tr" and self.row is not None:
            self.finish_row()
        elif tag=="table":
            self.finish_row();self.table=None
    def handle_data(self,data):
        if self.ignore:return
        self.body.append(data)
        if self.cell is not None:self.cell.append(data)

def one(seq,code):
    require(len(seq)==1,code);return seq[0]

def jforex_report(raw,offset):
    parser=Tables();parser.feed(raw.decode("utf-8-sig"));parser.close()
    require(parser.table is None and parser.row is None,"unclosed_table")
    tables=[t for t in parser.tables if t]
    header=one([t for t in tables if {"Label","Open date","Close date","Close price"}.issubset(t[0])],"closed_table_not_unique")
    log=one([t for t in tables if {"Event type","Event text","Time"}.issubset(t[0])],"event_table_not_unique")
    details=one([t for t in tables if {"First tick time","Last tick time"}.issubset({r[0] for r in t if r})],"details_not_unique")
    summary=one([t for t in tables if {"Initial Equity","Final Equity","Account Currency"}.issubset({r[0] for r in t if r})],"summary_not_unique")
    def get(t,k):return one([r[1] for r in t if len(r)==2 and r[0]==k],"missing_or_duplicate_"+k.replace(" ","_"))
    def records(t,required):
        require(len(t[0])==len(set(t[0])) and set(required).issubset(t[0]),"report_columns")
        for r in rows(t[1:]):
            require(len(r)==len(t[0]),"report_row_width")
            yield dict(zip(t[0],r))
    h=re.findall(r"Report for\s+([A-Z]{3}/[A-Z]{3})\s+instrument\(s\)\s+from"," ".join(parser.body),re.I)
    instrument=fx(one(h,"report_instrument"))
    cur=currency(get(summary,"Account Currency"))
    start,end=report_time(get(details,"First tick time"),offset),report_time(get(details,"Last tick time"),offset)
    require(start<=end,"report_range")
    fills={};closes={};others=[];overnights={}
    for r in records(log,["Time","Event type","Event text"]):
        ts=report_time(r["Time"],offset);s=r["Event text"];kind=r["Event type"]
        require(start<=ts<=end,"event_outside_report")
        if kind=="Order filled":
            m=re.fullmatch(r"Order \[([^,]+), ([^,]+), (BUY|SELL), ([\d.]+) at ([\d.]+)\] filled",s);require(m,"unrecognized_fill")
            label,sym,side,units,price=m.groups();require(label not in fills,"partial_or_duplicate_fill")
            fills[label]=(sym,side,exact(units,True),exact(price,True),ts,r)
        elif kind=="Position closed":
            m=re.fullmatch(r"Position \[([^,]+), ([^,]+), (BUY|SELL), ([\d.]+) at ([\d.]+)\] closed (?:by |in result of )(.+?), amount ([\d.]+) at ([\d.]+)",s);require(m,"unrecognized_close")
            label,sym,side,initial_units,initial_price,reason,units,price=m.groups();require(label not in closes,"partial_or_duplicate_close")
            closes[label]=(sym,side,exact(units,True),exact(price,True),ts,reason,r,exact(initial_units,True),exact(initial_price,True))
        else:
            others.append(r)
            if kind=="Overnights":
                m=re.fullmatch(r"Overnight swap \[([+-]?[\d.]+)\] points applied to position \[([^,]+), ([^,]+), (BUY|SELL), ([\d.]+)\]",s)
                if m:
                    points,label,sym,side,units=m.groups()
                    overnight=(ts,sym,side,exact(units,True),exact(points),r)
                    overnights.setdefault(label,[]).append(overnight)
    trades=[];ids=set();warnings=[]
    for r in records(header,["Label","Direction","Amount","Open date","Close date","Open price","Close price","Profit/Loss","Profit/Loss in pips"]):
        key=text(r["Label"]);require(key not in ids and key in fills and key in closes,"unreconciled_trade");ids.add(key)
        f,c=fills[key],closes[key];side=r["Direction"];opened=report_time(r["Open date"],offset);closed=report_time(r["Close date"],offset)
        with localcontext() as ctx:
            ctx.prec=80;units=exact(format(Decimal(number(r["Amount"],True))*1_000_000,"f"),True)
        adjusted,exit_price=number(r["Open price"],True),number(r["Close price"],True)
        require(f[0]==c[0]==instrument and f[1]==c[1]==side and f[2]==c[2]==c[7]==units and c[3]==exit_price and f[4]==opened and c[4]==closed and start<=opened<=closed<=end,"execution_detail_mismatch")
        if f[3]!=c[8]:
            matches=[x for x in overnights.get(key,[]) if opened<=x[0]<=closed and x[1:4]==(instrument,side,units) and Decimal(x[4])!=0]
            require(adjusted==c[8] and matches,"unreconciled_close_basis")
            warnings.append("overnight_adjusted_close_basis_preserved")
        if adjusted!=f[3]:warnings.append("summary_entry_differs_from_original_fill")
        trades.append(dict(key=key,side=side.lower(),opened=opened,closed=closed,entry=f[3],summary_entry=adjusted,exit=exit_price,units=units,pnl=number(r["Profit/Loss"]),pips=number(r["Profit/Loss in pips"]),reason=text(c[5]),raw={"summary":r,"fill":f[5],"close":c[6]}))
    require(ids==set(fills)==set(closes),"open_or_partial_positions_unsupported")
    require(integer(get(details,"Closed positions"),0,MAX_ROWS)==len(trades),"reported_trade_count_mismatch")
    return dict(instrument=instrument,currency=cur,start=start,end=end,raw_start=get(details,"First tick time"),raw_end=get(details,"Last tick time"),initial=number(get(summary,"Initial Equity"),True),final=number(get(summary,"Final Equity")),closed_count=len(trades),other_events=others),trades,warnings

def mt5_report(raw):
    r=decode_json(raw);require(r.get("schema")=="trading_studio_mt5_report_v1","unsupported_mt5_report")
    instr,cur=fx(r["instrument"]),currency(r["currency"])
    start,end=timestamp(r["start"]),timestamp(r["end"]);require(start<=end,"report_range")
    out=[];ids=set()
    for t in rows(r["positions"]):
        key=text(t["key"]);require(key not in ids,"duplicate_trade_key");ids.add(key)
        side=t["side"];require(side in ("buy","sell"),"trade_side")
        o,c=timestamp(t["opened"]),timestamp(t["closed"]);require(start<=o<=c<=end,"trade_range")
        out.append(dict(key=key,side=side,opened=o,closed=c,entry=exact(t["entry"],True),summary_entry=exact(t["entry"],True),exit=exact(t["exit"],True),units=exact(t["units"],True),pnl=exact(t["pnl"]),pips=exact(t["pips"]) if t.get("pips") is not None else None,reason=text(t.get("reason","unknown")),raw=t))
    require(integer(r["closed_count"],0,MAX_ROWS)==len(out) and integer(r["open_count"],0,MAX_ROWS)==0,"reported_trade_count_mismatch_or_open_positions")
    return dict(instrument=instr,currency=cur,start=start,end=end,raw_start=r["start"],raw_end=r["end"],initial=exact(r["initial_equity"],True),final=exact(r["final_equity"]),closed_count=len(out),other_events=[]),out,["MT5 proposed explicit summary exchange contract; no native execution ledger"]

def chart(raw,adapter):
    c=decode_json(raw)
    require(c.get("schema")==("position_sketch_chart_export_v1" if adapter=="jforex-v1" else "trading_studio_mt5_chart_v1"),"unsupported_chart_schema")
    tf=c["period"];span={"M30":1800000,"H1":HOUR}.get(tf)
    require(span and (adapter!="jforex-v1" or tf=="H1") and integer(c["period_ms"])==span,"unsupported_timeframe")
    instrument,cur=fx(c["instrument"]),currency(c["replay_currency"])
    side=c["offer_side"];require(side in ("BID","ASK"),"unsupported_offer_side")
    start,end=integer(c["start_ms"],1),integer(c["end_ms"],1)
    req=integer(c["requested_start_ms"],1)
    require(start<=req<end and req-start<span and end-start<=371*24*HOUR,"invalid_chart_range")
    integer(c["price_digits"],0,8)
    captured=iso_ms(c["captured_at"]);require(captured>=iso_ms(c["end_ms"]),"capture_before_cutoff")
    bars=[];previous=None;gaps=0
    for b in rows(c["bars"]):
        require(isinstance(b,list) and len(b)==6,"invalid_bar")
        t=integer(b[0],1);require(t>=start and t+span<=end and (previous is None or t>=previous+span),"duplicate_overlap_or_out_of_range_bar")
        if previous is None and t>start or previous is not None and t>previous+span:gaps+=1
        previous=t
        o,h,l,cl=[exact(x,True) for x in b[1:5]]
        require(Decimal(h)>=max(Decimal(o),Decimal(cl),Decimal(l)) and Decimal(l)<=min(Decimal(o),Decimal(cl)),"invalid_ohlc")
        vol=exact(b[5],nonnegative=True) if b[5] is not None else None
        bars.append(dict(start=iso_ms(b[0]),end=iso_ms(str(t+span)),open=o,high=h,low=l,close=cl,volume=vol))
    require(bars,"empty_bars")
    if previous+span<end:gaps+=1
    drawings=[];keys=set();warnings=[text(w,1000) for w in rows(c.get("warnings",[]),1000)]
    if gaps:warnings.append("unclassified_chart_gaps:"+str(gaps))
    for d in rows(c["native_drawings"]):
        key=text(d["key"]);kind=text(d["type"],80);require(key not in keys,"duplicate_native_drawing");keys.add(key)
        pts=[]
        for p in rows(d["points"],100):
            require(isinstance(p,list) and len(p)==2,"invalid_drawing_anchor")
            t=integer(p[0]);v=None
            if p[1] is not None:
                # JForex native drawing coordinates are Java doubles. Keep raw lexemes;
                # only display geometry is rounded to the schema's 12-place scale.
                raw_anchor=exact(p[1],places=40)
                with localcontext() as ctx:
                    ctx.prec=80
                    normalized=Decimal(raw_anchor).quantize(Decimal("0.000000000001"),rounding=ROUND_HALF_EVEN)
                v=exact(format(normalized,"f"))
                if Decimal(raw_anchor)!=normalized:warnings.append("native_drawing_anchor_rounded_for_display_raw_preserved")
            if t or v is not None:pts.append(dict(time=iso_ms(p[0]) if t else None,price=v))
        supported=kind in ("HLINE","VLINE","SHORT_LINE","LONG_LINE","RAY_LINE","TREND","RECTANGLE","POLYLINE","TEXT","CHANNEL","TRENDBYANGLE")
        status="unsupported" if not supported or d.get("error") else "supported" if pts else "invalid_geometry"
        style={k:d[k] for k in ("color","opacity","width","style") if k in d}
        if style.get("color") is not None:require(re.fullmatch(r"#[0-9a-fA-F]{6}",style["color"]),"invalid_color")
        if style.get("style") is not None:require(style["style"] in ("solid","dash","dot","dash_dot"),"invalid_style")
        drawings.append(dict(namespace="native",key=key,kind=kind,label=text(d["text"],4096,True) if d.get("text") is not None else None,style=style,locked=d.get("locked"),hidden=None,status=status,anchors=pts,raw=d,plan=None))
    boxes=c.get("position_sketch")
    if boxes is None:warnings.append("position_sketch_snapshot_missing")
    else:
        seen=set()
        for b in rows(boxes["boxes"],128):
            key=str(integer(b["id"],1,1_000_000_000));require(key not in seen,"duplicate_position_box");seen.add(key)
            side_box=b["side"].lower();require(side_box in ("buy","sell"),"position_side")
            start_box,end_box=iso_ms(b["start"]),iso_ms(b["end"])
            e,sl,tp=[exact(b[k],True) for k in ("entry","sl","tp")]
            require(start_box<end_box and (Decimal(sl)<Decimal(e)<Decimal(tp) if side_box=="buy" else Decimal(tp)<Decimal(e)<Decimal(sl)),"invalid_position_geometry")
            risk=b["risk_settings"];require(risk.get("basis")=="MANUAL" and isinstance(risk.get("percent"),bool),"unsupported_position_risk")
            risk_value=exact(risk["risk"],True);require(not risk["percent"] or Decimal(risk_value)<=100,"position_risk")
            plan=dict(side=side_box,entry=e,sl=sl,tp=tp,start=start_box,end=end_box,risk_basis="percent" if risk["percent"] else "fixed_money",risk_value=risk_value,balance=exact(risk["manual_balance"],True),currency=cur)
            drawings.append(dict(namespace="position_sketch",key=key,kind="position_plan",label=None,style={},locked=b.get("locked"),hidden=b.get("hidden") or boxes.get("hide_all",False),status="supported",anchors=[dict(time=start_box,price=e),dict(time=end_box,price=e),dict(time=start_box,price=sl),dict(time=start_box,price=tp)],raw=b,plan=plan))
    for d in drawings:
        require(d["locked"] is None or isinstance(d["locked"],bool),"invalid_locked")
        require(d["hidden"] is None or isinstance(d["hidden"],bool),"invalid_hidden")
    if any(d["status"]!="supported" for d in drawings):warnings.append("unsupported_or_invalid_native_drawings_preserved")
    return dict(instrument=instrument,currency=cur,timeframe=tf,offer_side=side,start=iso_ms(c["start_ms"]),requested_start=iso_ms(c["requested_start_ms"]),end=iso_ms(c["end_ms"]),captured=captured,chart_gaps=gaps),bars,drawings,warnings

def parse(adapter,offset,raw_report,raw_chart):
    require(adapter in ("jforex-v1","mt5-v1"),"unsupported_adapter")
    require(isinstance(offset,int) and -720<=offset<=840 and (adapter!="mt5-v1" or offset==0),"invalid_report_offset")
    require(0<len(raw_report)<=10*1024*1024 and 0<len(raw_chart)<=10*1024*1024,"file_size")
    report,trades,wr=jforex_report(raw_report,offset) if adapter=="jforex-v1" else mt5_report(raw_report)
    meta,bars,drawings,wc=chart(raw_chart,adapter)
    require(report["instrument"]==meta["instrument"] and report["currency"]==meta["currency"],"source_pair_mismatch")
    require(report["end"]<=meta["end"],"chart_does_not_cover_report_end")
    for t in trades:require(meta["start"]<=t["opened"]<=t["closed"]<=meta["end"],"trade_outside_chart_range")
    return dict(meta=dict(chart=meta,report=report,offset_minutes=offset,adapter=adapter,warnings=sorted(set(wr+wc))),bars=bars,trades=trades,drawings=drawings)

if __name__=="__main__":
    try:
        args=json.load(sys.stdin)
        if not isinstance(args,dict):raise ValueError("invalid_input")
        result=parse(args["adapter"],args["offset_minutes"],base64.b64decode(args["report"],validate=True),base64.b64decode(args["chart"],validate=True))
        sys.stdout.write(json.dumps(result,separators=(",",":"),ensure_ascii=True,allow_nan=False))
    except (ValueError,KeyError,TypeError,AttributeError,OverflowError,UnicodeError,RecursionError,InvalidOperation,IndexError) as e:
        # No raw source content or private filenames in errors/logs.
        code=str(e.args[0]) if e.args and isinstance(e.args[0],str) and re.fullmatch(r"[a-zA-Z0-9_ ]{1,80}",e.args[0]) else "malformed_source"
        sys.stderr.write(code);sys.exit(2)
