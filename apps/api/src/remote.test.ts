import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { remoteSource, validateRemoteTree } from './remote.ts';
import { git } from './git.ts';
import { Workspace } from './workspace.ts';

it('accepts canonical GitHub URLs and rejects unsupported transport and repository paths', () => {
  expect(remoteSource('https://github.com/Foo/Bar', 'feature/v2')).toEqual({
    url: 'https://github.com/Foo/Bar.git', branch: 'feature/v2',
  });
  for (const url of ['http://github.com/a/b', 'https://github.com:443/a/b', 'https://github.com@other.test/a/b',
    'https://github.com/a/%2e%2e', 'https://github.com/a/b?token=value', 'https://github.com/a/...git']) {
    expect(() => remoteSource(url, 'main')).toThrow();
  }
  expect(() => remoteSource('https://github.com/a/b', '--program')).toThrow();
});

it('allows bounded GitLab subgroups while rejecting alternate origins and traversal', () => {
  expect(remoteSource('https://gitlab.com/group/subgroup/tool.git', 'main')).toEqual({
    url: 'https://gitlab.com/group/subgroup/tool.git', branch: 'main',
  });
  for (const url of ['https://gitlab.com/group/../tool', 'https://gitlab.com/group//tool', 'https://gitlab.com/group/-/tool',
    'https://gitlab.com.example/group/tool', 'https://gitlab.com/group/tool#readme', 'https://gitlab.com:443/group/tool']) {
    expect(() => remoteSource(url, 'main')).toThrow();
  }
});

it('checks tree size, modes, and portable path collisions', () => {
  expect(() => validateRemoteTree([{ path: 'example.ts', mode: '100644', size: 12 }])).not.toThrow();
  expect(() => validateRemoteTree([{ path: 'link', mode: '120000', size: 12 }])).toThrow('regular files');
  expect(() => validateRemoteTree([{ path: 'huge', mode: '100755', size: 33 * 1024 * 1024 }])).toThrow('32 MiB');
  expect(() => validateRemoteTree([
    { path: 'src/one', mode: '100644', size: 2 },
    { path: 'Src/two', mode: '100644', size: 2 },
  ])).toThrow('case-colliding');
});

it('preserves imported commit provenance and rejects unsafe trees before creating a project', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'dualstate-remote-'));
  const upstream = join(parent, 'upstream');
  const data = join(parent, 'data');
  await Promise.all([mkdir(upstream), mkdir(data)]);
  const workspace = new Workspace(data, undefined, (cwd, _url, branch) =>
    git(cwd, '-c', 'protocol.file.allow=always', 'fetch', '--depth=1', upstream, 'refs/heads/' + branch + ':refs/heads/main').then(() => undefined));
  try {
    await git(upstream, 'init', '--initial-branch=foundation');
    await writeFile(join(upstream, 'foo.ts'), 'export const count = 1;\n');
    const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC', 'base64');
    await writeFile(join(upstream, 'logo.png'), image);
    await writeFile(join(upstream, 'index.html'), '<img src="logo.png" alt="Revision preview">');

    await git(upstream, 'add', '.');
    await git(upstream, 'commit', '-m', 'Initial source');
    const sha = (await git(upstream, 'rev-parse', 'HEAD')).trim();
    const project = await workspace.importGit('Imported', 'https://github.com/example/repo', 'foundation');
    expect(project.stable).toBe(sha);
    const rendered = await workspace.applicationPreview(project.id, { state: 'stable' }, 'index.html');
    expect(rendered.revision).toBe(sha);
    expect(rendered.document).toContain('data:image/png;base64,' + image.toString('base64'));

    expect(project.origin).toEqual({ url: 'https://github.com/example/repo.git', branch: 'foundation', revision: sha });
    const state = await workspace.createState(project.id, 'Editing', 'Tester');
    expect(await workspace.file(project.id, state.id, 'foo.ts')).toMatchObject({ revision: sha, content: 'export const count = 1;\n' });
    await symlink('foo.ts', join(upstream, 'link'));
    await git(upstream, 'add', '.');
    await git(upstream, 'commit', '-m', 'Add symlink');
    await expect(workspace.importGit('Unsafe', 'https://github.com/example/repo', 'foundation')).rejects.toThrow('regular files');
    expect(await workspace.list()).toHaveLength(1);
  } finally {
    workspace.close();
    await rm(parent, { force: true, recursive: true });
  }
});
