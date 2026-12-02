import * as Y from 'yjs';
import { IndexeddbPersistence } from 'y-indexeddb';
import type { SharedCursor, SharedDocument } from '../../../packages/shared/src/index';
import { api } from './api';
import { tabId } from './Presence';

export const localEdit = Symbol('local edit');
export function encode(data: Uint8Array) {
  let binary = '';
  for (let i = 0; i < data.length; i += 16_384) binary += String.fromCharCode(...data.subarray(i, i + 16_384));
  return btoa(binary);
}
export const decode = (data: string) => Uint8Array.from(atob(data), character => character.charCodeAt(0));

export class SharedSession {
  readonly doc = new Y.Doc();
  readonly text = this.doc.getText('source');
  readonly undo = new Y.UndoManager(this.text, { trackedOrigins: new Set([localEdit]) });
  cursor: SharedCursor | undefined;
  private baseline = new Y.Doc();
  private persistence?: IndexeddbPersistence;
  private pending: Uint8Array | undefined;
  private timer?: ReturnType<typeof setTimeout>;
  private closed = false;
  private synchronizing = false;
  private flushing = false;
  private retryDelay = 1_200;
  private version = 0;
  private report: SharedDocument | undefined;

  constructor(private url: string, private path: string, private identity: string, private writable: boolean,
    private notify: (report: SharedDocument | undefined, status: string) => void) {}

  async open() {
    try {
      const room = this.writable ? await api<SharedDocument>(this.url, 'POST', { path: this.path })
        : await api<SharedDocument>(this.url + '?path=' + encodeURIComponent(this.path));
      if (this.closed) return;
      this.accept(room);
      if (this.writable && typeof indexedDB !== 'undefined') {
        const store = new IndexeddbPersistence(JSON.stringify(['dualstate-shared-v1', this.identity, this.url, this.path]), this.doc);
        this.persistence = store;
        // A blocked browser database must not delay opening the editor.
        let handle: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([store.whenSynced, new Promise(resolve => { handle = setTimeout(resolve, 750); })]).finally(() => clearTimeout(handle));
      }
      if (this.closed) return;
      this.doc.on('update', this.onUpdate);
      this.captureRecovered();
      this.notify(room, this.pending ? 'Recovering local edits…' : 'Shared draft connected');
      this.schedule(0);
    } catch (issue) {
      if (!this.closed) this.notify(undefined, issue instanceof Error ? issue.message : 'Shared draft unavailable');
    }
  }

  private accept(room: SharedDocument) {
    if (room.update) {
      const update = decode(room.update);
      Y.applyUpdate(this.baseline, update);
      Y.applyUpdate(this.doc, update, this);
    }
    this.version = room.version;
    this.report = room;
  }

  private captureRecovered() {
    if (!this.writable) return;
    const draft = Y.encodeStateAsUpdate(this.doc);
    const synced = Y.encodeStateAsUpdate(this.baseline);
    if (draft.length !== synced.length || draft.some((byte, index) => byte !== synced[index])) {
      this.pending = Y.encodeStateAsUpdate(this.doc, Y.encodeStateVector(this.baseline));
    }
  }

  private onUpdate = (update: Uint8Array, origin: unknown) => {
    if (origin === this || !this.writable) return;
    this.pending = this.pending ? Y.mergeUpdates([this.pending, update]) : update;
    this.notify(this.report, 'Saving shared draft…');
    this.schedule(140);
  };

  private schedule(delay: number) {
    clearTimeout(this.timer);
    if (!this.closed) this.timer = setTimeout(() => void this.sync(), delay);
  }

  private async sync() {
    if (this.synchronizing || this.closed) return;
    this.synchronizing = true;
    const sent = this.pending;
    if (sent) this.pending = undefined;
    this.flushing = Boolean(sent);
    try {
      const cursor = encode(Y.encodeStateVector(this.baseline));
      const vector = cursor.length <= 4096 ? cursor : undefined;
      const query = new URLSearchParams({ path: this.path, known: String(this.version) });
      if (vector) query.set('vector', vector);
      const room = this.writable
        ? await api<SharedDocument>(this.url, 'PUT', { client: tabId(), path: this.path, known: this.version,
            update: sent && encode(sent), cursor: this.cursor, vector })
        : await api<SharedDocument>(this.url + '?' + query);
      if (this.closed) return;
      this.accept(room);
      this.retryDelay = 1_200;
      this.notify(room, this.pending ? 'Saving shared draft…' : 'Shared draft saved');
    } catch (issue) {
      this.retryDelay = Math.min(this.retryDelay * 2, 8_000);
      if (sent) this.pending = this.pending ? Y.mergeUpdates([sent, this.pending]) : sent;
      if (!this.closed) this.notify(this.report, issue instanceof Error ? issue.message + ' · Retrying…' : 'Connection interrupted · Retrying…');
    } finally {
      this.synchronizing = false;
      this.flushing = false;
      this.schedule(this.retryDelay);
    }
  }

  async publish() {
    if (!this.report || this.pending || this.flushing) throw new Error('Wait for the shared draft to finish syncing.');
    await api(this.url + '/publish', 'POST', { path: this.path, version: this.version });
    this.schedule(0);
  }

  close() {
    this.closed = true;
    clearTimeout(this.timer);
    void this.persistence?.destroy().catch(() => undefined);
    this.undo.destroy();
    this.doc.destroy();
    this.baseline.destroy();
  }
}
