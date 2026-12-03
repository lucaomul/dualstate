import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { ReviewQueue } from '../apps/api/src/review-queue.ts';

const root = mkdtempSync(join(tmpdir(), 'dualstate-review-benchmark-'));
try {
  for (const size of [1000, 10000]) {
    const db = new DatabaseSync(join(root, size + '.sqlite'));
    try {
      db.exec('CREATE TABLE integrations(id TEXT PRIMARY KEY, project TEXT, report TEXT)');
      const queue = new ReviewQueue(db);
      const insert = db.prepare('INSERT INTO integrations VALUES(?,?,?)');
      db.exec('BEGIN');
      for (let index = 1; index <= size; index++) {
        const id = String(index);
        insert.run(id, 'project', JSON.stringify({
          stable: '0'.repeat(40), candidate: id.padStart(40,'0'), states: [{id: 's', head: id.padStart(40,'0')}],
          approved: index % 4 === 0, conflicts: [], reviews: [], impact: { diagnostics: [] },
          notes: [{text: 'x'.repeat(4096)}],
        }));
      }
      db.exec('COMMIT');
      const cursor = String(Math.floor(size / 2));
      for (const [label, before] of [['first', undefined], ['middle', cursor]]) {
        const samples = [];
        for (let i = 0; i < 105; i++) {
          const start = performance.now();
          const page = queue.page('project','open',8,before);
          const elapsed = performance.now() - start;
          if (page.items.length !== 8) throw new Error('Unexpected sample size');
          if (i >= 5) samples.push(elapsed);
        }
        samples.sort((a,b) => a-b);
        console.log(JSON.stringify({node:process.version, reports:size, page:label, measured:samples.length,
          p50ms:Number(samples[49].toFixed(3)),p95ms:Number(samples[94].toFixed(3))}));
      }
    } finally {
      db.close();
    }
  }
} finally {
  rmSync(root, {recursive:true,force:true});
}
