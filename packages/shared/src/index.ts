export interface Change { path: string; status: string }
export interface State {
  id: string;
  name: string;
  owner: string;
  branch: string;
  base: string;
  head: string;
  changes: Change[];
}
export interface Project { id: string; name: string; stable: string; states: State[] }
export interface SourceFile { path: string; content: string; revision: string }
export interface Impact {
  changed: string[];
  symbols: { path: string; name: string; kind: 'added' | 'removed' | 'modified' }[];
  removedExports: { path: string; name: string }[];
  modules: { path: string; imports: string[]; exports: string[] }[];
  edges: { from: string; to: string }[];
  affected: { path: string; distance: number }[];
  tests: string[];
  diagnostics: { path: string; line: number; code: number; message: string }[];
  unsupported: string[];
}
export interface Integration {
  id: string;
  stable: string;
  states: { id: string; head: string }[];
  candidate: string | null;
  conflicts: string[];
  impact: Impact | null;
  tests: 'unavailable';
  approved: boolean;
  notes: { text: string; at: string }[];
}
export type FileOperation =
  | { operation: 'delete'; path: string; revision: string }
  | { operation: 'rename'; path: string; to: string; revision: string };
