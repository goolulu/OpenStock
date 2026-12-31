// Isolated real HTTP + Worker + JSON-RPC integration. Synthetic Yahoo over
// a loopback-only CONNECT proxy and temporary test CA (no system trust change).
// No upstream internet inference, broker account, or production records.
import {fileURLToPath} from 'node:url';
import {MongoMemoryServer} from 'mongodb-memory-server-core';
import {MongoClient} from 'mongodb';
import {WebSocketServer} from 'ws';
import {spawn,execFileSync} from 'node:child_process';
import {createServer as tcpServer,connect} from 'node:net';
import {createServer as httpServer} from 'node:http';
import {createServer as httpsServer} from 'node:https';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {randomUUID,randomBytes} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
const root=fileURLToPath(new URL('..',import.meta.url));
const host=process.env.SMOKE_TAILNET_IP;
if(!host||!/^100\.(6[4-9]|[789]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}$/.test(host))throw Error('Set SMOKE_TAILNET_IP to a local Tailscale IPv4.');
const day=d=>d.toISOString().slice(0,10),add=(d,n)=>day(new Date(Date.parse(d)+n*86400000)),wd=d=>new Date(d).getUTCDay(),fmt=(y,m,d)=>day(new Date(Date.UTC(y,m-1,d)));
const nth=(y,m,w,n)=>{const f=fmt(y,m,1);return add(f,(w-wd(f)+7)%7+7*(n-1));};
const last=(y,m,w)=>{const d=fmt(y,m+1,0);return add(d,-((wd(d)-w+7)%7));};
const observe=d=>wd(d)===6?add(d,-1):wd(d)===0?add(d,1):d;
function east(y){const a=y%19,b=Math.floor(y/100),c=y%100,d=Math.floor(b/4),e=b%4,f=Math.floor((b+8)/25),g=Math.floor((b-f+1)/3),h=(19*a+b-d-g+15)%30,i=Math.floor(c/4),k=c%4,l=(32+2*e+2*i-h-k)%7,m=Math.floor((a+11*h+22*l)/451),month=Math.floor((h+l-7*m+114)/31);return fmt(y,month,(h+l-7*m+114)%31+1);}
const ny=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()),end=add(ny,-1),year=Number(end.slice(0,4)),holidays=new Set();
for(let y=year-5;y<=year;y++){const n=fmt(y,1,1);for(const d of [wd(n)===0?add(n,1):n,nth(y,1,1,3),nth(y,2,1,3),add(east(y),-2),last(y,5,1),observe(fmt(y,7,4)),nth(y,9,1,1),nth(y,11,4,4),observe(fmt(y,12,25)),...(y>=2022?[observe(fmt(y,6,19))]:[]),...(y===2025?['2025-01-09']:[])])holidays.add(d);}
const dates=[];for(let d=fmt(year-4,1,1);d<=end;d=add(d,1))if(wd(d)>0&&wd(d)<6&&!holidays.has(d))dates.push(d);
const full=dates.map((date,i)=>{const c=150+Math.sin(i/4)*8+Math.sin(i/18)*6+i*.015;return {date,open:c,high:c+.4,low:c-.4,close:c,volume:1000000+(i%21===0?1000000:0)};});
const temp=mkdtempSync(join(tmpdir(),'chart-v2-')),key=join(temp,'key.pem'),cert=join(temp,'cert.pem');
execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-keyout',key,'-out',cert,'-subj','/CN=query1.finance.yahoo.com','-addext','subjectAltName=DNS:query1.finance.yahoo.com'],{stdio:'ignore'});
const market=httpsServer({key:readFileSync(key),cert:readFileSync(cert)},(req,res)=>{
 const u=new URL(req.url,'https://query1.finance.yahoo.com'),symbol=decodeURIComponent(u.pathname.split('/').at(-1));const from=Number(u.searchParams.get('period1'))*1000,to=Number(u.searchParams.get('period2'))*1000;
 const b=full.filter(x=>(!from||Date.parse(x.date+'T15:00:00Z')>=from)&&(!to||Date.parse(x.date+'T15:00:00Z')<to));
 const quote=Object.fromEntries(['open','high','low','close','volume'].map(k=>[k,b.map(x=>x[k])]));
 const body={chart:{result:[{meta:{currency:'USD',instrumentType:'EQUITY',exchangeTimezoneName:'America/New_York',dataGranularity:'1d',symbol,regularMarketTime:Date.parse(b.at(-1)?.date+'T21:00:00Z')/1000},timestamp:b.map(x=>Date.parse(x.date+'T15:00:00Z')/1000),indicators:{quote:[quote],adjclose:[{adjclose:b.map(x=>x.close)}]},events:{}}]}};
 res.setHeader('content-type','application/json');res.end(JSON.stringify(body));});
