// Runs under Deno with the same import map as the hosted function.
import {parseImport} from '../db/supabase/functions/_shared/import-parser.mjs';
import {chartFixture,reportFixture,mt5ReportFixture} from './import-fixtures.mjs';
function matchesTrade(value: unknown, entry: string, pnl?: string): boolean {
 return typeof value==='object' && value!==null && 'entry' in value && value.entry===entry
   && (pnl===undefined || ('pnl' in value && value.pnl===pnl));
}
Deno.test('Deno runtime parses both source contracts',()=>{
 const enc=new TextEncoder();
 const j=parseImport('jforex-v1',0,enc.encode(JSON.stringify(chartFixture())),enc.encode(reportFixture()));
 if(!Array.isArray(j.bars)||!Array.isArray(j.trades)||j.bars.length!==3||j.trades.length!==2||!matchesTrade(j.trades[0],'1.1','17.125'))throw Error('JForex runtime mismatch');
 const m=parseImport('mt5-v1',0,enc.encode(JSON.stringify(chartFixture('mt5-v1'))),enc.encode(JSON.stringify(mt5ReportFixture())));
 if(!Array.isArray(m.trades)||m.trades.length!==1||!matchesTrade(m.trades[0],'1.10001'))throw Error('MT5 runtime mismatch');
});
