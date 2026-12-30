export interface SyncJournal {
  read(id: string): Promise<string | undefined>;
  save(id: string, document: string): Promise<void>;
  remove(id: string): Promise<void>;
}

type StoreOperation<T> = (store: IDBObjectStore) => IDBRequest<T>;

function run<T>(db: IDBDatabase, operation: StoreOperation<T>, resolve: (value: T) => void, failed: () => void): void {
  try {
    const transaction = db.transaction('history', 'readwrite');
    const request = operation(transaction.objectStore('history'));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = failed;
  } catch {
    failed();
  } finally {
    db.close();
  }
}

function transact<T>(operation: StoreOperation<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('streamsplease.sync.v1', 1);
    const failed = () => reject(new Error('Cannot save sync history on this device. Check available storage.'));
    open.onupgradeneeded = () => open.result.createObjectStore('history');
    open.onerror = failed;
    open.onblocked = failed;
    open.onsuccess = () => run(open.result, operation, resolve, failed);
  });
}

export const syncJournal: SyncJournal = {
  read: (id) => transact((store) => store.get(id)),
  save: async (id, document) => { await transact((store) => store.put(document, id)); },
  remove: (id) => transact((store) => store.delete(id))
};
