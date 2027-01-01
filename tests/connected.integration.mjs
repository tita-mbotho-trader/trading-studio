import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from '@playwright/test';
import binary from '@sparticuz/chromium';
import {createClient} from '@supabase/supabase-js';
import {createStudioServer} from '../server/studio-server.mjs';
import {fixtures} from './import-fixtures.mjs';
const {API_URL,ANON_KEY,SERVICE_ROLE_KEY,STUDIO_RECOVERY_DIR}=process.env;
assert.equal(process.env.STUDIO_DISPOSABLE_RECOVERY,'1');assert.equal(process.env.GITHUB_ACTIONS,'true');
const users=JSON.parse(await readFile(join(STUDIO_RECOVERY_DIR,'drill.json'),'utf8'));
const server=createStudioServer({url:API_URL,publishableKey:ANON_KEY,serviceKey:SERVICE_ROLE_KEY});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port+'/trading-studio/';
const config=await (await fetch(origin+'api/config')).json();assert.equal(config.publishableKey,ANON_KEY);assert(!JSON.stringify(config).includes(SERVICE_ROLE_KEY));
const denied=await fetch(origin+'api/status',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});assert.equal(denied.status,401);
const originDenied=await fetch(origin+'api/config',{headers:{Origin:'https://malicious.invalid'}});assert.equal(originDenied.status,403);
const browser=await chromium.launch({executablePath:await binary.executablePath(),args:binary.args,headless:true});
let stage='login';
const errors=[];
const connected=(p)=>p.getByRole('combobox',{name:'Connected backtest',exact:true});
async function signIn(p,who){
 p.on('pageerror',e=>errors.push(e.message));
 await p.goto(origin+'#/connected');await p.getByRole('button',{name:'Sign in',exact:true}).waitFor();
 await p.getByLabel('Email',{exact:true}).fill(who.email);
 await p.getByLabel('Password',{exact:true}).fill(who.password);
 await p.getByRole('button',{name:'Sign in',exact:true}).click();
 await p.getByRole('heading',{name:'Backtests',exact:true}).waitFor({timeout:30000});
 await p.getByRole('button',{name:'New backtest'}).waitFor();
}
const dd=async(p,label,match)=>{
 await p.getByRole('combobox',{name:label,exact:true}).locator('xpath=ancestor::div[contains(concat(" ",normalize-space(@class)," ")," ant-select ")][1]').click();
 await p.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option-content').filter({hasText:match}).first().click();
};
const save=async p=>{await p.getByRole('button',{name:'Save review change'}).click();await p.getByText('Review saved. Original evidence unchanged.',{exact:true}).waitFor({timeout:30000})};
const p=await browser.newPage({viewport:{width:1440,height:920}});
 // Let the actual authenticated network request complete, then simulate a lost response
 // at the fetch boundary. Native fetch is wrapped before the Supabase client captures it.
 await p.addInitScript(()=>{
  const realFetch=globalThis.fetch.bind(globalThis);
  globalThis.__studioDropNextReviewResponse=false;
  globalThis.__studioDroppedReviewResponse=false;
  globalThis.fetch=async(input,init)=>{
   const response=await realFetch(input,init);
   const url=typeof input==='string'?input:input instanceof URL?input.href:input.url;
   const method=(init?.method??(input instanceof Request?input.method:'GET')).toUpperCase();
   if(globalThis.__studioDropNextReviewResponse&&method==='POST'&&new URL(url,location.href).pathname.endsWith('/rpc/save_review_commit')&&response.ok){
    globalThis.__studioDropNextReviewResponse=false;
    globalThis.__studioDroppedReviewResponse=true;
    throw new TypeError('Synthetic response lost after confirmed server success');
   }
   return response;
  };
 });
