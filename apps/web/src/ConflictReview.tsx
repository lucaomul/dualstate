import { ArrowDownToLine, FileCode2, GitMerge, Pencil, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { ConflictDetail, ConflictResolution } from '../../../packages/shared/src/index';

type Choice = 'candidate' | 'incoming' | 'delete' | 'edit';
const defaultLabels = { base: 'Common base', candidate: 'Current candidate', incoming: 'Incoming state' };

function ConflictEditor({ detail, disabled, change, labels }: {
  detail: ConflictDetail; disabled: boolean; labels: typeof defaultLabels; change: (edit: ConflictResolution) => void;
}) {
  const [choice, setChoice] = useState<Choice>();
  const [source, setSource] = useState(detail.versions.find(version => version.side === 'candidate' && version.content !== null)?.content ??
    detail.versions.find(version => version.content !== null)?.content ?? '');
  const candidate = detail.versions.find(version => version.side === 'candidate');
  const incoming = detail.versions.find(version => version.side === 'incoming');
  const hasText = detail.versions.some(version => version.content !== null);

  function choose(next: Choice) {
    setChoice(next);
    change(next === 'edit' ? { path: detail.path, content: source } : { path: detail.path, use: next });
  }

  return <section className="conflict-file">
    <header><FileCode2 size={16} /><h3>{detail.path}</h3>{choice && <span className="badge">Resolution selected</span>}</header>
    <details>
      <summary>Compare versions</summary>
      <div className="conflict-versions">
        {(['base', 'candidate', 'incoming'] as const).map(side => {
          const version = detail.versions.find(item => item.side === side);
          return <div key={side}><h4>{labels[side]}</h4><pre className="patch">{version ? version.content ?? 'Binary or large file' : 'File absent'}</pre></div>;
        })}
      </div>
    </details>
    <div className="actions" role="group" aria-label={'Resolution for ' + detail.path}>
      {candidate && <button type="button" disabled={disabled} aria-pressed={choice === 'candidate'} onClick={() => choose('candidate')}><ArrowDownToLine size={14} /> Keep {labels.candidate.toLowerCase()}</button>}
      {incoming && <button type="button" disabled={disabled} aria-pressed={choice === 'incoming'} onClick={() => choose('incoming')}><ArrowDownToLine size={14} /> Take {labels.incoming.toLowerCase()}</button>}
      {hasText && <button type="button" disabled={disabled} aria-pressed={choice === 'edit'} onClick={() => choose('edit')}><Pencil size={14} /> Edit merged text</button>}
      <button type="button" disabled={disabled} aria-pressed={choice === 'delete'} onClick={() => choose('delete')}><Trash2 size={14} /> Remove file</button>
    </div>
    {choice === 'edit' && <label>Resolution for {detail.path}
      <textarea className="resolution-source" spellCheck={false} rows={6} disabled={disabled} value={source} onChange={event => {
        setSource(event.target.value); change({ path: detail.path, content: event.target.value });
      }} />
    </label>}
  </section>;
}

export function ConflictReview({ report, disabled, submit, labels = defaultLabels, action = 'Build resolved candidate' }: {
  report: { conflicts: string[]; conflictDetails?: ConflictDetail[] }; disabled: boolean;
  labels?: typeof defaultLabels; action?: string; submit: (edits: ConflictResolution[]) => void;
}) {
  const [choices, setChoices] = useState<Record<string, ConflictResolution>>({});
  const ready = Object.keys(choices).length;
  return <form className="conflict-review" onSubmit={event => {
    event.preventDefault();
    if (!disabled && ready === report.conflicts.length) submit(report.conflicts.map(path => choices[path]));
  }}>
    <header><strong>Resolve conflicts</strong><span className="badge" role="status">{ready} of {report.conflicts.length} selected</span></header>
    {report.conflictDetails?.map(detail => <ConflictEditor key={detail.path} detail={detail} disabled={disabled} labels={labels}
      change={choice => setChoices(current => ({ ...current, [detail.path]: choice }))} />)}
    <button className="primary" disabled={disabled || ready !== report.conflicts.length}><GitMerge size={16} /> {action}</button>
  </form>;
}
