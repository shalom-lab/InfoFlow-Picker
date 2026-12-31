// Queue rows and their image bytes share one transaction on completion/cancel.
const DB_NAME = 'infoflow-picker-sync-images';
let connection;

function openDatabase() {
  if (!connection) connection = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 2);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('images')) db.createObjectStore('images');
      const jobs = db.createObjectStore('jobs', { keyPath: 'id' });
      jobs.createIndex('status', 'status');
      db.createObjectStore('meta');
    };
    request.onerror = () => {
      connection = null;
      reject(request.error);
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); connection = null; };
      db.onclose = () => { connection = null; };
      resolve(db);
    };
  });
  return connection;
}

// Schedule requests synchronously or inside IDB callbacks. Resolve only on commit.
export async function syncTransaction(stores, mode, run) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode, { durability: 'strict' });
    let result;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error || new Error('Storage transaction aborted'));
    try {
      run(tx, (value) => { result = value; });
    } catch (error) {
      tx.abort();
      reject(error);
    }
  });
}

function withStore(mode, operation) {
  return syncTransaction(['images'], mode, (tx, done) => {
    const request = operation(tx.objectStore('images'));
    if (request) request.onsuccess = () => done(request.result);
  });
}

export async function putSyncImage(blob) {
  const id = crypto.randomUUID();
  // Persist owned bytes, independent of a popup's temporary Blob backing file.
  const record = { bytes: await blob.arrayBuffer(), type: blob.type };
  await withStore('readwrite', (store) => store.put(record, id));
  return id;
}

export async function getSyncImage(id) {
  const record = await withStore('readonly', (store) => store.get(id));
  if (!record) throw new Error(`Local queued image is missing: ${id}`);
  return record instanceof Blob ? record : new Blob([record.bytes], { type: record.type });
}

export async function deleteSyncImages(images = []) {
  const ids = images.map((image) => image?.storageId).filter(Boolean);
  if (!ids.length) return;
  await withStore('readwrite', (store) => {
    for (const id of ids) store.delete(id);
  });
}
