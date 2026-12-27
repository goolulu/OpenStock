import {MongoClient} from 'mongodb';
import {setTimeout as delay} from 'node:timers/promises';
import {writeFile} from 'node:fs/promises';
import {codexSettings} from '../lib/services/decision-codex';
import {createCommitteeWorker} from '../lib/services/decision-committee-worker';

const controller=new AbortController();
for(const signal of ['SIGTERM','SIGINT'] as const)process.once(signal,()=>controller.abort());
const config=codexSettings();
const client=config&&process.env.MONGODB_URI?new MongoClient(process.env.MONGODB_URI,{serverSelectionTimeoutMS:10000,connectTimeoutMS:10000,socketTimeoutMS:10000}):undefined;
const ready='/tmp/openstock-decision-worker-ready';
let timer:ReturnType<typeof setInterval>|undefined;
try{
    if(client)await client.connect();
    const worker=client?createCommitteeWorker(client.db(),config):undefined;
    await writeFile(ready,String(Date.now()));
    timer=setInterval(()=>void writeFile(ready,String(Date.now())).catch(()=>controller.abort()),10000);
    console.log(worker?'Decision worker ready':'Decision worker disabled (configuration missing)');
    while(!controller.signal.aborted){
        try{if(worker)await worker.runNext(controller.signal);}
        catch{console.error('Decision worker storage or execution error; will check the queue again.');}
        await delay(2000,undefined,{signal:controller.signal}).catch(()=>{});
    }
}finally{if(timer)clearInterval(timer);await client?.close();}
