// Local end-to-end smoke using a disposable MongoDB instance and synthetic IBKR XML.
// Run after npm run build. No production account, credentials, vendor trade requests or mail.
import { MongoMemoryServer } from 'mongodb-memory-server-core';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import assert from 'node:assert/strict';
import {MongoClient} from 'mongodb';
async function freePort(){
    const listener=createServer();listener.listen(0,'127.0.0.1');await once(listener,'listening');const port=listener.address().port;listener.close();await once(listener,'close');return port;
}
const mongo=await MongoMemoryServer.create();
const port=await freePort(), origin='http://127.0.0.1:'+port;
const env={PATH:process.env.PATH,HOME:process.env.HOME,LANG:process.env.LANG,NODE_ENV:'production',NEXT_TELEMETRY_DISABLED:'1',MONGODB_URI:mongo.getUri('openstock_ibkr_smoke'),BETTER_AUTH_SECRET:'local-smoke-only-auth-not-a-real-secret-12345678',BETTER_AUTH_URL:origin,IBKR_FLEX_ENCRYPTION_KEY:'local-smoke-only-flex-not-a-real-secret-12345678'};
const server=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port',String(port)],{env,stdio:['ignore','pipe','pipe']});
let tail='';for(const stream of [server.stdout,server.stderr])stream.on('data',chunk=>{tail=(tail+String(chunk)).slice(-5000);});
try{
    let ready=false;for(let i=0;i<60;i++){try{if((await fetch(origin+'/sign-in',{signal:AbortSignal.timeout(2000)})).ok){ready=true;break;}}catch{}await sleep(500);}assert(ready,'Next test server not ready');
    assert.equal((await fetch(origin+'/api/ibkr-flex')).status,401);
    const signup=await fetch(origin+'/api/auth/sign-up/email',{method:'POST',headers:{'content-type':'application/json',origin},body:JSON.stringify({email:'portfolio-smoke@fixture.invalid',name:'Portfolio Fixture',password:'localOnlySmokePassword123!'})});
    assert(signup.ok,'Synthetic account sign-up failed: '+signup.status);
    const cookie=signup.headers.getSetCookie().map(s=>s.split(';')[0]).join('; ');
    assert(cookie,'Session cookie missing');
    const ownerHeaders={cookie,origin};
    const empty=await fetch(origin+'/api/ibkr-flex',{headers:ownerHeaders});assert.equal(empty.status,200);assert.equal((await empty.json()).positions,null);
    const date='20261223';
    const xml=`<FlexQueryResponse><FlexStatements><FlexStatement accountId="UFIXTURE0001" fromDate="${date}" toDate="${date}"><AccountInformation accountId="UFIXTURE0001" currency="USD"/><EquitySummaryInBase><EquitySummaryByReportDateInBase reportDate="${date}" cash="5000" total="10725"/></EquitySummaryInBase><ChangeInNAV><ChangeInNAV startingValue="10000" endingValue="10725" depositsWithdrawals="400" assetTransfers="0" twr="3.25" commissions="-1"/></ChangeInNAV><OpenPositions><OpenPosition symbol="AMAT" assetCategory="STK" currency="USD" conid="100" position="10" costBasisPrice="280" markPrice="300" positionValue="3000" fifoPnlUnrealized="200" levelOfDetail="SUMMARY"/></OpenPositions><Trades><Trade symbol="AMAT" assetCategory="STK" currency="USD" conid="100" tradeDate="${date}" dateTime="${date};102300" buySell="SELL" quantity="10" tradePrice="280" ibCommission="-1" fifoPnlRealized="50" ibOrderID="fixture-order" openCloseIndicator="C" tradeID="fixture-execution-1" ibExecID="fixture-exec-1" levelOfDetail="EXECUTION"/></Trades><CashTransactions/><Transfers/><MTMPerformanceSummaryInBase><MTMPerformanceSummaryUnderlying symbol="AMAT" total="325"/></MTMPerformanceSummaryInBase></FlexStatement></FlexStatements></FlexQueryResponse>`;
    for(let i=0;i<2;i++){const data=new FormData();data.append('kind','activity');data.append('report',new Blob([xml],{type:'application/xml'}),'activity.xml');const imported=await fetch(origin+'/api/ibkr-flex',{method:'POST',headers:ownerHeaders,body:data});assert.equal(imported.status,200,'Import failed: '+JSON.stringify(await imported.text().catch(()=>'')));}
    const response=await fetch(origin+'/api/ibkr-flex',{headers:ownerHeaders});assert.equal(response.status,200);const snapshot=await response.json();
    assert.equal(snapshot.days[0].pnl,325);assert.equal(snapshot.days[0].externalFlow,400);assert.equal(snapshot.trades.length,1);assert.equal(snapshot.positions[0].quantity,10);
    assert(!JSON.stringify(snapshot).includes('UFIXTURE0001'));
    const readView=async query=>{const r=await fetch(origin+'/api/ibkr-flex?'+query,{headers:ownerHeaders});assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'private, no-store');return r.json();};
    const summary=await readView('view=overview');assert.equal(summary.days[0][5],325);assert.equal(summary.days[0][4],400);assert(!('trades' in summary));assert(!('logs' in summary));assert(!('securityPnl' in summary));
    const benchmark=await readView('view=benchmark&ticker=QQQ');assert.equal(benchmark.ticker,'QQQ');assert(benchmark.benchmark===null||Array.isArray(benchmark.benchmark));assert.deepEqual(Object.keys(benchmark).sort(),['benchmark','ticker']);
    assert.equal((await fetch(origin+'/api/ibkr-flex?view=benchmark&ticker=AMAT',{headers:ownerHeaders})).status,400);
    const stats=await readView('view=trade-stats&detail=stocks');assert.equal(stats.mode,'orders');assert.equal(stats.summary.count,1);assert.equal(stats.summary.netPnl,50);assert.equal(stats.detail.rows[0].pnl,50);assert(!JSON.stringify(stats).includes('fixture-order'));
    const calendar=await readView('view=calendar&month=2026-12');assert.equal(calendar.days[0].pnl,325);assert(Array.isArray(calendar.days[0].attribution));
    assert.deepEqual((await readView('view=calendar&month=2026-11')).days,[]);
    const executions=await readView('view=trades&q=AMAT');assert.equal(executions.total,1);assert.equal(executions.trades[0].symbol,'AMAT');
    assert.equal((await readView('view=trades&q=missing')).total,0);
    assert(Array.isArray((await readView('view=attribution')).securityPnl));
    assert(Array.isArray((await readView('view=settings')).logs));
    assert.equal((await fetch(origin+'/api/ibkr-flex?view=trades')).status,401);
    assert.equal((await fetch(origin+'/api/ibkr-flex?view=calendar&month=wrong',{headers:ownerHeaders})).status,400);
    const one=await fetch(origin+'/api/ibkr-flex?symbol=AMAT',{headers:ownerHeaders});assert.equal(one.status,200);assert.equal((await one.json()).costPrice,280);
    const page=await fetch(origin+'/portfolio',{headers:ownerHeaders,redirect:'manual'});assert.equal(page.status,200);assert((await page.text()).includes('Portfolio'));
    assert.equal((await fetch(origin+'/api/decisions')).status,401);
    const dpost=async body=>{const r=await fetch(origin+'/api/decisions',{method:'POST',headers:{...ownerHeaders,'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};};
    let created=await dpost({action:'create',symbol:'AMAT'});assert.equal(created.status,200);const record=created.body;
    const updated=await dpost({action:'save',id:record.id,revision:record.revision,draft:{...record.draft,thesis:'Synthetic fixture thesis',invalidation:'Synthetic threshold',stage:'waiting',targetWeight:10,plan:{...record.draft.plan,entries:[{label:'Entry',low:275,high:285,limit:280,quantity:2,condition:'Fixture'}],stop:260,riskPct:0.5}}});assert.equal(updated.status,200);assert.equal(updated.body.approved,null);
    const approved=await dpost({action:'approve',id:record.id,revision:updated.body.revision});assert.equal(approved.status,200);assert.equal(approved.body.approved.draft.thesis,'Synthetic fixture thesis');
    const stale=await dpost({action:'save',id:record.id,revision:record.revision,draft:record.draft});assert.equal(stale.status,409);
    const dlist=await fetch(origin+'/api/decisions',{headers:ownerHeaders});assert.equal(dlist.status,200);const decisions=await dlist.json();assert.equal(decisions.decisions.length,1);assert(!JSON.stringify(decisions).includes('Synthetic fixture thesis'));
    const risk=await fetch(origin+'/api/decisions?view=context',{headers:ownerHeaders});assert.equal(risk.status,200);const ctx=await risk.json();assert.equal(ctx.nav,10725);assert(!('trades' in ctx));
    const committee=await fetch(origin+'/api/decisions?view=committee&id='+record.id,{headers:ownerHeaders});assert.equal(committee.status,200);assert.deepEqual(await committee.json(),{enabled:false,runs:[]});
    assert.equal((await dpost({action:'committee',id:record.id,revision:approved.body.revision})).status,409);
    // Backdate this synthetic approval only, to verify association with the known synthetic Flex sell.
    const fixtureDb=new MongoClient(env.MONGODB_URI);await fixtureDb.connect();
    try{await fixtureDb.db().collection('investment_decisions').updateOne({_id:record.id},{$set:{'approved.at':'2026-12-22T00:00:00Z','history.$[a].at':'2026-12-22T00:00:00Z'}},{arrayFilters:[{'a.kind':'approved'}]});}finally{await fixtureDb.close();}
    const readExec=async()=>{const r=await fetch(origin+'/api/decisions?view=executions&id='+record.id,{headers:ownerHeaders});assert.equal(r.status,200);return r.json();};
    const available=await readExec();assert.equal(available.executions.length,1);assert.equal(available.executions[0].side,'SELL');
    const linked=await dpost({action:'link-execution',id:record.id,revision:approved.body.revision,approvalRevision:approved.body.approved.revision,executionKey:available.executions[0].key,leg:'exit'});assert.equal(linked.status,200);assert.equal((await readExec()).reports[0].exitQuantity,10);
    assert.equal((await dpost({action:'link-execution',id:record.id,revision:linked.body.revision,approvalRevision:approved.body.approved.revision,executionKey:available.executions[0].key,leg:'exit'})).status,409);
    const unlinked=await dpost({action:'unlink-execution',id:record.id,revision:linked.body.revision,executionKey:available.executions[0].key});assert.equal(unlinked.status,200);assert.equal((await readExec()).reports[0].exitQuantity,0);
    const moved=await dpost({action:'delete',id:record.id,revision:unlinked.body.revision});assert.equal(moved.status,200);assert.equal(moved.body.symbol,'AMAT');
    assert.equal((await fetch(origin+'/api/decisions?id='+record.id,{headers:ownerHeaders})).status,404);
    const trashList=await fetch(origin+'/api/decisions',{headers:ownerHeaders}).then(r=>r.json());assert.equal(trashList.decisions.length,0);assert.equal(trashList.journal.length,0);assert.equal(trashList.trash.length,1);
    const restored=await dpost({action:'restore',id:record.id,revision:moved.body.revision});assert.equal(restored.status,200);assert.equal(restored.body.approved.draft.thesis,'Synthetic fixture thesis');
    console.log('PASS: Decision delete and restore hide and recover journal and approved version.');
    console.log('PASS: phase 2 owner-scoped executions, versioned link/unlink, duplicate rejection and disabled committee without credentials.');
    const decisionPage=await fetch(origin+'/decision',{headers:ownerHeaders,redirect:'manual'});assert.equal(decisionPage.status,200);assert((await decisionPage.text()).includes('Decision workspace'));
    console.log('PASS: decision authenticated creation, draft/approved version separation, stale revision rejection, compact list, portfolio context, and decision page.');
    console.log('PASS: actual production build, signed-out rejection, isolated login, XML upload twice, cash-flow-adjusted P&L, dedup, stock cost summary, lazy view contracts and /portfolio page.');
} catch(error){console.error(String(error));console.error(tail.replace(/mongodb:\/\/[^\s]+/g,'mongodb://[redacted]'));process.exitCode=1;}
finally{server.kill('SIGTERM');if(server.exitCode===null)await Promise.race([once(server,'exit'),sleep(3000)]);if(server.exitCode===null)server.kill('SIGKILL');await mongo.stop();}
