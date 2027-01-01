// Aggregate only explicitly reported, closed trade P/L in a single currency.
// Fixed-scale integer arithmetic preserves source decimals. No mark-to-market inference.
type TradeAmount={id:string;state:string;closed_at?:string|null;reported_pnl?:string|null;pnl_currency?:string|null}
const scale=12
const unit=10n**BigInt(scale)
export function decimalUnits(value:string):bigint {
 if(!/^-?\d+(\.\d{1,12})?$/.test(value))throw Error('Unsupported decimal value')
 const negative=value.startsWith('-'),[whole,fraction='']=value.replace(/^-/,'').split('.')
 return (BigInt(whole)*unit+BigInt(fraction.padEnd(scale,'0')))*(negative?-1n:1n)
}
export function decimalText(value:bigint,places=2):string {
 const factor=10n**BigInt(scale-places),abs=value<0n?-value:value,rounded=(abs+factor/2n)/factor
 const digits=rounded.toString().padStart(places+1,'0')
 return (value<0n&&rounded!==0n?'-':'')+(places?digits.slice(0,-places)+'.'+digits.slice(-places):digits)
}
export function tradeMetrics(trades:TradeAmount[],currency:string) {
 const closed=trades.filter(t=>t.state==='closed'&&t.closed_at)
 let wins=0,losses=0,flat=0,unknown=0,net=0n,grossProfit=0n,grossLoss=0n
 const eligible=closed.flatMap(t=>{if(t.pnl_currency!==currency||t.reported_pnl==null){unknown++;return []}try{return [{...t,amount:decimalUnits(t.reported_pnl)}]}catch{unknown++;return []}})
 for(const t of eligible){net+=t.amount;if(t.amount>0n){wins++;grossProfit+=t.amount}else if(t.amount<0n){losses++;grossLoss-=t.amount}else flat++}
 // Group simultaneous closes: source order inside a shared timestamp is unknown.
 const byTime=new Map<number,bigint>()
 for(const t of eligible){const ts=Date.parse(t.closed_at!);if(Number.isFinite(ts))byTime.set(ts,(byTime.get(ts)??0n)+t.amount)}
 let running=0n,peak=0n,drawdown=0n
 const curve=[{time:null as string|null,net:'0.00'}]
 for(const [time,amount] of [...byTime].sort(([a],[b])=>a-b)){running+=amount;if(running>peak)peak=running;if(peak-running>drawdown)drawdown=peak-running;curve.push({time:new Date(time).toISOString(),net:decimalText(running)})}
 const known=eligible.length
 return {total:trades.length,closed:closed.length,known,unknown,wins,losses,flat,net:decimalText(net),grossProfit:decimalText(grossProfit),grossLoss:decimalText(grossLoss),winRate:known?(wins/known*100).toFixed(1)+'%':'—',profitFactor:grossLoss>0n?decimalText(grossProfit*unit/grossLoss):grossProfit>0n?'∞':'—',drawdown:decimalText(drawdown),curve}
}