try{
 await signIn(p,users.a);
 stage='create run';
 await p.getByRole('button',{name:'New backtest'}).click({timeout:30000});
 await p.getByLabel('Start UTC',{exact:true}).fill('2026-06-01T00:00');
 await p.getByLabel('End UTC (exclusive)',{exact:true}).fill('2026-06-01T04:00');
 await p.getByLabel('Experiment',{exact:true}).selectOption('independent_retest');
 await p.getByLabel('Predecessor (required for retests; blank for original)',{exact:true}).locator('option').nth(1).waitFor({state:'attached'});
 const prev=await p.getByLabel('Predecessor (required for retests; blank for original)',{exact:true}).locator('option').nth(1).getAttribute('value');
 await p.getByLabel('Predecessor (required for retests; blank for original)',{exact:true}).selectOption(prev);
 await p.getByRole('button',{name:'Create draft',exact:true}).click();
 await p.getByText('Import original evidence',{exact:true}).waitFor({timeout:30000});
 stage='upload and validate';
 const f=fixtures();
 await p.getByLabel('Chart file',{exact:true}).setInputFiles({name:'chart.json',mimeType:'application/json',buffer:f.chart});
 await p.getByLabel('Report file',{exact:true}).setInputFiles({name:'report.html',mimeType:'text/html',buffer:f.report});
 await p.getByRole('button',{name:'Stage files',exact:true}).click();
 await p.getByRole('button',{name:'Upload and validate'}).click({timeout:30000});
 await p.getByText('Validated digest:',{exact:false}).waitFor({timeout:30000});
 assert.equal(await p.getByRole('button',{name:'Publish backtest'}).isEnabled(),false);
 await p.getByRole('checkbox',{name:'I confirm these counts and original source files.'}).check();
 await p.getByRole('button',{name:'Publish backtest'}).click();
 await p.getByRole('button',{name:'Prepare review weeks'}).click({timeout:30000});
 await p.getByTestId('connected-cutoff').waitFor({timeout:30000});
 await p.waitForFunction(()=>document.querySelector('[data-testid="connected-cutoff"]')?.textContent.includes('3 complete H1'));
 stage='weekly review';
 await p.getByRole('button',{name:'Edit weekly summary'}).click();
 await p.getByLabel('Weekly summary',{exact:true}).fill('Synthetic connected review summary');
 await save(p);
 await dd(p,'Select actual trade','A · buy');
 await p.getByRole('button',{name:'Assess trade'}).click();await p.getByLabel('Rationale',{exact:true}).fill('Synthetic assessment');
 await p.getByLabel('Setup classification',{exact:true}).selectOption('valid');await save(p);
 await p.getByRole('button',{name:'Mentor position'}).click();
 await p.getByLabel('Display end UTC',{exact:true}).fill('2026-06-01T01:30');await p.getByLabel('Stop loss',{exact:true}).fill('1.099');await p.getByLabel('Take profit',{exact:true}).fill('1.102');await save(p);
 await p.getByText(/mentor · /).first().waitFor();
 await p.getByRole('button',{name:'Enter drawing coordinates'}).click();
 await p.getByLabel('Price or first anchor price',{exact:true}).fill('1.101');await save(p);
 await p.getByText(/draft · /).first().waitFor();
 stage='uncertain response and exact retry';
 await p.getByRole('button',{name:'Add lesson'}).click();
 await p.getByLabel('Lesson title',{exact:true}).fill('Synthetic persistence lesson');
 await p.getByLabel('Observation',{exact:true}).fill('Original source remained unchanged.');
 const requests=[];
 const capture=r=>{if(r.method()==='POST'&&new URL(r.url()).pathname.endsWith('/rpc/save_review_commit'))requests.push(r.postData())};
 p.on('request',capture);
 await p.evaluate(()=>{globalThis.__studioDropNextReviewResponse=true});
 await p.getByRole('button',{name:'Save review change'}).click();
 await p.getByRole('button',{name:'Retry save',exact:true}).waitFor({timeout:30000});
 assert(await p.evaluate(()=>globalThis.__studioDroppedReviewResponse));
 assert.equal(requests.length,1);
 const sent=requests[0];
 await p.getByRole('button',{name:'Retry save',exact:true}).click();
 await p.getByText('Review saved. Original evidence unchanged.',{exact:true}).waitFor({timeout:30000});
 assert.equal(requests.length,2);
 const retried=requests[1];
 p.off('request',capture);
 assert.deepEqual(JSON.parse(retried),JSON.parse(sent));assert.equal(await p.getByText('Synthetic persistence lesson',{exact:true}).count(),1);
 stage='blind cutoffs and checkpoint';
 await dd(p,'Review mode','At entry');await p.waitForFunction(()=>document.querySelector('[data-testid="connected-cutoff"]')?.textContent.includes('1 complete H1'));
 assert.equal(await p.getByText('Synthetic persistence lesson',{exact:true}).count(),0);assert.equal(await p.getByText(/Reported P\/L:/).count(),0);
 await dd(p,'Review stage','Stage 4');
 await p.getByRole('button',{name:'Save resume point'}).click();
 await p.getByText(/Review cursor saved/).waitFor({timeout:30000});
 // Locate committed run from authenticated API without using service credentials in browser.
 const api=createClient(API_URL,ANON_KEY,{db:{schema:'api'},auth:{autoRefreshToken:false,persistSession:false}});
 const auth=await api.auth.signInWithPassword({email:users.a.email,password:users.a.password});assert(!auth.error);
 const r=await api.from('backtest_run').select('run_id,head_seq').eq('experiment_kind','independent_retest').eq('source_adapter','jforex-v1').eq('test_end','2026-06-01T04:00:00Z').single();assert(!r.error);
 const id=r.data.run_id;
 stage='fresh session resume';
 const q=await browser.newPage({viewport:{width:1440,height:920}});await signIn(q,users.a);
 // Search the full owner-scoped run list, not just the currently rendered virtual options.
 await connected(q).fill(id.slice(0,8));
 await q.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option-content').filter({hasText:id.slice(0,8)}).first().click({timeout:30000});
 await q.waitForFunction(()=>document.querySelector('[data-testid="connected-cutoff"]')?.textContent.includes('1 complete H1'),null,{timeout:30000});
 assert.equal(await q.getByText('Synthetic persistence lesson',{exact:true}).count(),0);
 await dd(q,'Review mode','Weekly review');await q.getByText('Synthetic persistence lesson',{exact:true}).waitFor();
 assert.equal(await q.getByTestId('week-summary').innerText(),'Synthetic connected review summary');
 await q.getByText(/mentor · /).first().waitFor();await q.getByText(/draft · /).first().waitFor();
 await q.setViewportSize({width:390,height:844});await q.waitForTimeout(250);assert.equal(await q.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
 stage='foreign owner';
 const foreign=await browser.newPage();await signIn(foreign,users.b);await connected(foreign).fill(id.slice(0,8));await foreign.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-empty').waitFor();
 assert.equal(await foreign.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').getByText(id.slice(0,8),{exact:false}).count(),0);
 assert.equal(errors.length,0,errors.join('\n'));
 console.log('PASS connected browser: authenticated run create, immutable file import/confirmation, weekly summary, assessment, mentor, drawing, lesson, lost-response retry, cutoff, fresh-session checkpoint resume, mobile and foreign owner isolation');
}catch(e){let detail=String(e);for(const account of [users.a,users.b])for(const secret of [account.email,account.password])detail=detail.replaceAll(secret,'[redacted]');console.error('Connected browser failed at '+stage+': '+detail.slice(0,1200));process.exitCode=1}finally{await browser.close();server.close()}
