import test from 'node:test';
import assert from 'node:assert/strict';
import {parseImportFiles as pythonParser} from '../server/import-worker.mjs';
import {parseImport} from '../db/supabase/functions/_shared/import-parser.mjs';
const parseImportFiles=process.env.STUDIO_PORTABLE_PARSER==='1'?parseImport:pythonParser;
import {chartFixture,reportFixture,mt5ReportFixture,fixtures} from './import-fixtures.mjs';
const read=(chart,report,adapter='jforex-v1',offset=0)=>parseImportFiles(adapter,offset,Buffer.from(typeof chart==='string'?chart:JSON.stringify(chart)),Buffer.from(typeof report==='string'?report:JSON.stringify(report)));
test('JForex exact facts, two same-time trades, drawings, gap and separate price evidence',()=>{
 const f=fixtures(),p=parseImportFiles('jforex-v1',0,f.chart,f.report);
 assert.equal(p.trades.length,2);assert.deepEqual(p.trades.map(t=>t.key),['A','B']);
 assert.equal(p.trades[0].entry,'1.1');assert.equal(p.trades[0].summary_entry,'1.1001');assert.equal(p.trades[0].pnl,'17.125');
 assert.equal(p.trades[0].units,'8650');assert.equal(p.bars.length,3);assert.equal(p.meta.chart.chart_gaps,1);
 assert.equal(p.drawings.length,3);assert.equal(p.drawings[1].status,'unsupported');assert.equal(p.drawings[2].plan.risk_value,'0.5');
 assert.ok(p.meta.warnings.includes('summary_entry_differs_from_original_fill'));
});
test('proposed MT5 contract; native format not presumed',()=>{
 const p=read(chartFixture('mt5-v1'),mt5ReportFixture(),'mt5-v1');
 assert.equal(p.trades[0].entry,'1.10001');assert.equal(p.trades[0].pnl,'1.14');assert.equal(p.trades[0].key,'101');
});
for(const [name,mut] of [
 ['duplicate bar',c=>c.bars.splice(1,0,c.bars[0])],
 ['invalid OHLC',c=>c.bars[0][2]='1.00000'],
 ['mismatched currency',c=>c.replay_currency='ZAR'],
 ['precision overflow',c=>c.bars[0][1]='1.10000000000001'],
 ['incorrect plan geometry',c=>c.position_sketch.boxes[0].sl='1.12'],
 ['unknown chart version',c=>c.schema='unknown'],
]){
 test(name,()=>{const c=chartFixture();mut(c);assert.throws(()=>read(c,reportFixture()));});
}
test('duplicate JSON properties, unrecognized timezone, incomplete report and open positions rejected',()=>{
 assert.throws(()=>read(JSON.stringify(chartFixture()).replace('"instrument":','"instrument":"EUR/USD","instrument":'),reportFixture()));
 assert.throws(()=>read(chartFixture(),reportFixture(),'jforex-v1',900));
 assert.throws(()=>read(chartFixture(),reportFixture().replace('Order [B, EUR/USD, BUY, 8650 at 1.10000] filled','invalid fill')));
 const m=mt5ReportFixture();m.open_count=1;assert.throws(()=>read(chartFixture('mt5-v1'),m,'mt5-v1'));
});
test('JForex omits final cell and row tags in a report table; no loss of facts',()=>{
 const raw=reportFixture();const incomplete=raw.replace("</td></tr></table>","</table>");
 assert.deepEqual(read(chartFixture(),incomplete).trades,read(chartFixture(),raw).trades);
 assert.throws(()=>read(chartFixture(),raw.replace('</table>','')));
});
test('overnight-adjusted close basis requires matched summary and corroborating overnight event',()=>{
 const raw=reportFixture().replace('Position [A, EUR/USD, BUY, 8650 at 1.10000]','Position [A, EUR/USD, BUY, 8650 at 1.10010]');
 assert.throws(()=>read(chartFixture(),raw),/unreconciled_close_basis/);
 const ev='<tr><td>2026-06-01 01:30:00</td><td>Overnights</td><td>Overnight swap [-1.0] points applied to position [A, EUR/USD, BUY, 8650.0]</td></tr>';
 const report=raw.replace('</table></body>',ev+'</table></body>');
 const p=read(chartFixture(),report);
 assert.equal(p.trades[0].entry,'1.1');assert.equal(p.trades[0].summary_entry,'1.1001');assert.ok(p.meta.warnings.includes('overnight_adjusted_close_basis_preserved'));
 assert.throws(()=>read(chartFixture(),report.replace('position [A,','position [B,')),/unreconciled_close_basis/);
 assert.throws(()=>read(chartFixture(),report.replace('8650 at 1.10010]','8650 at 1.10020]')),/unreconciled_close_basis/);
});
test('native double anchor rounds display coordinate only, with original source lexeme retained',()=>{
 const c=chartFixture();c.native_drawings[0].points[0][1]='1.1234567890123456';
 const p=read(c,reportFixture());
 assert.equal(p.drawings[0].anchors[0].price,'1.123456789012');
 assert.equal(p.drawings[0].raw.points[0][1],'1.1234567890123456');
 assert.ok(p.meta.warnings.includes('native_drawing_anchor_rounded_for_display_raw_preserved'));
 c.bars[0][1]='1.1234567890123456';assert.throws(()=>read(c,reportFixture()),/decimal_precision_exceeded/);
});
