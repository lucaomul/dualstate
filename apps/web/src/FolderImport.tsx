import { FolderInput } from 'lucide-react';
import { useState } from 'react';
import type { Project } from '../../../packages/shared/src/index';
import { api } from './api';

const excludedDirectories = new Set(['.git', 'node_modules', '.next', '.vite', 'dist', 'coverage']);
const maxFile = 256 * 1024;
const maxRequest = 2 * 1024 * 1024;

function selectedFiles(files: FileList) {
  const sources: { path: string; file: File }[] = [];
  let omitted = 0;
  let bytes = 0;
  for (const file of files) {
    const [, ...parts] = file.webkitRelativePath.split('/');
    const name = parts.at(-1);
    if (!name) throw new Error('Choose a directory using the folder picker.');
    if (parts.slice(0, -1).some(part => excludedDirectories.has(part.toLowerCase())) ||
        (/^\.env(?:\.|$)/i.test(name) && !/^\.env\.(?:example|sample)$/i.test(name))) {
      omitted++;
      continue;
    }
    const path = parts.join('/');
    if (file.size > maxFile) throw new Error(path + ' exceeds the 256 KiB source limit.');
    if ((bytes += file.size) > maxRequest || sources.length >= 2_000) {
      throw new Error('This directory exceeds the folder upload limits. Try a smaller directory or a Git snapshot.');
    }
    sources.push({ path, file });
  }
  if (!sources.length) throw new Error('No supported source files were found.');
  return { sources, omitted };
}

export function FolderImport({ created }: { created: (project: Project) => Promise<void> }) {
  const [selection, setSelection] = useState<{ sources: { path: string; file: File }[]; omitted: number }>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return <form className="form" onSubmit={async event => {
    event.preventDefault();
    if (!selection) return;
    const name = String(new FormData(event.currentTarget).get('name'));
    setBusy(true); setError('');
    try {
      const decoder = new TextDecoder('utf-8', { fatal: true });
      const files = [];
      for (const { path, file } of selection.sources) {
        try {
          const content = decoder.decode(await file.arrayBuffer());
          if (content.includes('\0')) throw new Error('Binary input');
          files.push({ path, content });
        } catch { throw new Error(path + ' is not UTF-8 text. No project was created.'); }
      }
      const payload = { name, files };
      if (new Blob([JSON.stringify(payload)]).size > maxRequest) throw new Error('The encoded source exceeds the folder upload limit.');
      await created(await api<Project>('/projects', 'POST', payload));
    } catch (issue) { setError(issue instanceof Error ? issue.message : 'Folder import failed'); }
    finally { setBusy(false); }
  }}>
    <p className="muted">Preserves source paths. Skips Git metadata, dependencies, common build folders, and local environment files. Accepts UTF-8 text up to 2 MiB per upload.</p>
    <label>Folder project name<input name="name" disabled={busy} required maxLength={80} /></label>
    <label>Source folder<input type="file" disabled={busy} {...{ webkitdirectory: '' }} onChange={event => {
      setSelection(undefined); setError('');
      if (!event.currentTarget.files?.length) return;
      try { setSelection(selectedFiles(event.currentTarget.files)); }
      catch (issue) { setError(issue instanceof Error ? issue.message : 'Could not read the selected folder'); }
    }} /></label>
    {selection && <p role="status">{selection.sources.length} selected · {selection.omitted} excluded</p>}
    {error && <p role="alert" className="notice error">{error}</p>}
    <button className="primary" disabled={!selection || busy}><FolderInput size={16} />{busy ? 'Importing folder…' : 'Import source folder'}</button>
  </form>;
}
