import { MongoClient } from 'mongodb';
import { createFlexService } from '../lib/ibkr-flex-core.ts';
const uri=process.env.MONGODB_URI;if(!uri)throw new Error('Missing MongoDB configuration');
const client=new MongoClient(uri,{serverSelectionTimeoutMS:6000});
try{await client.connect();const service=createFlexService(client.db());await service.ensureIndexes();const results=await service.tick();console.log('IBKR Flex synchronization',JSON.stringify(results));}
catch{console.error('IBKR Flex synchronization failed');process.exitCode=1;}finally{await client.close();}
