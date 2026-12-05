import { DatabaseSync } from 'node:sqlite';
import * as Y from 'yjs';
import type { SharedDocument, WorkspacePresence } from '../../../packages/shared/src/index.ts';
import { InputError } from './git.ts';

interface RoomKey { project: string; state: string; path: string }
interface Room { version: number; snapshot: Uint8Array; text: string; published: string }
export type PresenceVisibility = 'workspace' | 'online' | 'hidden';
type PresenceEntry = WorkspacePresence & { until: number };
const maxSnapshot = 768 * 1024;
const maxSource = 256 * 1024;

function checkSource(text: string) {
  if (text.includes('\r') || text.includes('\0') || Buffer.byteLength(text) > maxSource) {
    throw new InputError('Shared editing requires LF text up to 256 KiB');
  }
}

export class Collaboration {
  private db: DatabaseSync;
  private now: () => number;
  private eligible?: (project: string, actor: string) => boolean;
  private active = new Map<string, Map<string, PresenceEntry>>();
  private publishing = new Set<string>();

  constructor(file: string, now = Date.now, eligible?: (project: string, actor: string) => boolean) {
    this.now = now;
    this.eligible = eligible;
    this.db = new DatabaseSync(file);
    this.db.exec(`PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS shared_documents (
        project TEXT NOT NULL, state TEXT NOT NULL, path TEXT NOT NULL, version INTEGER NOT NULL,
        snapshot BLOB NOT NULL, text TEXT NOT NULL, published TEXT NOT NULL,
        PRIMARY KEY(project, state, path)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS presence_privacy (
        actor TEXT PRIMARY KEY, mode TEXT NOT NULL CHECK(mode IN ('online','hidden'))
      ) STRICT`);
  }

  close() { this.db.close(); }

  private read({ project, state, path }: RoomKey) {
    return this.db.prepare('SELECT version,snapshot,text,published FROM shared_documents WHERE project=? AND state=? AND path=?')
      .get(project, state, path) as Room | undefined;
  }

  view(key: RoomKey, known?: number, vector?: string): SharedDocument {
    const row = this.db.prepare('SELECT version,text<>published AS changed FROM shared_documents WHERE project=? AND state=? AND path=?')
      .get(key.project, key.state, key.path);
    if (!row) throw new InputError('This file has no shared draft yet', 404);
    const version = Number(row.version);
    const snapshot = known === version ? undefined : this.db.prepare('SELECT snapshot FROM shared_documents WHERE project=? AND state=? AND path=?')
      .get(key.project, key.state, key.path)?.snapshot as Uint8Array | undefined;
    let update = snapshot ? Buffer.from(snapshot).toString('base64') : null;
    if (snapshot && vector) {
      const doc = new Y.Doc();
      try {
        Y.applyUpdate(doc, snapshot);
        update = Buffer.from(Y.encodeStateAsUpdate(doc, Buffer.from(vector, 'base64'))).toString('base64');
      } catch { throw new InputError('Invalid shared draft state vector', 400); }
      finally { doc.destroy(); }
    }
    return {
      version, update, sharedChanges: Boolean(row.changed),
      people: this.people(key.project).filter(person => person.state === key.state && person.path === key.path),
    };
  }

  open(key: RoomKey, source: string) {
    if (!this.read(key)) {
      checkSource(source);
      const count = this.db.prepare('SELECT count(*) AS total FROM shared_documents WHERE project=?').get(key.project);
      if (Number(count?.total) >= 300) throw new InputError('Shared document limit reached for this project', 429);
      const doc = new Y.Doc();
      try {
        doc.getText('source').insert(0, source);
        this.db.prepare('INSERT INTO shared_documents VALUES (?,?,?,?,?,?,?)')
          .run(key.project, key.state, key.path, 1, Y.encodeStateAsUpdate(doc), source, source);
      } finally { doc.destroy(); }
    }
    return this.view(key);
  }

