// Fully synthetic evidence. No user records or exported historical prices.
const start=Date.parse('2026-06-01T00:00:00Z'), hour=3600000,end=start+4*hour;
const stamp=h=>'2026-06-01 0'+h+':00:00';
const table=rows=>'<table>'+rows.map(r=>'<tr>'+r.map(v=>'<td>'+v+'</td>').join('')+'</tr>').join('')+'</table>';
export function chartFixture(adapter='jforex-v1'){
 return {schema:adapter==='jforex-v1'?'position_sketch_chart_export_v1':'trading_studio_mt5_chart_v1',instrument:'EUR/USD',replay_currency:'USD',period:'H1',period_ms:hour,offer_side:'BID',price_digits:5,start_ms:start,requested_start_ms:start,end_ms:end,captured_at:end+1000,
 bars:[0,1,3].map(h=>[start+h*hour,'1.10000','1.10300','1.09900','1.10200','100']),
 native_drawings:[{key:'line-a',type:'HLINE',points:[[start,'1.1']],color:'#888888',style:'solid',locked:false},{key:'marker-a',type:'TIMEMARKER',points:[[start,null]]}],
 position_sketch:{hide_all:false,boxes:[{id:1,side:'BUY',start:start+hour,end:start+2*hour,entry:'1.1',sl:'1.098',tp:'1.102',locked:true,hidden:false,risk_settings:{basis:'MANUAL',percent:true,risk:'0.5',manual_balance:'5000'}}]},warnings:[]};
}
export function reportFixture(){
 const trades=['A','B'].map(k=>[k,'BUY','0.00865',stamp(1),stamp(2),'1.10010','1.10200','17.125','20']);
 const events=['A','B'].flatMap(k=>[[stamp(1),'Order filled',`Order [${k}, EUR/USD, BUY, 8650 at 1.10000] filled`],[stamp(2),'Position closed',`Position [${k}, EUR/USD, BUY, 8650 at 1.10000] closed by Take profit, amount 8650 at 1.10200`]]);
 return '<html><body>Report for EUR/USD instrument(s) from '+stamp(0)+' to '+stamp(4)+table([['Account Currency','USD'],['Initial Equity',"5'000"],['Final Equity','5034.25']])+table([['First tick time',stamp(0)],['Last tick time',stamp(4)],['Closed positions','2']])+table([['Label','Direction','Amount','Open date','Close date','Open price','Close price','Profit/Loss','Profit/Loss in pips'],...trades])+table([['Time','Event type','Event text'],...events])+'</body></html>';
}
export function mt5ReportFixture(){
 return {schema:'trading_studio_mt5_report_v1',instrument:'EUR/USD',currency:'USD',start:new Date(start).toISOString(),end:new Date(end).toISOString(),initial_equity:'5000',final_equity:'5001.14',closed_count:1,open_count:0,positions:[{key:'101',side:'buy',opened:new Date(start+hour).toISOString(),closed:new Date(start+2*hour).toISOString(),entry:'1.10001',exit:'1.10200',units:'1000',pnl:'1.14',pips:'19.9',reason:'take_profit'}]};
}
export function fixtures(adapter='jforex-v1'){
 return {chart:Buffer.from(JSON.stringify(chartFixture(adapter))),report:Buffer.from(adapter==='jforex-v1'?reportFixture():JSON.stringify(mt5ReportFixture()))};
}
