import { useEffect, useRef, useState } from 'react';
import { Users } from 'lucide-react';
import MonacoEditor from '@monaco-editor/react';
import type { OnMount } from '@monaco-editor/react';
import * as Y from 'yjs';
import type { SharedDocument, WorkspacePresence } from '../../../packages/shared/src/index';
import { languageFor } from './Editor';
import { decode, encode, localEdit, SharedSession } from './shared-document';
import { tabId } from './Presence';

type CodeEditor = Parameters<OnMount>[0];
type CodeModel = NonNullable<ReturnType<CodeEditor['getModel']>>;
type Decorations = ReturnType<CodeEditor['createDecorationsCollection']>;
type ModelEdits = Array<Parameters<CodeModel['applyEdits']>[0][number]>;

function decorate(session: SharedSession, model: CodeModel, people: WorkspacePresence[]) {
  return people.filter(person => person.client !== tabId() && person.cursor).flatMap(person => {
    try {
      const locate = (value: string) => Y.createAbsolutePositionFromRelativePosition(Y.decodeRelativePosition(decode(value)), session.doc);
      const anchor = locate(person.cursor!.anchor);
      const head = locate(person.cursor!.head);
      if (anchor?.type !== session.text || head?.type !== session.text) return [];
      function range(a: number, b: number) {
        const begin = model.getPositionAt(a);
        const end = model.getPositionAt(b);
        return { startLineNumber: begin.lineNumber, startColumn: begin.column, endLineNumber: end.lineNumber, endColumn: end.column };
      }
      return [
        { range: range(Math.min(anchor.index, head.index), Math.max(anchor.index, head.index)), options: { className: 'shared-selection' } },
        { range: range(head.index, head.index), options: { beforeContentClassName: 'shared-cursor', hoverMessage: { value: person.actor.name } } },
      ];
    } catch { return []; }
  });
}

function bind(session: SharedSession, code: CodeEditor, monaco: Parameters<OnMount>[1]) {
  const model = code.getModel()!;
  const disposers: { dispose: () => void }[] = [];
  let remote = false;
  const observe = (change: Y.YTextEvent) => {
    if (change.transaction.origin === localEdit) return;
    let offset = 0;
    const edits: ModelEdits = [];
    for (const delta of change.delta) {
      if (delta.retain) offset += delta.retain;
      if (delta.delete || typeof delta.insert === 'string') {
        edits.push({ range: monaco.Range.fromPositions(model.getPositionAt(offset), model.getPositionAt(offset + (delta.delete ?? 0))),
          text: typeof delta.insert === 'string' ? delta.insert : '' });
        offset += delta.delete ?? 0;
      }
    }
    remote = true;
    try {
      model.applyEdits(edits);
      if (model.getValue() !== session.text.toString()) model.setValue(session.text.toString());
    } finally { remote = false; }
  };
  session.text.observe(observe);
  disposers.push(model.onDidChangeContent(event => {
    if (remote) return;
    session.doc.transact(() => {
      for (const change of [...event.changes].sort((a, b) => b.rangeOffset - a.rangeOffset)) {
        if (change.rangeLength) session.text.delete(change.rangeOffset, change.rangeLength);
        if (change.text) session.text.insert(change.rangeOffset, change.text);
      }
    }, localEdit);
  }));
  const reportSelection = (selection: ReturnType<CodeEditor['getSelection']>) => {
    if (!selection) return;
    const position = (point: { lineNumber: number; column: number }) => encode(Y.encodeRelativePosition(
      Y.createRelativePositionFromTypeIndex(session.text, model.getOffsetAt(point))));
    session.cursor = { anchor: position(selection.getSelectionStart()), head: position(selection.getPosition()) };
  };
  disposers.push(code.onDidChangeCursorSelection(event => reportSelection(event.selection)));
  disposers.push(code.onDidFocusEditorText(() => reportSelection(code.getSelection())));
  disposers.push(code.addAction({ id: 'dualstate-shared-undo', label: 'Undo my shared edit',
    keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyZ], run: () => { session.undo.undo(); } }));
  disposers.push(code.addAction({ id: 'dualstate-shared-redo', label: 'Redo my shared edit',
    keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyZ, monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyY],
    run: () => { session.undo.redo(); } }));
  return () => { for (const disposable of disposers) disposable.dispose(); session.text.unobserve(observe); };
}

export default function SharedEditor({ url, path, identity, writable, theme, saved }: {
  url: string; path: string; identity: string; writable: boolean; theme: string; saved: () => Promise<unknown>;
}) {
  const [session, setSession] = useState<SharedSession>();
  const [snapshot, setSnapshot] = useState<SharedDocument>();
  const [status, setStatus] = useState('Opening shared draft…');
  const [error, setError] = useState('');
  const [committing, setCommitting] = useState(false);
  const mounted = useRef<{ editor: CodeEditor; dispose: () => void } | undefined>(undefined);
  const markers = useRef<Decorations | undefined>(undefined);
  useEffect(() => {
    const current = new SharedSession(url, path, identity, writable, (report, next) => {
      setSnapshot(report); setStatus(next);
    });
    setSession(current);
    void current.open();
    return () => { mounted.current?.dispose(); mounted.current = undefined; markers.current = undefined; current.close(); };
  }, [url, path, identity, writable]);

  useEffect(() => {
    const model = mounted.current?.editor.getModel();
    if (session && model) markers.current?.set(decorate(session, model, snapshot?.people ?? []));
  }, [session, snapshot]);

  const onMount: OnMount = (editor, monaco) => {
    if (!session) return;
    const model = editor.getModel()!;
    model.setEOL(monaco.editor.EndOfLineSequence.LF);
    model.setValue(session.text.toString());
    mounted.current = { editor, dispose: bind(session, editor, monaco) };
    markers.current = editor.createDecorationsCollection(decorate(session, model, snapshot?.people ?? []));
  };
  async function commit() {
    setError(''); setCommitting(true);
    try { await session?.publish(); await saved(); }
    catch (issue) { setError(issue instanceof Error ? issue.message : 'Shared commit failed'); }
    finally { setCommitting(false); }
  }
  return <section className="shared-editor" aria-label="Shared editing">
    <div className="shared-toolbar"><div><strong><Users size={15} /> Shared draft</strong><small role="status">{status}</small></div>
      {(snapshot?.people ?? []).filter(person => person.client !== tabId()).map(person =>
        <span className="presence-chip" key={person.actor.id + person.client}>{person.actor.name}</span>)}
      {writable && <button className="primary" disabled={!snapshot?.sharedChanges || committing || status !== 'Shared draft saved'} onClick={() => void commit()}>
        {committing ? 'Committing…' : 'Commit shared draft'}
      </button>}
    </div>
    {error && <p className="notice error" role="alert">{error}</p>}
    {snapshot && session && <MonacoEditor height="460px" defaultLanguage={languageFor(path)} defaultValue={session.text.toString()}
      theme={theme === 'light' ? 'vs' : 'vs-dark'} onMount={onMount}
      options={{ automaticLayout: true, minimap: { enabled: false }, fontSize: 14, scrollBeyondLastLine: false,
        readOnly: !writable, ariaLabel: 'Shared source editor' }} />}
    <p className="muted shared-description">Shared edits autosave separately. Commit the draft to make it available to Git diffs, previews, and impact analysis.</p>
  </section>;
}
