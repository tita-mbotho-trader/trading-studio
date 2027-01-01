import {test} from 'node:test'
import assert from 'node:assert/strict'
import {decimalUnits,decimalText,tradeMetrics} from '../src/metrics.ts'
const t=(id,pnl,closed_at='2026-06-01T01:00:00Z',currency='USD',state='closed')=>({id,reported_pnl:pnl,closed_at,pnl_currency:currency,state})
test('exact decimals and rounding',()=>{assert.equal(decimalText(decimalUnits('0.1')+decimalUnits('0.2')),'0.30');assert.equal(decimalText(decimalUnits('-0.005')),'-0.01')})
test('only reported closed trades of matching currency, groups simultaneous closes',()=>{const a=tradeMetrics([t('a','-25'),t('b','25'),t('c','-10','2026-06-02'),t('d',null),t('e','100','2026-06-01','EUR'),t('f','5',null,'USD','open')],'USD');assert.equal(a.net,'-10.00');assert.equal(a.unknown,2);assert.equal(a.known,3);assert.equal(a.drawdown,'10.00');assert.equal(a.profitFactor,'0.71');assert.equal(a.curve.length,3)})
