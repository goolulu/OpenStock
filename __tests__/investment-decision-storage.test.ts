import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {MongoMemoryServer} from 'mongodb-memory-server-core';
import {MongoClient,type Db} from 'mongodb';
import {createDecisionService} from '@/lib/services/investment-decisions';
let mongo:MongoMemoryServer,client:MongoClient,db:Db;
beforeAll(async()=>{mongo=await MongoMemoryServer.create();client=new MongoClient(mongo.getUri());await client.connect();db=client.db('decision_test');},30000);
afterAll(async()=>{await client?.close();await mongo?.stop();});
beforeEach(async()=>{await db.dropDatabase();});
describe('private versioned decisions',()=>{
 it('creates one per owner/symbol, isolates owners, verifies revisions and preserves approval history',async()=>{
    const s=createDecisionService(db,()=>new Date('2026-12-26T01:00:00Z'));
    let a=await s.create('ownerA','AMAT');expect((await s.create('ownerA','AMAT')).id).toBe(a.id);
    const b=await s.create('ownerB','AMAT');expect(b.id).not.toBe(a.id);
    await expect(s.read('ownerB',a.id)).rejects.toMatchObject({code:'not_found'});
    await expect(s.approve('ownerA',a.id,a.revision)).rejects.toMatchObject({code:'approval_incomplete'});
    a=await s.save('ownerA',a.id,a.revision,{...a.draft,thesis:'Private thesis',invalidation:'EPS drop',nextReview:'2027-01-15'});
    await expect(s.save('ownerA',a.id,1,a.draft)).rejects.toMatchObject({code:'revision_conflict'});
    a=await s.approve('ownerA',a.id,a.revision);const original=a.approved!;
    a=await s.save('ownerA',a.id,a.revision,{...a.draft,thesis:'Revised thesis'});
    expect(a.approved).toEqual(original);
    a=await s.note('ownerA',a.id,a.revision,'Manual review');
    expect(a.history.map(x=>x.kind)).toEqual(['created','saved','approved','saved','note']);
    expect(a.history[2].snapshot?.thesis).toBe('Private thesis');expect(a.draft.thesis).toBe('Revised thesis');
    const list=await s.list('ownerA');expect(list.decisions[0].pendingRevision).toBe(true);
    expect(JSON.stringify(list)).not.toContain('Private thesis');expect(JSON.stringify(list)).not.toContain('ownerA');
    expect((await s.list('ownerB')).decisions).toHaveLength(1);expect((await s.read('ownerB',b.id)).draft.thesis).toBe('');
    await s.setRiskLimit('ownerA',3);expect((await s.list('ownerA')).riskLimit).toBe(3);expect((await s.list('ownerB')).riskLimit).toBeNull();
 });
 it('retrieves only exact fiscal periods linked to this owner’s decisions from the existing shared EPS cache',async()=>{
    const s=createDecisionService(db);const a=await s.create('a','AMAT');const draft={...a.draft,assumptions:[{label:'EPS',original:19,latest:19,unit:'USD/share',observedOn:'2026-12-01',source:'Consensus',sourceUrl:'',epsPeriodEnd:'2027-10-31',operator:'lt' as const,threshold:18,status:'on-track' as const}]};await s.save('a',a.id,a.revision,draft);
    await db.collection('analyst_eps_observations').insertMany([{ticker:'AMAT',period:'annual',periodEnd:'2027-10-31',observedOn:'2026-12-24',consensus:17.5},{ticker:'AMAT',period:'annual',periodEnd:'2028-10-31',observedOn:'2026-12-24',consensus:23},{ticker:'AMZN',period:'annual',periodEnd:'2027-10-31',observedOn:'2026-12-24',consensus:8}]);
    expect((await s.list('a')).epsObservations).toEqual({'AMAT|2027-10-31':{observedOn:'2026-12-24',consensus:17.5}});expect((await s.list('b')).epsObservations).toEqual({});
 });
});
