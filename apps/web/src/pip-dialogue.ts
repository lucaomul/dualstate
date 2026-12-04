import type { PipExpression, PipFinding, PipRule } from '../../../packages/shared/src/pip.ts';

export const catalogVersion = 1;
const catalog: Record<PipRule, { expression: PipExpression; cooldown: number; templates: string[] }> = {
  overlap: { expression: 'concerned', cooldown: 60_000, templates: ['You two are touching the same file. Want to compare notes?', 'Twinsies. Time to compare those changes.'] },
  symbol: { expression: 'concerned', cooldown: 60_000, templates: ['Guys… we talked about this.', 'You two are editing the same contract. I’d compare notes.'] },
  dependency: { expression: 'concerned', cooldown: 60_000, templates: ['The changes in {{state}} deserve a look downstream.'] },
  conflict: { expression: 'warning', cooldown: 60_000, templates: ['Git found unresolved conflicts. Open the integration report for details.'] },
  check: { expression: 'concerned', cooldown: 60_000, templates: ['The isolated check failed. The report shows the stage.'] },
  approval: { expression: 'focused', cooldown: 60_000, templates: ['Time for a human review.'] },
  peer_review: { expression: 'concerned', cooldown: 60_000, templates: ['The candidate is waiting on the peer-review policy.'] },
  stale: { expression: 'focused', cooldown: 60_000, templates: ['Those revisions moved. Time for a fresh candidate.'] },
  integrated: { expression: 'proud', cooldown: 60_000, templates: ['Integration complete. Teamwork looks good on you.', 'Stable advanced with approval. Nice work.'] },
  static: { expression: 'warning', cooldown: 60_000, templates: ['The candidate has new static diagnostics.'] },
  intent: { expression: 'concerned', cooldown: 60_000, templates: ['A file on the preserve list changed. Let’s check the candidate.'] },
  checks_required: { expression: 'focused', cooldown: 60_000, templates: ['Required checks need a passing result.'] },
  scope: { expression: 'curious', cooldown: 60_000, templates: ['Did these work items miss the milestone memo?'] },
  task: { expression: 'curious', cooldown: 60_000, templates: ['The work items point to the same place. Want to split the work?'] },
};
export function pipDialogue(finding: PipFinding, personality: boolean) {
  const entry = catalog[finding.rule];
  const hash = [...finding.id + ':' + catalogVersion].reduce((value, char) =>
    Math.imul(value ^ char.charCodeAt(0), 16_777_619), 2_166_136_261) >>> 0;
  const template = entry.templates[hash % entry.templates.length];
  const text = template.replaceAll('{{state}}', () => finding.evidence[0]?.label ?? 'this state');
  return { expression: finding.severity === 'blocker' && finding.rule !== 'approval' ? 'warning' as const : entry.expression,
    cooldown: entry.cooldown, text: !personality || finding.severity === 'blocker' ? finding.conclusion : text };
}

const safetyPriority: Partial<Record<PipRule, number>> = { conflict: 0, intent: 1, static: 1, check: 2, checks_required: 3, peer_review: 4, approval: 4 };
export function selectPipIssue(findings: PipFinding[]) {
  const visible = findings.filter(finding => finding.disposition !== 'dismissed');
  return visible.filter(finding => finding.severity === 'blocker')
    .sort((a, b) => (safetyPriority[a.rule] ?? 9) - (safetyPriority[b.rule] ?? 9) || Number(Boolean(a.disposition)) - Number(Boolean(b.disposition)))[0]
    ?? visible.find(finding => finding.severity === 'warning' && !finding.disposition);
}
export function pipMood(issue: PipFinding | undefined, options: { loading: boolean; examining: boolean; integrated: boolean }): PipExpression {
  if (issue) return pipDialogue(issue, false).expression;
  if (options.loading) return 'thinking';
  if (options.examining) return 'focused';
  if (options.integrated) return 'proud';
  return 'idle';
}

export const pipCommands = [
  { id: 'problems', label: 'What’s wrong?', phrases: ['whats wrong', 'what should i fix first', 'show problems'] },
  { id: 'blockers', label: 'What’s blocking integration?', phrases: ['whats blocking integration', 'why is this blocked', 'why cant i merge', 'show blockers'] },
  { id: 'conflicts', label: 'Show conflicts', phrases: ['show conflicts', 'conflicts'] },
  { id: 'checks', label: 'Show failing tests', phrases: ['show failing tests', 'show check failures', 'failing tests'] },
  { id: 'reviews', label: 'What needs review?', phrases: ['what needs review', 'show reviews'] },
  { id: 'overlap', label: 'Show overlapping work', phrases: ['show overlapping work', 'show overlap', 'duplicate work'] },
  { id: 'working', label: 'What is everyone working on?', phrases: ['what is everyone working on', 'show work items', 'whos working'] },
  { id: 'changes', label: 'What happened while I was away?', phrases: ['what happened while i was away', 'what changed', 'show activity'] },
] as const;
export type PipCommand = typeof pipCommands[number]['id'];
export function parsePipCommand(text: string): PipCommand | undefined {
  const normalized = text.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9 ]/g, ' ').trim().replace(/\s+/g, ' ');
  return pipCommands.find(command => command.phrases.some(phrase => phrase === normalized))?.id;
}

export function commandFindings(command: PipCommand, findings: PipFinding[], report?: string) {
  const relevant = findings.filter(finding => finding.disposition !== 'dismissed');
  const integration = relevant.filter(finding => finding.action.kind === 'report' && (!report || finding.action.report === report));
  switch (command) {
    case 'blockers': return integration.filter(finding => finding.severity === 'blocker');
    case 'conflicts': return integration.filter(finding => finding.rule === 'conflict');
    case 'checks': return integration.filter(finding => ['check', 'static', 'checks_required'].includes(finding.rule));
    case 'reviews': return integration.filter(finding => finding.rule === 'approval' || finding.rule === 'peer_review' || finding.rule === 'stale');
    case 'overlap': return relevant.filter(finding => ['symbol', 'overlap', 'dependency', 'task'].includes(finding.rule));
    case 'problems': return relevant;
    default: return [];
  }
}
