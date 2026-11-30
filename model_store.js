const DATABASE_NAME = 'break2learn-v5-model-library';
const DATABASE_VERSION = 2;
const MODEL_STORE = 'models';
const PENDING_DELETE_STORE = 'pendingBackendDeletes';

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('IndexedDB request failed.'));
  });
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error || new Error('IndexedDB transaction was aborted.'));
    transaction.onerror = () => reject(transaction.error || new Error('IndexedDB transaction failed.'));
  });
}

export class ModelStore {
  constructor() { this.database = null; }

  async open() {
    if (!globalThis.indexedDB) throw new Error('This browser does not support IndexedDB. Local model storage is unavailable.');
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(MODEL_STORE)) {
        const store = database.createObjectStore(MODEL_STORE, {keyPath: 'id'});
        store.createIndex('uploadedAt', 'uploadedAt', {unique: false});
      }
      if (!database.objectStoreNames.contains(PENDING_DELETE_STORE)) {
        database.createObjectStore(PENDING_DELETE_STORE, {keyPath: 'id'});
      }
    };
    this.database = await requestResult(request);
    this.database.onversionchange = () => this.database?.close();
    return this;
  }

  ensureOpen() {
    if (!this.database) throw new Error('Local model storage has not opened. Refresh the page and retry.');
  }

  async list() {
    this.ensureOpen();
    const transaction = this.database.transaction(MODEL_STORE, 'readonly');
    const done = transactionDone(transaction);
    const records = await requestResult(transaction.objectStore(MODEL_STORE).getAll());
    await done;
    return records.sort((a, b) => Date.parse(b.uploadedAt) - Date.parse(a.uploadedAt));
  }

  async get(id) {
    this.ensureOpen();
    const transaction = this.database.transaction(MODEL_STORE, 'readonly');
    const done = transactionDone(transaction);
    const record = await requestResult(transaction.objectStore(MODEL_STORE).get(id));
    await done;
    return record;
  }

  async put(record) {
    this.ensureOpen();
    const estimate = record.originalBlob?.size + (record.sceneBlob?.size || 0);
    if (estimate && navigator.storage?.estimate) {
      try {
        const storage = await navigator.storage.estimate();
        if (storage.quota && (storage.usage || 0) + estimate > storage.quota * .98) {
          throw new DOMException('The uploaded model may exceed this browser storage quota.', 'QuotaExceededError');
        }
      } catch (error) {
        if (error?.name === 'QuotaExceededError') throw error;
        // The IndexedDB write below remains the authoritative quota check.
      }
    }
    const transaction = this.database.transaction(MODEL_STORE, 'readwrite');
    const done = transactionDone(transaction);
    transaction.objectStore(MODEL_STORE).put(record);
    await done;
    return record;
  }

  async delete(id) {
    this.ensureOpen();
    const transaction = this.database.transaction(MODEL_STORE, 'readwrite');
    const done = transactionDone(transaction);
    transaction.objectStore(MODEL_STORE).delete(id);
    await done;
  }

  async queueBackendDelete(id) {
    this.ensureOpen();
    const transaction = this.database.transaction(PENDING_DELETE_STORE, 'readwrite');
    const done = transactionDone(transaction);
    transaction.objectStore(PENDING_DELETE_STORE).put({id, queuedAt: new Date().toISOString()});
    await done;
  }

  async listPendingBackendDeletes() {
    this.ensureOpen();
    const transaction = this.database.transaction(PENDING_DELETE_STORE, 'readonly');
    const done = transactionDone(transaction);
    const records = await requestResult(transaction.objectStore(PENDING_DELETE_STORE).getAll());
    await done;
    return records;
  }

  async clearPendingBackendDelete(id) {
    this.ensureOpen();
    const transaction = this.database.transaction(PENDING_DELETE_STORE, 'readwrite');
    const done = transactionDone(transaction);
    transaction.objectStore(PENDING_DELETE_STORE).delete(id);
    await done;
  }
}
