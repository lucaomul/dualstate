import { inspectCandidateRefs } from './candidate-maintenance.ts';

const [action, root, project, after, ...extra] = process.argv.slice(2);
try {
  if (!['inspect','prune'].includes(action) || !root || !project || extra.length)
    throw new Error('Usage: candidate-cli inspect|prune <offline-data> <project-id> [after-id]');
  console.log(JSON.stringify(await inspectCandidateRefs(root,project,action === 'prune',after)));
} catch (issue) {
  console.error(issue instanceof Error ? issue.message : 'Candidate maintenance failed');
  process.exitCode = 1;
}
