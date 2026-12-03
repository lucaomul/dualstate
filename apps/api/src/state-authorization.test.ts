import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, expect, it } from 'vitest';
import { Workspace } from './workspace.ts';
import { WorkspaceMembers } from './access.ts';
import { git, InputError } from './git.ts';

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const work of cleanup.splice(0)) await work();
});
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'dualstate-state-grants-')),
    workspace = new Workspace(root);
  const members = new WorkspaceMembers(join(root, 'access.sqlite'));
  cleanup.push(async () => {
    workspace.close();
    members.close();
    await rm(root, { recursive: true, force: true });
  });
  const project = await workspace.create('Guarded project', [
    { path: 'src/main.ts', content: 'export const original=true;' },
  ]);
  const { member } = members.create(project.id, 'Contributor', 'contributor');
  function revokeAt(boundary: number) {
    let count = 0;
    return () => {
      if (++count === boundary) members.setRole(project.id, member.id, null);
      if (members.session(member).roles[project.id] !== 'contributor')
        throw new InputError('Authorization changed', 403);
    };
  }
  return { workspace, project, revokeAt, root, repo: join(root, project.id, 'git') };
}
it('discards a provisional worktree and Git branch when project access ends before registration', async () => {
  const { workspace, project, revokeAt, repo } = await fixture();
  const before = await git(repo, 'worktree', 'list', '--porcelain');
  await expect(workspace.createState(project.id, 'Incoming', 'Contributor', revokeAt(2))).rejects.toMatchObject({
    statusCode: 403,
  });
  expect((await workspace.project(project.id)).states).toEqual([]);
  expect(await git(repo, 'worktree', 'list', '--porcelain')).toBe(before);
  expect((await git(repo, 'for-each-ref', '--format=%(refname)', 'refs/heads')).trim()).toBe('refs/heads/main');
});
it.each(['rename', 'delete'] as const)(
  'restores the tracked file and index when a %s loses its grant before commit',
  async (operation) => {
    const { workspace, project, revokeAt, root } = await fixture();
    const state = await workspace.createState(project.id, 'Editing', 'Contributor'),
      path = 'src/main.ts';
    const fields =
      operation === 'rename'
        ? { operation, path, to: 'src/changed.ts', revision: state.head }
        : { operation, path, revision: state.head };
    await expect(workspace.transform(project.id, state.id, fields, false, revokeAt(2))).rejects.toMatchObject({
      statusCode: 403,
    });
    expect(await workspace.file(project.id, state.id, path)).toMatchObject({
      revision: state.head,
      content: 'export const original=true;',
    });
    expect((await git(join(root, project.id, 'work', state.id), 'status', '--porcelain')).trim()).toBe('');
    expect((await workspace.project(project.id)).stable).toBe(project.stable);
  },
);
it('rechecks access before returning an analysis preview or an unchanged save', async () => {
  const { workspace, project, revokeAt } = await fixture();
  const state = await workspace.createState(project.id, 'Current', 'Contributor');
  const file = await workspace.file(project.id, state.id, 'src/main.ts');
  const gate = revokeAt(1);
  await expect(
    workspace.transform(
      project.id,
      state.id,
      { operation: 'delete', path: file.path, revision: file.revision },
      true,
      gate,
    ),
  ).rejects.toMatchObject({ statusCode: 403 });
  await expect(
    workspace.save(project.id, state.id, file.path, file.content, file.revision, gate),
  ).rejects.toMatchObject({ statusCode: 403 });
});
