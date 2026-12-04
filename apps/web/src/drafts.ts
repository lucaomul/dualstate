export interface EditorDraft {
  original: string;
  text: string;
  revision: string;
  newFile: boolean;
  proposal?: boolean;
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

// Drafts are stored per workspace; account closure must preserve other members' offline edits.
export async function eraseBrowserDrafts(actor: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([eraseOwnDrafts(actor),new Promise<never>((_,reject)=>{
      timer=setTimeout(()=>reject(new Error('Browser storage is busy')),3000);
    })]);
  } finally { clearTimeout(timer); }
}

async function eraseOwnDrafts(actor: string) {
  if (typeof indexedDB === 'undefined') return;
  const db=await database();
  await new Promise<void>((resolve,reject)=>{
    const tx=db.transaction('drafts','readwrite'), store=tx.objectStore('drafts');
    const prefix=actor+':';
    const cursor=store.index('workspace').openKeyCursor(IDBKeyRange.bound(prefix,prefix+'\uffff'));
    cursor.onsuccess=()=>{
      if(!cursor.result)return;
      store.delete(cursor.result.primaryKey); cursor.result.continue();
    };
    tx.oncomplete=()=>resolve();
    tx.onabort=()=>reject(tx.error);
  });
  if (typeof indexedDB.databases !== 'function') throw new Error('Browser cannot enumerate shared drafts');
  for(const {name} of await indexedDB.databases()) {
    if (!name?.startsWith('["dualstate-shared-v1",')) continue;
    let key;
    try {key=JSON.parse(name);} catch {continue;}
    if (!Array.isArray(key)||key[1]!==actor) continue;
    await new Promise<void>((resolve,reject)=>{
      const remove=indexedDB.deleteDatabase(name);
      remove.onsuccess=()=>resolve(); remove.onerror=()=>reject(remove.error);
      remove.onblocked=()=>reject(new Error('Close other editor tabs to finish removing offline drafts'));
    });
  }
}
