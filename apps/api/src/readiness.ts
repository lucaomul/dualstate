import { statfs } from 'node:fs/promises';
import { z } from 'zod';
import type { ReadinessReason } from '../../../packages/shared/src/index.ts';

export const readinessOptions = z.object({
  minFreeBytes: z.number().int().positive().safe().default(1),
  runnerMaxAgeMs: z.number().int().min(1000).max(600_000).optional(),
}).strict().default({ minFreeBytes: 1 });
export type ReadinessOptions = z.input<typeof readinessOptions>;

type Storage = { available: boolean; freeBytes: number | null };
type ReadinessStatus = { status: 'ready' | 'not_ready'; reasons: ReadinessReason[]; freeBytes: number | null };

export class WorkspaceReadiness {
  private cached?: { expires: number; snapshot: Storage };
  private probing?: Promise<Storage>;
  private draining = false;
  private root: string;
  private config: z.output<typeof readinessOptions>;
  private readDatabase: () => void;
  private runnerLastSeen: () => string | null;
  private clock: () => number;

  constructor(root: string, config: z.output<typeof readinessOptions>, readDatabase: () => void,
    runnerLastSeen: () => string | null, clock = Date.now) {
    this.root = root;
    this.config = config;
    this.readDatabase = readDatabase;
    this.runnerLastSeen = runnerLastSeen;
    this.clock = clock;
  }

  stop() { this.draining = true; }

  private storage() {
    if (this.cached && this.cached.expires > this.clock()) return Promise.resolve(this.cached.snapshot);
    if (!this.probing) {
      this.probing = (async () => {
        let snapshot: Storage;
        try {
          const disk = await statfs(this.root);
          snapshot = { available: true, freeBytes: disk.bavail * disk.bsize };
        } catch { snapshot = { available: false, freeBytes: null }; }
        this.cached = { expires: this.clock() + 1000, snapshot };
        return snapshot;
      })().finally(() => { this.probing = undefined; });
    }
    return this.probing;
  }

  async status(): Promise<ReadinessStatus> {
    const reasons: ReadinessReason[] = [];
    if (this.draining) return { status: 'not_ready', reasons: ['draining'], freeBytes: null };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const disk = await Promise.race([this.storage(), new Promise<Storage>(resolve => {
      timer = setTimeout(() => resolve({ available: false, freeBytes: null }), 1000).unref();
    })]).finally(() => clearTimeout(timer));
    if (!disk.available || disk.freeBytes === null) reasons.push('storage_unavailable');
    else if (disk.freeBytes < this.config.minFreeBytes) reasons.push('low_disk');
    if (this.draining) reasons.push('draining');
    else {
      try { this.readDatabase(); } catch { reasons.push('database_unavailable'); }
    }
    const last = this.runnerLastSeen();
    if (this.config.runnerMaxAgeMs !== undefined && (!last || this.clock() - Date.parse(last) > this.config.runnerMaxAgeMs))
      reasons.push('runner_stale');
    return { status: reasons.length ? 'not_ready' : 'ready', reasons, freeBytes: disk.freeBytes };
  }
}
