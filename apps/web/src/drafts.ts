export interface EditorDraft {
  original: string;
  text: string;
  revision: string;
  newFile: boolean;
}

interface StoredDraft extends EditorDraft { workspace: string; path: string }

let connection: Promise<IDBDatabase> | undefined;
function database() {
  connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('dualstate-code-studio', 1);
    open.onupgradeneeded = () => {
      const store = open.result.createObjectStore('drafts', { keyPath: ['workspace', 'path'] });
      store.createIndex('workspace', 'workspace');
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  return connection;
}

export async function readDrafts(workspace: string): Promise<StoredDraft[]> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const read = db.transaction('drafts').objectStore('drafts').index('workspace').getAll(workspace);
    read.onsuccess = () => resolve(read.result);
    read.onerror = () => reject(read.error);
  });
}

export async function writeDraft(workspace: string, path: string, value: EditorDraft | undefined) {
  const db = await database();
  return new Promise<void>((resolve, reject) => {
    const transaction = db.transaction('drafts', 'readwrite');
    const store = transaction.objectStore('drafts');
    if (value) store.put({ workspace, path, ...value });
    else store.delete([workspace, path]);
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  });
}

export async function insertProposalDraft(workspace: string, path: string, value: EditorDraft) {
  const db = await database();
  return new Promise<void>((resolve, reject) => {
    const transaction = db.transaction('drafts', 'readwrite');
    transaction.objectStore('drafts').add({ workspace, path, ...value });
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(new Error('An editor draft already exists or could not be stored. Review it in Code Studio.'));
  });
}
