import { chromium } from '@playwright/test';
import binary from '@sparticuz/chromium';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import assert from 'node:assert/strict';
const base='/trading-studio/',dist=resolve('dist');
const mime={'.html':'text/html','.js':'application/javascript','.css':'text/css'};
const server=createServer(async(req,res)=>{try{const p=new URL(req.url,'http://localhost').pathname;if(!p.startsWith(base)){res.writeHead(404);res.end();return}const rel=p.slice(base.length)||'index.html',file=resolve(dist,rel);if(!file.startsWith(dist+'/'))throw Error('bad path');const bytes=await readFile(file);res.writeHead(200,{'Content-Type':mime[extname(file)]??'application/octet-stream'});res.end(bytes)}catch{res.writeHead(404);res.end()}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
let b;
try{
 b=await chromium.launch({executablePath:await binary.executablePath(),args:binary.args,headless:true});
 const page=await b.newPage({viewport:{width:1440,height:900},acceptDownloads:true})
 const errors=[],requests=[];
 page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(!r.url().startsWith(origin)&&!r.url().startsWith('blob:'))requests.push(r.url())})
 await page.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());
 await page.goto(origin+base+'#/review');
 await page.getByRole('heading',{name:'Review desk'}).waitFor();
 const host=page.getByTestId('chart-host'),list=page.getByTestId('drawing-list'),selection=page.getByTestId('selection');
 await page.waitForFunction(()=>JSON.parse(document.querySelector('[data-testid="chart-host"]')?.dataset.projection||'[]').some(s=>s.id==='M1'));
 const proj=async()=>JSON.parse(await host.getAttribute('data-projection'))
 const before=await proj();assert.equal(before.filter(s=>s.kind==='box'&&s.id.startsWith('M')).length,2)
 await page.screenshot({path:'/tmp/backtest_stage07_desktop.png',fullPage:true});
 const geometry=before.find(s=>s.id==='M1'&&s.kind==='box'),line=before.find(s=>s.id==='L1');
 const bounds=await host.boundingBox();
 // Real line/box crossing from the rendered geometry. Choose a point on L1 inside M1.
 let crossing;for(let i=0;i<=100;i++){let a=line.points[0],b=line.points[1],x=a.x+(b.x-a.x)*i/100,y=a.y+(b.y-a.y)*i/100;let [c,d]=geometry.points;if(x>c.x+8&&x<d.x-8&&y>c.y+8&&y<d.y-8){crossing={x,y};break}}
 assert(crossing,'fixture must have an actual line crossing a position box');
 await page.mouse.click(bounds.x+crossing.x,bounds.y+crossing.y)
 await page.waitForFunction(()=>document.querySelector('[data-testid="selection"]').textContent.includes('L1'))
 // Click inside the box away from entry and other lines.
 const currentGeometry=(await proj()).find(s=>s.id==='M1'&&s.kind==='box');const [a,z]=currentGeometry.points;let pt={x:a.x+(z.x-a.x)*.25,y:a.y+(z.y-a.y)*.8};await page.mouse.click(bounds.x+pt.x,bounds.y+pt.y);
 await page.waitForFunction(()=>document.querySelector('[data-testid="selection"]').textContent.includes('M1'),null,{timeout:4000})
 console.log('PASS actual chart primitive line priority over position interior, and box selection');
 await page.getByRole('button',{name:/T02 · SELL/}).click();assert.equal((await list.getByRole('button',{name:/M[12] · mentor/}).count()),2);
 await page.getByText('At entry',{exact:true}).click();await page.waitForTimeout(150);
 assert.equal(await list.getByRole('button',{name:/M[12] · mentor/}).count(),0);assert(!await page.getByText('-12.00 USD',{exact:false}).count());
 assert.match(await page.getByTestId('cutoff').innerText(),/Cutoff 2026-01-28 17:00/);console.log('PASS at-entry cutoffs, outcomes and retrospective drawing suppression');
 await page.getByText('Weekly review',{exact:true}).click();
 await page.getByRole('checkbox',{name:'Mentor positions'}).uncheck();await page.waitForTimeout(100);assert.equal(await list.getByRole('button',{name:/M[12] · mentor/}).count(),0)
 await page.getByRole('checkbox',{name:'Mentor positions'}).check();assert.equal(await list.getByRole('button',{name:/M[12] · mentor/}).count(),2);
 await page.getByText('H4',{exact:true}).click();await page.waitForTimeout(100);assert.match(await page.getByTestId('cutoff').innerText(),/120 complete H4/);
 await page.getByText('H1',{exact:true}).click();
 await page.getByRole('button',{name:'Position',exact:true}).click();await page.getByRole('dialog').waitFor();await page.getByRole('button',{name:'OK',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('[data-testid="drawing-list"]').textContent.includes('draft-'));
 const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Export drafts'}).click()]);const path=await download.path();const payload=JSON.parse(await readFile(path,'utf8'));assert.equal(payload.drawings.length,1);let id=payload.drawings[0].id;
 await page.getByRole('button',{name:'Remove draft'}).click();assert(!((await list.innerText()).includes(id)));
 await page.getByLabel('Inspect draft file').setInputFiles({name:'draft.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(payload))});
 await page.waitForFunction(id=>document.querySelector('[data-testid="drawing-list"]').textContent.includes(id),id);
 await page.getByRole('button',{name:'Next week'}).click();assert(!((await list.innerText()).includes(id)));
 await page.getByRole('button',{name:'Previous week'}).click();assert((await list.innerText()).includes(id));console.log('PASS layers, mentor persistence, H4 display, draft position form, download/import and week isolation')
 const runSelect=page.getByRole('combobox',{name:'Backtest run'});
 await page.locator('.ant-select-selection-item[title="Original 1:1 fixture"]').click();await page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option-content').filter({hasText:'Independent repeat'}).click();await page.getByText('No dataset attached to this independent run.').waitFor();assert(!((await list.innerText()).includes(id)));
 await page.locator('.ant-select-selection-item[title="Independent repeat"]').click();await page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option-content').filter({hasText:'Original 1:1 fixture'}).click();await page.getByTestId('chart-host').waitFor();assert((await list.innerText()).includes(id));console.log('PASS independent-run isolation');
 await page.getByRole('menuitem',{name:'Backtests'}).click();await page.getByText('Independent 1:1 · synthetic fixture',{exact:true}).waitFor();await page.getByText('Independent repeat · empty fixture',{exact:true}).waitFor();
 await page.reload();await page.getByText('Independent 1:1 · synthetic fixture',{exact:true}).waitFor();console.log('PASS Refine Ant Design useTable and hash routing with a non-root base path');
 await page.getByRole('menuitem',{name:'Review desk'}).click();await page.getByTestId('chart-host').waitFor();
 await page.setViewportSize({width:390,height:844});await page.waitForTimeout(300);await page.screenshot({path:'/tmp/backtest_stage07_mobile.png',fullPage:true});
 const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth+1);assert.equal(overflow,false,'mobile horizontal overflow');
 await page.getByRole('button',{name:'Open navigation'}).click();await page.getByRole('menuitem',{name:'Technical evidence'}).last().click();await page.getByRole('heading',{name:'Technical evidence'}).waitFor();
 assert.equal(errors.length,0,errors.join('\n'));assert.equal(requests.length,0,requests.join('\n'));
 console.log('PASS mobile 390px, drawer navigation, no uncaught exceptions, no requests to outside network');
}catch(e){console.error(e);process.exitCode=1;}finally{await b?.close();server.close()}
