// Optional real HTTP integration smoke. Run after npm run build with SMOKE_TAILNET_IP=<local Tailscale IPv4>.
// Uses disposable MongoDB, a synthetic account and a token-protected local WS simulator. No model requests.
import { fileURLToPath } from 'node:url';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
import { WebSocketServer } from 'ws';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import {createServer as httpServer} from 'node:http';
import {MongoClient} from 'mongodb';
import { once } from 'node:events';
import { randomUUID,randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import assert from 'node:assert/strict';
const root=fileURLToPath(new URL('..',import.meta.url));
const host=process.env.SMOKE_TAILNET_IP;
if(!host||!/^100\.(6[4-9]|[789]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}$/.test(host)){console.error('Set SMOKE_TAILNET_IP to a local Tailscale IPv4.');process.exit(2);}
const full=process.env.SMOKE_FULL_DRAFT==='1',date=new Date().toISOString().slice(0,10);
const mockFmp=httpServer((req,res)=>{const u=new URL(req.url,'http://fixture.invalid'),endpoint=u.pathname.split('/').at(-1);const body=endpoint==='full'?[{date,open:299,high:303,low:297,close:300,volume:12000}]:endpoint==='income-statement'?[{date:'2025-12-31',revenue:1000,netIncome:100,epsdiluted:18}]:endpoint==='cash-flow-statement'?[{date:'2025-12-31',freeCashFlow:100}]:endpoint==='analyst-estimates'?[{symbol:'AMAT',date:'2027-10-31',epsAvg:19}]:[];res.setHeader('content-type','application/json');res.end(JSON.stringify(body));});
await new Promise(resolve=>mockFmp.listen(0,'127.0.0.1',resolve));
const mongo=await MongoMemoryServer.create();
const l=createServer();l.listen(0,'127.0.0.1');await once(l,'listening');const port=l.address().port;l.close();await once(l,'close');const origin='http://127.0.0.1:'+port;
const token=randomBytes(32).toString('hex'),threads=new Set(),turns=[];let activeAnalysts=0,peakAnalysts=0,finishedAnalysts=0,webStopped=false;
const ws=new WebSocketServer({host,port:0,verifyClient:info=>info.req.headers.authorization==='Bearer '+token});await once(ws,'listening');let app,worker,tail='';
const env={PATH:process.env.PATH,HOME:process.env.HOME,LANG:process.env.LANG,NODE_ENV:'production',NEXT_TELEMETRY_DISABLED:'1',MONGODB_URI:mongo.getUri('committee_http_smoke'),BETTER_AUTH_SECRET:'synthetic-smoke-only-not-a-real-secret-123456789',BETTER_AUTH_URL:origin,IBKR_FLEX_ENCRYPTION_KEY:'synthetic-flex-not-a-real-secret-123456789',...(full?{FMP_API_KEY:'fixture-not-a-token',FMP_API_BASE_URL:'http://127.0.0.1:'+mockFmp.address().port,OPENSTOCK_MARKET_PRICE_SOURCE:'fmp'}:{})};
ws.on('connection',socket=>socket.on('message',raw=>{
 const m=JSON.parse(String(raw));try{const send=result=>socket.send(JSON.stringify({id:m.id,result}));
 if(m.method==='initialize')send({});
 if(m.method==='thread/start'){assert.equal(m.params.sandbox,'read-only');assert.equal(m.params.approvalPolicy,'never');assert.equal(m.params.config.features.shell_tool,false);assert.equal(m.params.config.features.plugins,false);const id=randomUUID();threads.add(id);send({thread:{id},sandbox:{type:'readOnly',networkAccess:false},approvalPolicy:'never',model:'fixture'});}
 if(m.method==='mcpServerStatus/list')send({data:[],nextCursor:null});
 if(m.method==='turn/start'){
  const input=m.params.input[0].text;
  if(m.params.outputSchema.properties.sources){
    assert(/公开研究对象：(AMAT|V)/.test(input));assert(!input.includes('Synthetic hypothesis'));assert(!input.includes('FIXTURE_ACCOUNT_3855'));assert(!input.includes(token));
    turns.push({threadId:m.params.threadId,isResearch:true});const id=randomUUID();
    send({turn:{id}});setTimeout(()=>socket.send(JSON.stringify({method:'turn/completed',params:{threadId:m.params.threadId,turn:{id,status:'completed',items:[{type:'webSearch',id:randomUUID(),action:{type:'openPage',url:'https://example.org/research'},results:null},{type:'agentMessage',id:randomUUID(),phase:'final',text:JSON.stringify({sources:[{title:'Fixture public source',url:'https://example.org/research',publishedOn:date,finding:'Fixture research fact'}],gaps:[]})}]}}})),20);return;
  }
  assert(input.includes('Synthetic hypothesis'));assert(input.includes('W1'));assert(!input.includes('accountId'));assert(!input.includes(token));const isChair=!!m.params.outputSchema.properties.conclusion;turns.push({threadId:m.params.threadId,isChair});
  const claim={statement:'Fixture uncertainty',kind:'unknown',evidenceIds:[]},result=isChair?{conclusion:'Fixture consensus',bias:'insufficient-evidence',claims:[claim],disagreements:[],nextChecks:['Verify'],suggestedThesis:'Fixture edited thesis'}:{summary:'Fixture independent seat',claims:[claim],risks:[],whatChangesView:[]};if(isChair)assert(input.includes('Fixture independent seat'));
  if(m.params.outputSchema.properties.decisionDraft){assert(full);assert(input.includes('draftContext'));assert(input.includes('costPrice'));assert(!input.includes('FIXTURE_ACCOUNT_3855'));assert(!input.includes('fixture-not-a-token'));result.decisionDraft={invalidation:'Fixture invalidation',catalysts:'Check earnings',valuation:{scenarios:[{name:'bear',probability:25,eps:15,pe:15,basis:'Assumption'},{name:'base',probability:50,eps:19,pe:17,basis:'Assumption'},{name:'bull',probability:25,eps:21,pe:20,basis:'Assumption'}],rationale:'Explicit assumptions'},tradePlan:{targetWeight:4,riskPct:.5,entries:[{label:'First',low:270,high:280,weightPct:1,condition:'Retest'}],stop:250,targets:[{price:323,action:'Review'}],exitRule:'Invalidate',rationale:'Fixture market and holding'},limitations:[]};}
  const id=randomUUID();if(isChair)assert.equal(finishedAnalysts,turns.filter(x=>x.isChair).length*3);else{activeAnalysts++;peakAnalysts=Math.max(peakAnalysts,activeAnalysts);}send({turn:{id}});setTimeout(()=>{if(!isChair){assert(webStopped,'Web process must be stopped before inference completes');activeAnalysts--;finishedAnalysts++;}socket.send(JSON.stringify({method:'turn/completed',params:{threadId:m.params.threadId,turn:{id,status:'completed',items:[{type:'agentMessage',id:randomUUID(),phase:'final',text:JSON.stringify(result)}]}}}));},isChair?20:1500);
 }
 }catch(e){socket.send(JSON.stringify({id:m.id,error:{code:-32603,message:String(e)}}));}
}));
async function start(extra={}){app=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port',String(port)],{cwd:root,env:{...env,...extra},stdio:['ignore','pipe','pipe']});for(const s of [app.stdout,app.stderr])s.on('data',b=>tail=(tail+String(b)).slice(-3000));for(let i=0;i<80;i++){try{if((await fetch(origin+'/sign-in',{signal:AbortSignal.timeout(1000)})).ok)return;}catch{}await sleep(250);}throw Error('app not ready');}
async function stop(){if(app&&app.exitCode===null){app.kill('SIGTERM');await Promise.race([once(app,'exit'),sleep(3000)]);if(app.exitCode===null)app.kill('SIGKILL');}}
try{
 await start();const signup=await fetch(origin+'/api/auth/sign-up/email',{method:'POST',headers:{'content-type':'application/json',origin},body:JSON.stringify({email:'committee-http@fixture.invalid',name:'Committee Fixture',password:'SyntheticSmoke123!'})});assert(signup.ok);const cookie=signup.headers.getSetCookie().map(s=>s.split(';')[0]).join('; '),owner=(await signup.json()).user.id;assert(owner&&cookie);
 if(full){
   const c=new MongoClient(env.MONGODB_URI);await c.connect();const db=c.db();const accountId='FIXTURE_ACCOUNT_3855';
   await db.collection('ibkr_flex_configs').insertOne({_id:owner,accountId,currency:'USD',sealedToken:'synthetic-not-used'});
   await db.collection('ibkr_flex_daily').insertOne({_id:'fixture-day',owner,accountId,date,nav:120000,positions:[{appSymbol:'AMAT',asset:'STK',currency:'USD',quantity:10,costPrice:280,valueBase:3000}],trades:[]});await c.close();
 }
 await stop();await start({DECISION_CODEX_URL:'ws://'+host+':'+ws.address().port,DECISION_CODEX_TOKEN:token,DECISION_CODEX_CWD:'/fixture/private/work',DECISION_CODEX_OWNER_ID:owner});
 const headers={cookie,origin,'content-type':'application/json'},post=async body=>{const r=await fetch(origin+'/api/decisions',{method:'POST',headers,body:JSON.stringify(body)});return {status:r.status,data:await r.json()};};
 const d=(await post({action:'create',symbol:'AMAT'})).data;assert(d.id);
 const saved=await post({action:'save',id:d.id,revision:d.revision,draft:{...d.draft,thesis:'Synthetic hypothesis',invalidation:'Fixture invalidation'}});assert.equal(saved.status,200);
 const run=await post({action:'committee',id:d.id,revision:saved.data.revision,...(full?{generateDraft:true}:{})});assert.equal(run.status,202);assert.equal(run.data.status,'queued');assert.equal(turns.length,0);
 const dedup=await post({action:'committee',id:d.id,revision:saved.data.revision,...(full?{generateDraft:true}:{})});assert.equal(dedup.status,202);assert.equal(dedup.data.id,run.data.id);
 const second=(await post({action:'create',symbol:'V'})).data;
 const nextSaved=await post({action:'save',id:second.id,revision:second.revision,draft:{...second.draft,thesis:'Synthetic hypothesis',invalidation:'Fixture invalidation'}});assert.equal(nextSaved.status,200);
 const nextRun=await post({action:'committee',id:second.id,revision:nextSaved.data.revision});assert.equal(nextRun.status,202);assert.equal(nextRun.data.status,'queued');
 const third=(await post({action:'create',symbol:'MSFT'})).data;
 const canceled=await post({action:'committee',id:third.id,revision:third.revision});assert.equal(canceled.status,202);
 const cancelResponse=await post({action:'committee-cancel',id:third.id,revision:third.revision,jobId:canceled.data.id});assert.equal(cancelResponse.status,200);assert.equal(cancelResponse.data.status,'cancelled');assert.equal(turns.length,0);
 const queue=await fetch(origin+'/api/decisions?view=committee&id='+d.id,{headers}).then(r=>r.json());assert.equal(queue.queue.length,2);assert.deepEqual(queue.queue.map(x=>x.symbol),['AMAT','V']);
 // A real separate worker consumes persisted jobs after HTTP returns.
 worker=spawn(process.execPath,['.next/decision-worker.mjs'],{cwd:root,env:{...env,DECISION_CODEX_URL:'ws://'+host+':'+ws.address().port,DECISION_CODEX_TOKEN:token,DECISION_CODEX_CWD:'/fixture/private/work',DECISION_CODEX_OWNER_ID:owner},stdio:['ignore','pipe','pipe']});for(const stream of [worker.stdout,worker.stderr])stream.on('data',b=>tail=(tail+String(b)).slice(-3000));
 // Stop Web process while worker is still running, then reconnect.
 await stop();webStopped=true;await sleep(3000);await start({DECISION_CODEX_URL:'ws://'+host+':'+ws.address().port,DECISION_CODEX_TOKEN:token,DECISION_CODEX_CWD:'/fixture/private/work',DECISION_CODEX_OWNER_ID:owner});
 // Simulate leaving the page after submission; no status requests during inference.
 await sleep(1200);
 const read=()=>fetch(origin+'/api/decisions?view=committee&id='+d.id,{headers}).then(r=>r.json());
 let result;for(let i=0;i<80;i++){const view=await read();result=view.runs.find(x=>x.id===run.data.id);if(result&&!['queued','running'].includes(result.status))break;await sleep(250);}
 assert.equal(result?.status,'complete',JSON.stringify(result));assert.equal(result.result.chair.conclusion,'Fixture consensus');if(full){assert.equal(result.input.draftContext.holding.weight,2.5);assert.equal(result.result.decisionDraft.valuation.scenarios.length,3);assert.equal(result.result.decisionDraft.tradePlan.entries[0].low,270);assert(!JSON.stringify(result.input).includes('FIXTURE_ACCOUNT_3855'));}let nextResult;for(let i=0;i<100;i++){const v=await fetch(origin+'/api/decisions?view=committee&id='+second.id,{headers}).then(r=>r.json());nextResult=v.runs.find(x=>x.id===nextRun.data.id);if(nextResult&&!['queued','running'].includes(nextResult.status))break;await sleep(250);}assert.equal(nextResult?.status,'complete',JSON.stringify(nextResult));assert.equal(threads.size,10);assert.equal(turns.length,10);assert(turns[0].isResearch);assert(turns[4].isChair);assert(turns[5].isResearch);assert.equal(result.input.research.status,'complete');assert(result.input.evidence.some(e=>e.id==='W1'));assert.equal(peakAnalysts,3);assert(turns.at(-1).isChair);assert.equal(new Set(turns.map(x=>x.threadId)).size,10);
 const same=await fetch(origin+'/api/decisions?id='+d.id,{headers}).then(r=>r.json());assert.equal(same.approved,null);assert.equal(same.draft.thesis,'Synthetic hypothesis');assert.equal((await fetch(origin+'/api/decisions?view=committee&id='+d.id)).status,401);
 console.log('PASS: real Next HTTP 202 + duplicate + second symbol + queued cancel -> separate worker -> Web process stopped/restarted -> Mongo persisted public research + parallel 3-seat + chair committee -> polling -> original draft/approval unchanged; simulated remote WS, no subscription used.');
}catch(e){console.error(String(e));console.error(tail.replace(/mongodb:\/\/[^\s]+/g,'mongodb://[redacted]'));process.exitCode=1;}
finally{await stop();if(worker&&worker.exitCode===null){worker.kill('SIGTERM');await Promise.race([once(worker,'exit'),sleep(3000)]);if(worker.exitCode===null)worker.kill('SIGKILL');}for(const c of ws.clients)c.terminate();await new Promise(r=>ws.close(r));await mongo.stop();await new Promise(r=>mockFmp.close(r));}
