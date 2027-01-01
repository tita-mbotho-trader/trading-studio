// UI smoke against synthetic REST responses. Real Supabase contract is exercised separately.
import {chromium} from '@playwright/test';
import binary from '@sparticuz/chromium';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import assert from 'node:assert/strict';
const base='/trading-studio/',dist=resolve('dist'),json=(res,p)=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(p))};
const user={id:'00000000-0000-0000-0000-000000000001',email:'fixture@example.test',aud:'authenticated',role:'authenticated',app_metadata:{},user_metadata:{},created_at:'2026-01-01T00:00:00Z'};
const token=role=>['eyJhbGciOiJub25lIn0',Buffer.from(JSON.stringify({role,sub:user.id,exp:Math.floor(Date.now()/1000)+3600})).toString('base64url'),'synthetic'].join('.');
const run={run_id:'00000000-0000-0000-0000-000000000002',project_id:'p',instrument_spec_id:'spec',test_start:'2026-06-01T00:00:00Z',test_end:'2026-06-08T00:00:00Z',rr_risk:'1',rr_reward:'1',experiment_kind:'original',account_currency:'USD',initial_balance:'5000',state:'ready',head_seq:'4',source_adapter:'jforex-v1'};
const trade={id:'t1',source_trade_key:'T01',side:'buy',state:'closed',opened_at:'2026-06-01T02:00:00Z',closed_at:'2026-06-01T03:00:00Z',entry_price:'1.10000',exit_price:'1.10200',reported_pnl:'25.00',pnl_currency:'USD'};
const views={backtest_run:[run],project:[{id:'p',name:'Synthetic project',status:'active'}],instrument_spec_version:[{id:'spec',instrument_id:'eur',price_digits:5}],instrument:[{id:'eur',symbol:'EUR/USD'}],actual_trade:[trade],cleaned_actual_trade:[trade],review_week:[{id:'week',week_index:1,week_start:run.test_start,week_end:run.test_end}],current_review_week:[{root_id:'week',state:'reviewed'}],run_lesson:[{id:'lesson',category:'technical',week_id:'week'}],current_run_lesson:[{root_id:'lesson',state:'active',title:'Synthetic lesson',classification:'finding',observation:'Evidence retained'}]};
const server=createServer(async(req,res)=>{try{
 const url=new URL(req.url,'http://localhost'),path=url.pathname;
 if(path===base+'api/config')return json(res,{url:origin,publishableKey:token('anon')});
 if(path==='/auth/v1/token')return json(res,{access_token:token('authenticated'),token_type:'bearer',expires_in:3600,expires_at:Math.floor(Date.now()/1000)+3600,refresh_token:'synthetic-refresh',user});
 if(path==='/rest/v1/rpc/save_application_change'){const chunks=[];for await(const chunk of req)chunks.push(chunk);const request=JSON.parse(Buffer.concat(chunks).toString());assert.equal(request.p_run,run.run_id);assert.equal(request.p_expected_head,run.head_seq);assert.equal(request.p_change.trade_id,trade.id);assert(request.p_change.reason);const exclude=request.p_change.disposition==='exclude';run.head_seq=String(Number(run.head_seq)+1);views.cleaned_actual_trade=exclude?[]:[trade];views.review_decision=[{id:'decision1',trade_id:trade.id,purpose:'cleaned_baseline'}];views.current_review_decision=[{root_id:'decision1',status:'active',disposition:request.p_change.disposition,reason:request.p_change.reason}];return json(res,{head_seq:run.head_seq,committed_seq:run.head_seq,replayed:false})}
 if(path.startsWith('/rest/v1/')){const rows=views[path.split('/').at(-1)]??[];return json(res,req.headers.accept?.includes('vnd.pgrst.object')?rows[0]:rows)}
 if(!path.startsWith(base))throw Error('path');const file=resolve(dist,path.slice(base.length)||'index.html');if(!file.startsWith(dist+'/'))throw Error('path');res.setHeader('Content-Type',({'.html':'text/html','.js':'application/javascript','.css':'text/css'})[extname(file)]??'application/octet-stream');res.end(await readFile(file))
 }catch{res.writeHead(404);res.end()}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
let browser;
try{browser=await chromium.launch({executablePath:await binary.executablePath(),args:binary.args,headless:true});const p=await browser.newPage({viewport:{width:1440,height:900}});
 const errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.goto(origin+base+'#/connected/overview');await p.getByLabel('Email',{exact:true}).fill(user.email);await p.getByLabel('Password',{exact:true}).fill('fixture');await p.getByRole('button',{name:'Sign in',exact:true}).click();
 await p.getByText('Synthetic lesson',{exact:true}).waitFor({timeout:15000});
 // Approved Stage 06 desktop shell: full-height navy rail, white top bar and readable SVG icons.
 const layout=await p.evaluate(()=>{const nav=document.querySelector('.app-nav'),top=document.querySelector('.app-topbar');return {navColor:getComputedStyle(nav).backgroundColor,navTop:nav.getBoundingClientRect().top,topColor:getComputedStyle(top).backgroundColor,topLeft:top.getBoundingClientRect().left,navRight:nav.getBoundingClientRect().right,icons:nav.querySelectorAll('button svg').length}});
 assert.equal(layout.navColor,'rgb(16, 29, 45)');assert.equal(layout.topColor,'rgb(255, 255, 255)');assert.equal(layout.navTop,0);assert.equal(layout.topLeft,layout.navRight);assert.equal(layout.icons,8);
 if(process.env.STUDIO_UI_QA_SCREENSHOT)await p.screenshot({path:process.env.STUDIO_UI_QA_SCREENSHOT,fullPage:true});
 const picker=p.getByRole('combobox',{name:'Connected backtest',exact:true});
 await picker.fill(run.run_id.slice(0,8));
 await p.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option-content').filter({hasText:run.run_id.slice(0,8)}).first().click();
 const nav=label=>p.getByRole('button',{name:label,exact:true}).click();
 await nav('Trade history');await p.getByText('T01',{exact:true}).waitFor();
 await p.getByRole('button',{name:'Exclude',exact:true}).click();await p.getByLabel('Reason / observation').fill('Synthetic test exclusion');await p.getByRole('button',{name:'Save',exact:true}).click();await p.getByRole('button',{name:'Reinclude',exact:true}).waitFor();await p.getByRole('button',{name:'Reinclude',exact:true}).click();await p.getByLabel('Reason / observation').fill('Synthetic reinclusion');await p.getByRole('button',{name:'Save',exact:true}).click();await p.getByRole('button',{name:'Exclude',exact:true}).waitFor();
 await nav('Analytics');await p.getByText('25.00 USD',{exact:true}).first().waitFor();
 await nav('Lessons learnt');await p.getByText('Synthetic lesson',{exact:true}).waitFor();
 await nav('News & research');await p.getByText('Recorded news events',{exact:true}).waitFor();await p.getByRole('button',{name:'Add news event',exact:true}).click();await p.getByLabel('Event title').fill('Synthetic event');await p.getByRole('button',{name:'Cancel',exact:true}).click();
 await nav('Settings & export');await p.getByRole('button',{name:'Export review snapshot'}).waitFor();
 await p.setViewportSize({width:390,height:844});await p.waitForTimeout(200);assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
 await p.getByRole('button',{name:'Menu',exact:true}).click();
 await p.getByRole('button',{name:'Overview',exact:true}).click();
 await p.getByText('Synthetic lesson',{exact:true}).waitFor();
 assert.equal(await p.getByRole('button',{name:'Menu',exact:true}).getAttribute('aria-expanded'),'false');
 assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
 assert.equal(errors.length,0,errors.join('\n'));console.log('PASS authenticated application navigation, owner-read views, analytics, trade history, lessons, research, export surface and mobile layout (synthetic HTTP)');
}catch(e){console.error(String(e));process.exitCode=1}finally{await browser?.close();server.close()}
