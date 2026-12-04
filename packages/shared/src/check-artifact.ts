export interface TestCaseEvidence {
  caseId?: string;
  suites?: string[];
  file: string;
  name: string;
  line: number;
  status: 'passed' | 'failed' | 'skipped';
  durationMs: number;
  error?: string;
}

export interface CheckArtifactReference {
  id: string;
  sha256: string;
  expiresAt: string;
  complete: boolean;
  counts: Record<TestCaseEvidence['status'], number>;
}

export interface CheckArtifact {
  version: 1;
  check: string;
  attempt: number;
  revision: string;
  profile: string;
  archiveSha256: string;
  framework?: 'node' | 'vitest';
  diagnostics?: string;
  complete: boolean;
  tests: TestCaseEvidence[];
  output: string;
}
