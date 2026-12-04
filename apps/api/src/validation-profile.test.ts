import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it.each([false,true])('keeps light verification pending and propagates selected failures (%s)', async fail => {
  const root=await mkdtemp(join(tmpdir(),'ds-validation-profile-'));
  try {
    const bin=join(root,'bin'); await mkdir(bin);
    await writeFile(join(bin,'npm'),'#!/bin/sh\necho "$*" >> "$CALLS"\nif [ "$FAIL" = yes ] && [ "$2" = lint ]; then exit 7; fi\n',{mode:0o755});
    await writeFile(join(bin,'docker'),'#!/bin/sh\necho "docker $*" >> "$CALLS"\nexit 1\n',{mode:0o755});
    const output=join(root,'evidence');
    const result=spawnSync(process.execPath,[resolve('scripts/validate.mjs'),'light'],{cwd:root,env:{...process.env,
      PATH:bin+':'+process.env.PATH,CALLS:join(root,'calls'),FAIL:fail?'yes':'no',PLAYWRIGHT_CHROMIUM:'/unavailable',DUALSTATE_VALIDATION_OUTPUT:output},timeout:10_000});
    expect(result.status).toBe(fail?1:0);
    const summary=JSON.parse(await readFile(join(output,'summary.json'),'utf8'));
    expect(summary.status).toBe(fail?'FAILED':'PENDING');
    expect(summary.checks.find((row:{name:string})=>row.name==='interactive-svelte').status).toBe('PENDING');
    const calls=await readFile(join(root,'calls'),'utf8');
    expect(calls).not.toContain('docker build');
    expect(calls).toContain('run test');
    if(fail) { expect(calls).not.toContain('run build'); expect(summary.checks.some((c:{status:string})=>c.status==='FAILED')).toBe(true); }
    else expect(calls).toContain('run build');
  } finally { await rm(root,{recursive:true,force:true}); }
});