await new Promise(r=>market.listen(0,'127.0.0.1',r));
const proxy=httpServer((_,res)=>{res.writeHead(403).end();});const sockets=new Set();proxy.on('connect',(req,a,head)=>{
 if(req.url!=='query1.finance.yahoo.com:443'){a.end('HTTP/1.1 403 Forbidden\r\n\r\n');return;}
 const b=connect(market.address().port,'127.0.0.1',()=>{a.write('HTTP/1.1 200 Connection Established\r\n\r\n');if(head.length)b.write(head);a.pipe(b).pipe(a);});
 for(const s of [a,b]){sockets.add(s);s.on('close',()=>sockets.delete(s));s.on('error',()=>s.destroy());}
 });await new Promise(r=>proxy.listen(0,'127.0.0.1',r));
const mongo=await MongoMemoryServer.create(),client=new MongoClient(mongo.getUri('chart_v2_smoke'));await client.connect();
const l=tcpServer();l.listen(0,'127.0.0.1');await once(l,'listening');const port=l.address().port;l.close();await once(l,'close');const origin='http://127.0.0.1:'+port;
const token=randomBytes(32).toString('hex'),ws=new WebSocketServer({host,port:0,verifyClient:info=>info.req.headers.authorization==='Bearer '+token});await once(ws,'listening');let app,worker,tail='',turns=0;
const env={PATH:process.env.PATH,HOME:process.env.HOME,LANG:process.env.LANG,NODE_ENV:'production',NEXT_TELEMETRY_DISABLED:'1',MONGODB_URI:mongo.getUri('chart_v2_smoke'),BETTER_AUTH_SECRET:'synthetic-smoke-only-not-a-real-secret-123456789',BETTER_AUTH_URL:origin,IBKR_FLEX_ENCRYPTION_KEY:'synthetic-flex-not-a-real-secret-123456789',OPENSTOCK_MARKET_PRICE_SOURCE:'yahoo',YAHOO_FINANCE_PROXY_URL:'http://127.0.0.1:'+proxy.address().port,NODE_EXTRA_CA_CERTS:cert};
ws.on('connection',sock=>sock.on('message',raw=>{const m=JSON.parse(String(raw));try{
 const send=result=>sock.send(JSON.stringify({id:m.id,result}));
 if(m.method==='initialize')send({});
 if(m.method==='thread/start'){assert.equal(m.params.sandbox,'read-only');assert.equal(m.params.approvalPolicy,'never');assert.equal(m.params.config.features.shell_tool,false);assert.equal(m.params.config.features.plugins,false);send({thread:{id:randomUUID()},sandbox:{type:'readOnly',networkAccess:false},approvalPolicy:'never',model:'fixture-v2'});}
 if(m.method==='mcpServerStatus/list')send({data:[],nextCursor:null});
 if(m.method==='turn/start'){const text=m.params.input[0].text;assert(text.includes('AI K线 V2'));assert(!text.includes(token));assert(m.params.outputSchema.properties.daily.properties.selections);turns++;
 const daily=JSON.parse(text.split('\n日线:')[1].split('\n周线:')[0]),weekly=JSON.parse(text.split('\n周线:')[1]);
 const p=d=>({summary:'Fixture research',keyLevels:[],signal:{direction:'HOLD',rationale:'Synthetic evidence',entryPrice:null,stopLoss:null,takeProfit:null},selections:d.candidates.slice(0,3).map(x=>({candidateKey:x.id,note:'Fixture verified selection'})),discoveries:[],supportingPatternIds:[],opposingPatternIds:[]});
 if(text.includes('历史盲测'))assert.equal(daily.symbol,'BLIND');else{assert.equal(daily.symbol,'V');assert(daily.bars.length>=200);assert(weekly.bars.length>=150);}
 const id=randomUUID();send({turn:{id}});setTimeout(()=>sock.send(JSON.stringify({method:'turn/completed',params:{threadId:m.params.threadId,turn:{id,status:'completed',items:[{type:'agentMessage',id:randomUUID(),phase:'final',text:JSON.stringify({combinedSummary:'Fixture joined periods',daily:p(daily),weekly:p(weekly)})}]}}})),400);}
 }catch(e){sock.send(JSON.stringify({id:m.id,error:{code:-32603,message:String(e)}}));}}));
