import Editor, { DiffEditor, loader } from '@monaco-editor/react';
import * as monaco from 'monaco-editor/esm/vs/editor/editor.api.js';
import 'monaco-editor/esm/vs/basic-languages/typescript/typescript.contribution.js';
import 'monaco-editor/esm/vs/basic-languages/javascript/javascript.contribution.js';
import 'monaco-editor/esm/vs/basic-languages/css/css.contribution.js';
import 'monaco-editor/esm/vs/language/json/monaco.contribution.js';
import EditorWorker from 'monaco-editor/esm/vs/editor/editor.worker.js?worker';
import JsonWorker from 'monaco-editor/esm/vs/language/json/json.worker.js?worker';

self.MonacoEnvironment = { getWorker: (_id, label) => label === 'json' ? new JsonWorker() : new EditorWorker() };
loader.config({ monaco });

export function languageFor(path: string) {
  const extension = path.split('.').at(-1)?.toLowerCase();
  return ['ts', 'tsx', 'mts', 'cts'].includes(extension ?? '') ? 'typescript'
    : ['js', 'jsx', 'mjs', 'cjs'].includes(extension ?? '') ? 'javascript'
    : extension === 'json' || extension === 'css' ? extension : 'plaintext';
}

export default function CodeEditor({ path, value, original, compare, readOnly, theme, onChange }: {
  path: string; value: string; original: string; compare: boolean; readOnly: boolean; theme: string; onChange: (value: string) => void;
}) {
  const language = languageFor(path);
  const options = { automaticLayout: true, minimap: { enabled: false }, fontSize: 14, scrollBeyondLastLine: false };
  return compare
    ? <DiffEditor height="460px" original={original} modified={value} language={language} theme={theme === 'light' ? 'vs' : 'vs-dark'} options={{ ...options, readOnly: true, renderSideBySide: false }} />
    : <Editor height="460px" path={path} value={value} language={language} theme={theme === 'light' ? 'vs' : 'vs-dark'} options={{ ...options, readOnly, ariaLabel: 'Source editor' }} onChange={value => onChange(value ?? '')} />;
}
