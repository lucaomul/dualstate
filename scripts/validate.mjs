// Explicit operator profiles. This command never changes merge or production approval policies.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync, statfsSync, openSync, closeSync } from 'node:fs';
import { resolve, join } from 'node:path';
const profile = process.argv[2];
if (!['light', 'full'].includes(profile)) throw new Error('Choose light or full explicitly');
const dir = resolve(process.env.DUALSTATE_VALIDATION_OUTPUT ?? join('test-results', 'validation-' + Date.now()));
mkdirSync(dir, {recursive:true});
const git = (...args) => spawnSync('git', args, {encoding:'utf8'}).stdout?.trim();
const summary = {profile, revision:git('rev-parse','HEAD'), tree:git('rev-parse','HEAD^{tree}'),
  dirty:!!git('status','--porcelain'), started:new Date().toISOString(), status:'PENDING', checks:[]};
const heavy = ['build-approved-images','team-live','interactive-react','interactive-vue','interactive-svelte'];
const pending = (name, reason) => summary.checks.push({name,status:'PENDING',reason});
for (const name of heavy) pending(name,profile === 'light' ? 'ENVIRONMENT BLOCKED — REQUIRES LARGER RUNNER' : 'Not executed yet');
const save = () => writeFileSync(join(dir,'summary.json'),JSON.stringify(summary,null,2)+'\n');
function run(name, cmd, args, timeout = 300_000, extra = {}) {
  console.log(name);
  const fd=openSync(join(dir,name+'.log'),'w');
  const result=spawnSync(cmd,args,{stdio:['ignore',fd,fd],env:{...process.env,...extra},timeout});
  closeSync(fd);
  summary.checks=summary.checks.filter(row=>row.name!==name);
  summary.checks.push({name,status:result.status===0?'PASSED':'FAILED',exitCode:result.status,error:result.error?.message});
  save();
  if(result.status!==0) throw new Error(name+' failed; see '+dir);
}
const image = value => {
  if(!value) return;
  const r=spawnSync('docker',['image','inspect',value,'--format','{{.Id}}'],{encoding:'utf8',timeout:10_000});
  return r.status===0 && /^sha256:[a-f0-9]{64}$/.test(r.stdout.trim()) ? r.stdout.trim() : undefined;
};
try {
  for(const name of ['test','lint','typecheck','build']) run(name,'npm',['run',name]);
  const chromium=process.env.PLAYWRIGHT_CHROMIUM ?? (existsSync('/usr/bin/chromium')?'/usr/bin/chromium':undefined);
  const browser=!!chromium && existsSync(chromium);
  if(browser) run('chromium','npm',['run','test:e2e','--','--workers=1','--trace=retain-on-failure','--output',join(dir,'chromium-results'),'--reporter=list,json'],600_000,
    {CI:'1',PLAYWRIGHT_CHROMIUM:chromium,PLAYWRIGHT_JSON_OUTPUT_FILE:join(dir,'chromium.json')});
  else pending('chromium','Chromium unavailable; browser evidence still required');
  let check=image(process.env.DUALSTATE_VALIDATION_CHECK_IMAGE ?? 'dualstate-check-runner:batch03-review');
  let structured=image(process.env.DUALSTATE_VALIDATION_STRUCTURED_IMAGE ?? 'dualstate-check-runner:batch03-structured');
  let ssr=image(process.env.DUALSTATE_VALIDATION_SSR_IMAGE ?? 'dualstate-react:local');
  let live;
  if(profile==='full') {
    // VFS copies whole roots for each layer and for concurrently running containers.
    const fs=statfsSync('.');
    if(fs.bavail*fs.bsize < 16*1024**3) throw new Error('Full profile requires at least 16 GiB free working storage; provision 20 GiB usable total, preferably 25 GiB');
    run('build-check','docker',['build','-t','dualstate-check-runner:validation','runner']);
    run('build-structured','docker',['build','--build-arg','STRUCTURED_TESTS=1','-t','dualstate-check-runner:validation-structured','runner']);
    run('build-ssr','node',['runner/react/build-image.mjs','dualstate-check-runner:validation']);
    run('build-live','node',['runner/live/build.mjs','dualstate-react:local']);
    run('build-vue','docker',['build','--build-arg','BASE=dualstate-live:local','-t','dualstate-live:validation-vue','-f','runner/live/vue/Dockerfile','runner/live']);
    run('build-svelte','docker',['build','--build-arg','BASE=dualstate-live:validation-vue','-t','dualstate-live:validation','-f','runner/live/svelte/Dockerfile','runner/live']);
    check=image('dualstate-check-runner:validation'); structured=image('dualstate-check-runner:validation-structured');
    ssr=image('dualstate-react:local'); live=image('dualstate-live:validation');
    if(!check||!structured||!ssr||!live) throw new Error('Missing built image');
    summary.checks=summary.checks.filter(row=>row.name!=='build-approved-images');
    summary.checks.push({name:'build-approved-images',status:'PASSED'});
  }
  summary.images={check,structured,ssr,live}; save();
  if(check) {
    run('team-static','node',['scripts/smoke-team-passport.mjs',check]);
    run('runner-plain','node',['scripts/smoke-runner.mjs',check,'--retry-result','--recover-orphan','--check-plain-output']);
  } else pending('existing-check-runner','No approved existing check image; no pull or rebuild in light mode');
  if(structured) run('runner-structured','node',['scripts/smoke-runner.mjs',structured,'--structured','--retry-result','--recover-orphan','--cancel',...(profile==='full'?['--timeout']:[])]);
  else pending('existing-structured-runner','No approved existing structured image');
  if(ssr && browser) run('react-ssr','node',['scripts/smoke-react-preview.mjs',ssr],300_000,{PLAYWRIGHT_CHROMIUM:chromium});
  else pending('react-ssr','Requires existing SSR image and Chromium');
  if(profile==='full' && live) {
    if(!browser) throw new Error('Full browser verification requires Chromium');
    const env={PLAYWRIGHT_CHROMIUM:chromium};
    run('team-live','node',['scripts/smoke-team-passport.mjs',check,live],300_000,env);
    run('interactive-react','node',['scripts/smoke-live-browser.mjs',live],300_000,env);
    run('interactive-vue','node',['scripts/smoke-vue-preview.mjs',live],300_000,env);
    run('interactive-svelte','node',['scripts/smoke-vue-preview.mjs',live,'--svelte'],300_000,env);
  }
  summary.status=summary.checks.some(c=>c.status==='PENDING')?'PENDING':'PASSED';
} catch(error) {
  summary.status='FAILED'; summary.error=error.message; process.exitCode=1;
} finally {
  summary.finished=new Date().toISOString(); save();
  console.log(summary.status+' — '+join(dir,'summary.json'));
}
