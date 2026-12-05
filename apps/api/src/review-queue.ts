import type { DatabaseSync } from 'node:sqlite';
import type { ReviewQueueItem, ReviewQueuePage, ReviewQueueView } from '../../../packages/shared/src/review-queue.ts';
import { InputError } from './git.ts';

export class ReviewQueue {
  private readonly db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec("CREATE INDEX IF NOT EXISTS review_queue_page ON integrations(project, coalesce(json_extract(report,'$.approved'),0))");
  }

  page(project: string, view: ReviewQueueView, size: number, before?: string): ReviewQueuePage {
    let boundary = Number.MAX_SAFE_INTEGER;
    if (before) {
      const cursor = this.db.prepare('SELECT rowid AS sequence FROM integrations WHERE project=? AND id=?').get(project, before);
      if (!cursor) throw new InputError('Review cursor not found', 404);
      boundary = Number(cursor.sequence);
    }
    const rows = this.db.prepare(`SELECT id,
      json_extract(report,'$.stable') AS stable, json_extract(report,'$.candidate') AS candidate,
      json_extract(report,'$.expiredCandidate.revision') AS expiredRevision, json_extract(report,'$.states') AS states, json_array_length(report,'$.conflicts') AS conflicts,
      json_array_length(report,'$.impact.diagnostics') AS diagnostics,
      EXISTS(SELECT 1 FROM json_each(report,'$.reviews') AS review
        WHERE json_extract(review.value,'$.decision')='needs_changes'
        AND json_extract(review.value,'$.revision')=json_extract(report,'$.candidate')) AS changesRequested
      FROM integrations WHERE project=? AND coalesce(json_extract(report,'$.approved'),0)=? AND (json_type(report,'$.expiredCandidate') IS NOT NULL)=? AND rowid<?
      ORDER BY rowid DESC LIMIT ?`).all(project, Number(view === 'integrated'), Number(view === 'expired'), boundary, size + 1);
    const items = rows.slice(0, size).map(row => ({
      id: String(row.id), stable: String(row.stable), candidate: row.candidate ? String(row.candidate) : null,
      ...(typeof row.expiredRevision === 'string' && {expiredRevision:row.expiredRevision}),
      changesRequested: Boolean(row.changesRequested), conflicts: Number(row.conflicts),
      diagnostics: row.diagnostics === null ? null : Number(row.diagnostics),
      states: (JSON.parse(String(row.states)) as ReviewQueueItem['states']).map(input => ({id: input.id, head: input.head})),
    }));
    return {items, next: rows.length > size ? items[items.length - 1].id : null};
  }
}
