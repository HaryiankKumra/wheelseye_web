import { openDB, IDBPDatabase } from 'idb';

const DB_NAME = 'wheel-offline';
const STORE = 'pending_chunks';

let db: IDBPDatabase | null = null;

async function getDb() {
  if (db) return db;
  db = await openDB(DB_NAME, 1, {
    upgrade(db) {
      db.createObjectStore(STORE, { autoIncrement: true });
    },
  });
  return db;
}

export async function enqueue(chunk: object): Promise<void> {
  const d = await getDb();
  await d.add(STORE, chunk);
}

export async function dequeueAll(): Promise<{ key: IDBValidKey; value: object }[]> {
  const d = await getDb();
  const keys = await d.getAllKeys(STORE);
  const values = await d.getAll(STORE);
  return keys.map((key, i) => ({ key, value: values[i] }));
}

export async function deleteKey(key: IDBValidKey): Promise<void> {
  const d = await getDb();
  await d.delete(STORE, key);
}

export async function queueSize(): Promise<number> {
  const d = await getDb();
  return d.count(STORE);
}
