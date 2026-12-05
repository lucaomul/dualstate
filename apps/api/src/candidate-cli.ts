import { expireCandidate, inspectCandidateRefs } from './candidate-maintenance.ts';

const [action, root, project, after, ...extra] = process.argv.slice(2);
try {
  if (action === 'expire' && root && project && after && extra.length === 2) {
    console.log(JSON.stringify(await expireCandidate(root, project, after, extra[0], extra[1])));
  } else if (['inspect','prune'].includes(action) && root && project && !extra.length) {
    console.log(JSON.stringify(await inspectCandidateRefs(root,project,action === 'prune',after)));
  } else throw new Error('Usage: candidate-cli inspect|prune <offline-data> <project-id> [after-id] or expire <offline-data> <project-id> <report-id> <revision> <created-before-UTC>');
} catch (issue) {
  console.error(issue instanceof Error ? issue.message : 'Candidate maintenance failed');
  process.exitCode = 1;
}
