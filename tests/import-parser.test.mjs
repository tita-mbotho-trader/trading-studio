import test from 'node:test';
import assert from 'node:assert/strict';
import {parseImportFiles} from '../server/import-worker.mjs';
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
