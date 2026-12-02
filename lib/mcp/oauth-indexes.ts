import type { Db } from 'mongodb';

const ready = new WeakMap<Db, Promise<unknown>>();

export async function ensureMcpOAuthIndexes(db: Db): Promise<void> {
    let pending = ready.get(db);
    if (!pending) {
        // Better Auth creates field indexes in the background. Registration and resource seeding
        // must wait for uniqueness before handling concurrent requests on different instances.
        pending = Promise.all([
            db.collection('oauthClient').createIndex({ clientId: 1 }, { unique: true, name: 'oauthClient_clientId_uidx' }),
            db.collection('oauthResource').createIndex({ identifier: 1 }, { unique: true, name: 'oauthResource_identifier_uidx' }),
            db.collection('oauthClientResource').createIndex({ clientId: 1, resourceId: 1 }, { unique: true }),
        ]).catch((error: unknown) => { ready.delete(db); throw error; });
        ready.set(db, pending);
    }
    await pending;
}