async function start(extra={}){app=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port',String(port)],{cwd:root,env:{...env,...extra},stdio:['ignore','pipe','pipe']});for(const s of [app.stdout,app.stderr])s.on('data',b=>tail=(tail+String(b)).slice(-3000));for(let i=0;i<80;i++){try{if((await fetch(origin+'/sign-in',{signal:AbortSignal.timeout(1000)})).ok)return;}catch{}await sleep(250);}throw Error('app not ready');}
async function stop(){if(app&&app.exitCode===null){app.kill('SIGTERM');await Promise.race([once(app,'exit'),sleep(3000)]);if(app.exitCode===null)app.kill('SIGKILL');}}
try{
 await start();const signup=await fetch(origin+'/api/auth/sign-up/email',{method:'POST',headers:{'content-type':'application/json',origin},body:JSON.stringify({email:'chart-v2@fixture.invalid',name:'Chart Fixture',password:'SyntheticSmoke123!'})});assert(signup.ok);const owner=(await signup.json()).user.id,cookie=signup.headers.getSetCookie().map(s=>s.split(';')[0]).join('; ');assert(owner&&cookie);
 const extra={DECISION_CODEX_URL:'ws://'+host+':'+ws.address().port,DECISION_CODEX_TOKEN:token,DECISION_CODEX_CWD:'/fixture/private/work',DECISION_CODEX_OWNER_ID:owner};
 await stop();await start(extra);const headers={cookie,origin,'content-type':'application/json'},post=async body=>{const r=await fetch(origin+'/api/chart-ai',{method:'POST',headers,body:JSON.stringify({symbol:'V',timeframe:'1d',...body})});return {status:r.status,data:await r.json()};};
 const submitted=await post({action:'generate'});assert.equal(submitted.status,202,JSON.stringify(submitted));assert.equal(turns,0);assert.equal((await post({action:'generate'})).data.id,submitted.data.id);
 worker=spawn(process.execPath,['.next/decision-worker.mjs'],{cwd:root,env:{...env,...extra},stdio:['ignore','pipe','pipe']});for(const s of [worker.stdout,worker.stderr])s.on('data',b=>tail=(tail+String(b)).slice(-3000));
 await stop();await sleep(800);await start(extra);
 const read=(period='1d',mode='')=>fetch(origin+'/api/chart-ai?symbol=V&timeframe='+period+mode,{headers}).then(r=>r.json()).then(r=>r.job);
 async function wait(id,mode=''){for(let i=0;i<120;i++){const j=await read('1d',mode);if(j?.id===id&&!['queued','running'].includes(j.status))return j;await sleep(250);}throw Error('worker timeout');}
 const j=await wait(submitted.data.id);assert.equal(j.status,'succeeded',JSON.stringify(j));assert.equal(j.result.schemaVersion,2);assert(j.result.patterns.length>=2);assert.equal(j.result.pattern.label,j.result.patterns[0].label);assert.equal((await read('1w')).id,j.id);assert.equal(turns,1);
 const ledger=await client.db().collection('chart_ai_jobs').findOne({owner,id:j.id});assert(ledger.scanLedgers['1d'].uniqueCount>=j.result.patterns.length);assert(!('scanLedgers' in j));
 const id=j.result.patterns[1].id;const save=await post({action:'save-pattern',jobId:j.id,patternId:id});assert.equal(save.status,200,JSON.stringify(save));const repeat=await post({action:'save-pattern',jobId:j.id,patternId:id});assert.equal(repeat.data.pattern.id,save.data.pattern.id);assert.equal((await post({action:'save-pattern',jobId:j.id})).status,200);assert.equal((await post({action:'save-pattern',jobId:j.id,patternId:'0'.repeat(40)})).status,400);
 assert.equal((await fetch(origin+'/api/chart-ai?symbol=V&timeframe=1d')).status,401);
 const asOf=dates.at(-25),hist=await post({action:'generate-historical',asOf});assert.equal(hist.status,202,JSON.stringify(hist));const h=await wait(hist.data.id,'&mode=historical');assert.equal(h.status,'succeeded',JSON.stringify(h));assert.equal(h.snapshot.last,asOf);assert.equal(h.result.schemaVersion,2);assert.equal((await post({action:'save-pattern',jobId:h.id})).status,409);assert.equal(turns,2);assert.equal((await read()).id,j.id);
 const studyUrl=origin+'/api/chart-pattern-study';assert.equal((await fetch(studyUrl+'?cohort=simulation&timeframe=1d&window=20')).status,401);assert.equal((await fetch(studyUrl+'?cohort=simulation&timeframe=1d&window=99',{headers})).status,400);
 let study;for(let i=0;i<100;i++){const response=await fetch(studyUrl+'?cohort=simulation&timeframe=1d&window=20',{headers});assert.equal(response.status,200);study=await response.json();if(study.checkpoints?.scored>0)break;await sleep(500);}assert(study.checkpoints?.scored>0,JSON.stringify(study).slice(0,700));assert(study.totals.scans>=1);assert(study.groups.length>0);assert(study.groups.every(g=>g.detector.metrics===null));const row=study.rows.find(r=>r.jobId===h.id);assert(row);const detail=await fetch(studyUrl+'?detail='+h.id+'&patternId='+row.candidateKey,{headers});assert.equal(detail.status,200);const evidence=await detail.json();assert(evidence.observations.length===1);assert(evidence.checkpoints.some(c=>c.window===20&&c.status==='scored'&&c.dataHash));assert.equal((await fetch(studyUrl+'?cohort=prospective&timeframe=1d&window=20',{headers}).then(r=>r.json())).totals.scans,0);
 const source=await client.db().collection('chart_ai_jobs').findOne({owner,id:h.id});assert(source.scanLedgers['1d'].marketContext.benchmarkTrend.SPY);assert(source.scanLedgers['1d'].contextEvidence.SPY.closes.every(x=>x.date<=asOf));
 if(process.env.SMOKE_PLAYWRIGHT_MODULE){
  const {chromium}=await import(process.env.SMOKE_PLAYWRIGHT_MODULE);const browser=await chromium.launch({headless:true,...(process.env.SMOKE_CHROME_EXECUTABLE?{executablePath:process.env.SMOKE_CHROME_EXECUTABLE}:{}),args:['--no-sandbox']});
  try{for(const width of [1440,390]){const ctx=await browser.newContext({viewport:{width,height:850}});try{await ctx.addCookies(cookie.split('; ').map(pair=>{const i=pair.indexOf('=');return {name:pair.slice(0,i),value:pair.slice(i+1),url:origin};}));await ctx.route('**/*',route=>route.request().url().startsWith(origin)?route.continue():route.abort());const page=await ctx.newPage();await page.goto(origin+'/backtest?patternJob='+h.id+'&patternCohort=simulation');await page.getByRole('heading',{name:/Pattern effectiveness/}).waitFor({timeout:15000});await page.getByText('样本不足，仅计数',{exact:true}).first().waitFor({timeout:20000});assert.equal(await page.getByLabel('样本类型').inputValue(),'simulation');await page.getByRole('button',{name:'查看',exact:true}).first().click();await page.getByText(/冻结证据 /).waitFor({timeout:15000});await page.locator('pre').filter({hasText:'candidateKey'}).first().waitFor({timeout:15000});assert(await page.getByRole('tab',{name:'形态有效性'}).getAttribute('aria-selected')==='true');if(width===1440){await page.goto(origin+'/stocks/V');const plot=page.locator('[data-stock-candles]');await plot.waitFor({timeout:20000});try{await page.waitForFunction(()=>Number(document.querySelector('[data-stock-candles]')?.getAttribute('data-ai-structure-count'))>0,{},{timeout:15000});}catch(e){console.log('FIXTURE CHART DEBUG',await plot.evaluate(el=>Object.fromEntries(Array.from(el.attributes).map(a=>[a.name,a.value]))));console.log('FIXTURE patterns',JSON.stringify(j.result.patterns.map(p=>({type:p.type,anchors:p.anchors,saved:j.snapshot}))));await page.screenshot({path:'/tmp/kline-structure-debug.png'});throw e;}assert.equal(await plot.getAttribute('data-ai-pattern-display'),'structure-fill');
 const openMenu=async()=>{await page.getByRole('button',{name:/Chart overlays/}).click();await page.getByRole('menu').waitFor();};await openMenu();await page.getByRole('menuitemradio',{name:'仅结构轮廓',exact:true}).click();assert.equal(await plot.getAttribute('data-ai-pattern-display'),'structure');await openMenu();await page.getByRole('menuitemradio',{name:'仅上下界（旧版）',exact:true}).click();assert.equal(await plot.getAttribute('data-ai-structure-count'),'0');await openMenu();await page.getByRole('menuitemradio',{name:'结构轮廓 + 色块',exact:true}).click();assert(Number(await plot.getAttribute('data-ai-structure-count'))>0);await openMenu();await page.getByRole('menuitemcheckbox',{name:'显示转折点',exact:true}).click();assert.equal(await plot.getAttribute('data-ai-pattern-nodes'),'false');await openMenu();await page.getByRole('menuitem',{name:'重置图层',exact:true}).click();assert.equal(await plot.getAttribute('data-ai-pattern-nodes'),'true');await page.getByRole('button',{name:'AI ✦',exact:true}).click();const panel=page.getByRole('region',{name:'AI chart analysis'});await panel.getByText('Fixture research',{exact:true}).first().waitFor({timeout:15000});const item=panel.getByRole('button',{name:/^1\. /}).first();await item.click();assert((await plot.getAttribute('data-ai-pattern-focus'))?.length);await item.click();assert.equal(await plot.getAttribute('data-ai-pattern-focus'),'');console.log('PASS: stock detail real UI structure/bounds/fill/nodes/reset and selection without layout change.');if(process.env.SMOKE_STRUCTURE_SCREENSHOT){await page.getByRole('button',{name:'AI ✦',exact:true}).click();await page.screenshot({path:process.env.SMOKE_STRUCTURE_SCREENSHOT});}}
}finally{await ctx.close();}}}finally{await browser.close();}console.log('PASS: desktop 1440 and mobile 390 authenticated Backtest study UI, filters, insufficient sample gate and frozen detail.');
 }
 console.log('PASS: isolated 2A study worker, immutable mature historical checkpoint, cohort separation, sample-count gate, authenticated evidence detail, context cutoff.');
 console.log('PASS: isolated real Next HTTP live and historical chart V2, temporary synthetic Yahoo HTTPS/CONNECT fixture, separate worker, Codex RPC simulator, dedupe, Web restart, daily+weekly result, full ledger, selective and legacy saves, idempotency, auth and historical publication prohibition. No actual model or market requests.');
}catch(e){console.error(String(e));console.error(tail.replace(/mongodb:\/\/[^\s]+/g,'mongodb://[redacted]'));process.exitCode=1;}
finally{await stop();if(worker&&worker.exitCode===null){worker.kill('SIGTERM');await Promise.race([once(worker,'exit'),sleep(3000)]);if(worker.exitCode===null)worker.kill('SIGKILL');}for(const c of ws.clients)c.terminate();await new Promise(r=>ws.close(r));await client.close();await mongo.stop();for(const s of sockets)s.destroy();await new Promise(r=>proxy.close(r));await new Promise(r=>market.close(r));rmSync(temp,{recursive:true,force:true});}
