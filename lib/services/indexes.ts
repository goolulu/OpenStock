// Cache only successful initialization, per model/connection. A failed index must block writes.
const ready = new WeakMap<object, Promise<unknown>>();
export async function ensureIndexes(model: { createIndexes(): Promise<unknown> }) {
    let task = ready.get(model);
    if (!task) {
        task = model.createIndexes().catch((error) => { ready.delete(model); throw error; });
        ready.set(model, task);
    }
    await task;
}