  sync(key: RoomKey, incoming: string, known: number, vector?: string) {
    const room = this.read(key);
    if (!room) throw new InputError('Open the shared draft first', 404);
    const update = Buffer.from(incoming, 'base64');
    const doc = new Y.Doc();
    try {
      const source = doc.getText('source');
      Y.applyUpdate(doc, room.snapshot);
      try {
        const { structs } = Y.decodeUpdate(update);
        if (structs.some(item => item instanceof Y.Item &&
          (!(item.content instanceof Y.ContentString || item.content instanceof Y.ContentDeleted) ||
            (typeof item.parent === 'string' && item.parent !== 'source')))) throw new Error('Unsupported structure');
        Y.applyUpdate(doc, update);
        if (doc.share.size !== 1 || doc.store.pendingStructs || doc.store.pendingDs) throw new Error('Incomplete update');
      } catch { throw new InputError('Invalid or incomplete shared text update', 409); }
      const text = source.toString();
      checkSource(text);
      const snapshot = Y.encodeStateAsUpdate(doc);
      if (snapshot.byteLength > maxSnapshot) throw new InputError('Shared draft history limit reached. Preserve a local copy before creating a new file.', 413);
      if (!Buffer.from(room.snapshot).equals(snapshot)) {
        this.db.prepare('UPDATE shared_documents SET snapshot=?,text=?,version=version+1 WHERE project=? AND state=? AND path=?')
          .run(snapshot, text, key.project, key.state, key.path);
      }
    } finally { doc.destroy(); }
    return this.view(key, known, vector);
  }

  async publish(key: RoomKey, version: number, current: () => Promise<{ content: string; revision: string }>,
    save: (text: string, revision: string) => Promise<{ revision: string }>) {
    const room = this.read(key);
    if (!room || room.version !== version) throw new InputError('The shared draft changed. Review the latest draft before committing.', 409);
    const lockKey = JSON.stringify(key);
    if (this.publishing.has(lockKey)) throw new InputError('Someone is committing this shared draft', 409);
    this.publishing.add(lockKey);
    try {
      const committed = await current();
      if (committed.content !== room.published && committed.content !== room.text) {
        throw new InputError('The Git file changed outside this shared draft. Copy the draft and reconcile it with the Git version before committing.', 409);
      }
      const result = await save(room.text, committed.revision);
      this.db.prepare('UPDATE shared_documents SET published=?,version=version+1 WHERE project=? AND state=? AND path=?')
        .run(room.text, key.project, key.state, key.path);
      return result;
    } finally { this.publishing.delete(lockKey); }
  }

  visibility(actor: string): PresenceVisibility {
    const row = this.db.prepare('SELECT mode FROM presence_privacy WHERE actor=?').get(actor);
    return row ? row.mode as PresenceVisibility : 'workspace';
  }

  setVisibility(actor: string, mode: PresenceVisibility) {
    if (mode === 'workspace') this.db.prepare('DELETE FROM presence_privacy WHERE actor=?').run(actor);
    else this.db.prepare('INSERT INTO presence_privacy VALUES (?,?) ON CONFLICT(actor) DO UPDATE SET mode=excluded.mode').run(actor, mode);
    this.removePresence(actor);
  }

  disconnect(project: string, actor: string, client: string) {
    const entries = this.active.get(project);
    entries?.delete(actor + ':' + client);
    if (!entries?.size) this.active.delete(project);
  }

  private expire() {
    const time = this.now();
    for (const [id, entries] of this.active) {
      for (const [client, entry] of entries) if (entry.until <= time) entries.delete(client);
      if (!entries.size) this.active.delete(id);
    }
  }

  people(project: string): WorkspacePresence[] {
    this.expire();
    return [...this.active.get(project)?.values() ?? []].filter(entry => this.eligible?.(project, entry.actor.id) ?? true).map(({ client, actor, state, path, cursor }) => ({ client, actor, state, path, cursor }));
  }

  removePresence(actor: string, project?: string) {
    for (const [id, entries] of this.active) {
      if (project && id !== project) continue;
      for (const [key, presence] of entries) if (presence.actor.id === actor) entries.delete(key);
      if (!entries.size) this.active.delete(id);
    }
  }

  heartbeat(project: string, presence: WorkspacePresence) {
    const mode = this.visibility(presence.actor.id);
    if (mode === 'hidden') return;
    if (mode === 'online') presence = { client: presence.client, actor: presence.actor };
    this.expire();
    const entries = this.active.get(project) ?? new Map<string, PresenceEntry>();
    const key = presence.actor.id + ':' + presence.client;
    if (!entries.has(key) && entries.size >= 96) throw new InputError('Project presence limit reached', 429);
    entries.set(key, { ...presence, until: this.now() + 30_000 });
    this.active.set(project, entries);
  }
}
