import {MongoClient} from 'mongodb';
import {setTimeout as delay} from 'node:timers/promises';
import {writeFile} from 'node:fs/promises';
import {codexSettings} from '../lib/services/decision-codex';
import {createCommitteeWorker,committeeConcurrency} from '../lib/services/decision-committee-worker';
import {createReviewWorker} from '../lib/services/trade-review-jobs';
import {createResearchWorker} from '../lib/services/research-jobs';
import {createMonitoringWorker} from '../lib/services/investment-monitoring';
import {explanationService} from '../lib/services/backtest-explanation';
import {createBacktestService} from '../lib/services/backtest-service';
import {createChartAiWorker} from '../lib/services/chart-ai-jobs';
import {createPatternStudy} from '../lib/services/chart-pattern-study';
import {createAutoPlanWorker} from '../lib/services/chart-auto-plan';

const controller=new AbortController();
for(const signal of ['SIGTERM','SIGINT'] as const)process.once(signal,()=>controller.abort());
const config=codexSettings();
const client=process.env.MONGODB_URI?new MongoClient(process.env.MONGODB_URI,{serverSelectionTimeoutMS:10000,connectTimeoutMS:10000,socketTimeoutMS:10000}):undefined;
const ready='/tmp/openstock-decision-worker-ready';
let timer:ReturnType<typeof setInterval>|undefined;
try{
    if(client)await client.connect();
    const worker=client?createCommitteeWorker(client.db(),config):undefined;
    const chartWorker=client?createChartAiWorker(client.db(),config):undefined;
    const chartAutoWorker=client?createAutoPlanWorker(client.db(),config):undefined;
    const patternStudy=client&&config?createPatternStudy(client.db()):undefined;
    const researchWorker=client?createResearchWorker(client.db(),config):undefined;
    const monitorWorker=client?createMonitoringWorker(client.db(),config):undefined;
    const reviewWorker=client?createReviewWorker(client.db(),config):undefined;
    const backtestWorker=client?createBacktestService(client.db()):undefined;
    const backtestAiWorker=client?explanationService(client.db(),config):undefined;
    if(config)await worker?.ready();
    await writeFile(ready,String(Date.now()));
    timer=setInterval(()=>void writeFile(ready,String(Date.now())).catch(()=>controller.abort()),10000);
    console.log(client?'Background worker ready':'Background worker disabled (database configuration missing)');
    async function loop(label:string,task?:{runNext(signal:AbortSignal):Promise<unknown>}){
        while(!controller.signal.aborted){
            try{if(task)await task.runNext(controller.signal);}
            catch{console.error(label+' worker storage or execution error; will check the queue again.');}
            await delay(2000,undefined,{signal:controller.signal}).catch(()=>{});
        }
    }
    await Promise.all([...Array.from({length:committeeConcurrency()},(_,i)=>loop('Decision '+i,worker)),loop('Chart AI',chartWorker),loop('Chart analysis plan',chartAutoWorker),loop('Pattern validity',patternStudy&&config?{runNext:signal=>patternStudy.runNext(config.owner,signal)}:undefined),loop('Trade review',reviewWorker),loop('Investment research',researchWorker),loop('Investment monitoring',monitorWorker),loop('Backtest',backtestWorker),loop('Backtest explanation',backtestAiWorker)]);
}finally{if(timer)clearInterval(timer);await client?.close();}
