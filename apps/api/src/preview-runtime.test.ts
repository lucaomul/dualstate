import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { git, tree } from './git.ts';
import { previewRuntime } from './preview-runtime.ts';

it('reports bounded root manifest diagnostics using only blobs at the requested revision', async () => {
  const repo = await mkdtemp(join(tmpdir(), 'ds-runtime-profile-'));
  try {
    await git(repo, 'init');
    const capture = async () => {
      await git(repo, 'add', '.');
      await git(repo, 'commit', '--allow-empty', '-m', 'fixture');
      return (await git(repo, 'rev-parse', 'HEAD')).trim();
    };
    const inspect = async (revision: string) => previewRuntime(repo, revision, await tree(repo, revision));
    expect(await inspect(await capture())).toMatchObject({ manifestDiagnostic: 'missing' });
    const path = join(repo, 'package.json');
    await symlink('some-other-file', path);
    expect(await inspect(await capture())).toMatchObject({ manifestDiagnostic: 'not_regular' });
    await rm(path);
    for (const [content, diagnostic] of [
      [' '.repeat(65537), 'too_large'], ['{', 'invalid'], ['{"dependencies":[]}', 'invalid'],
      ['{"scripts":{"start":"vite"}}', 'vite_not_declared'],
    ]) {
      await writeFile(path, content);
      expect(await inspect(await capture())).toMatchObject({ status: 'unsupported', manifestDiagnostic: diagnostic });
    }
    await writeFile(path, '{"devDependencies":{"vite":"1","vue":"3"}}');
    await writeFile(join(repo, 'package-lock.json'), '{}');
    const revision = await capture();
    await writeFile(path, 'uncommitted edit');
    expect(await inspect(revision)).toEqual({ revision, runtime: 'vite', framework: 'Vue + Vite',
      lockfile: true, status: 'worker_unavailable' });
  } finally { await rm(repo, { recursive: true, force: true }); }
});
