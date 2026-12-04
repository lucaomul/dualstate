import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, ArrowDown, ArrowRight, ArrowUp, Box, Braces, CheckCircle2, CodeXml, Database, FileCode2, GitBranch, GitCompare, GitMerge, House, Layers3, ListTodo, Menu, PanelLeft, Play, Plus, Search, Settings, Users, X } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { CSSProperties, FormEvent, ReactNode } from 'react';
import type { AnalysisJob, ImpactNotice, CandidateCheck, CandidateCheckStatus, Change, FileOperation, Impact, Integration, IntegrationPassport, Project, SourceFile, State, StateComparison, StateHistory, WorkspaceAccess, IntegrationApproval } from '../../../packages/shared/src/index';
import type { PipAction, PipFinding } from '../../../packages/shared/src/pip';
import type {HostedAuthConfig} from './HostedAccount';
import {Forecast} from './Forecast';
import {Checkpoint} from './Checkpoint';
import { TeamGallery } from './TeamGallery';
import { TeamSpace } from './TeamSpace';
import { Brand, Startup } from './Brand';
import { ActivityTimeline } from './ActivityTimeline';
import {ProjectIntentPolicy} from './ProjectIntentPolicy';
import { CandidateChecks } from './CandidateChecks';
import { CommandMenu } from './CommandMenu';
import type { Command } from './CommandMenu';
import { FileVersions } from './FileVersions';
import { GitHubImport, GitHubProject, GitHubPublish } from './GitHub';
import { VercelDeploymentStatus } from './VercelDeploymentStatus';
import { FolderImport } from './FolderImport';
import { ConflictReview } from './ConflictReview';
import { ReviewQueue } from './ReviewQueue';
import { OperationsPanel } from './OperationsPanel';
import { JoinProject, ProjectInvitations, roleNames } from './ProjectInvitations';
import { CatalogWelcome, ProjectLibrary } from './ProjectCatalog';
import { SourceChoices } from './SourceChoices';
import { ProjectMembers } from './ProjectMembers';
import { PresenceList, useProjectPresence } from './Presence';
import { RebasePanel } from './RebasePanel';
import { StateChecks } from './StateChecks';
import { ConfirmDialog } from './ConfirmDialog';
import { href, readLocation } from './navigation';
import type { Location, Page } from './navigation';
import { api, subscribeToWorkspace } from './api';
import { readDrafts, writeDraft } from './drafts';
import type { EditorDraft } from './drafts';

const Builder = lazy(() => import('./Builder').then(module=>({default:module.Builder})));
const Pip = lazy(() => import('./Pip'));
const Editor = lazy(() => import('./Editor'));
const SharedEditor = lazy(() => import('./SharedEditor'));
const FeatureMap=lazy(()=>import('./FeatureMap'));
const PersonalAccount=lazy(()=>import('./PersonalAccount'));
const HostedAccount=lazy(()=>import('./HostedAccount'));
const ApplicationPreview = lazy(() => import('./ApplicationPreview'));
const Graph = lazy(() => import('./Graph'));
const nav = [
  ['Home', 'Home', House], ['Project Overview', 'Projects', Database], ['Live Workspace', 'Workspace', GitBranch],
  ['Builder','Builder',Braces], ['Code Studio', 'Code Studio', CodeXml], ['Impact Intelligence', 'Impact Analysis', Layers3],
  ['Integration Sandbox', 'Integration', Box], ['Team', 'Team', Users], ['Activity', 'Activity', Activity], ['Settings', 'Settings', Settings],
] as const;
const tools = [
  ['Sources & Imports', 'Sources & Imports', Database], ['Independent States', 'Independent States', GitBranch],
  ['Alignment Room', 'Alignment Room', Users], ['Coordinator', 'Coordinator', ListTodo],
] as const;
const pageLabels: Partial<Record<Page, string>> = { 'Project Overview': 'Projects', 'Impact Intelligence': 'Impact Analysis', 'Integration Sandbox': 'Integration' };
const short = (sha?: string) => sha?.slice(0, 8) ?? '—';
const stateUrl = (p: string, s: string) => '/projects/' + p + '/states/' + s;

function Panel({ title, children, extra, className = '' }: { title: string; children: ReactNode; extra?: ReactNode; className?: string }) {
  return <section className={'panel ' + className} data-panel={title}><header><h2>{title}</h2>{extra}</header>{children}</section>;
}
function Notice({ children, error = false }: { children: ReactNode; error?: boolean }) {
  return <p className={error ? 'notice error' : 'notice'} role={error ? 'alert' : 'status'}>{children}</p>;
}
function Changes({ changes, open }: { changes: Change[]; open?: (path: string) => void }) {
  return changes.length ? <ul className="file-list">{changes.map(change => <li key={change.path}>
    <span className="change-kind">{change.status}</span>{open && change.status !== 'D'
      ? <button className="link" onClick={() => open(change.path)}>{change.path}</button>
      : <code>{change.path}</code>}</li>)}</ul> : <p className="muted">No changes.</p>;
}

export function App() {
  const client = useQueryClient();
  const [location, setLocation] = useState(readLocation);
  const [builderContext,setBuilderContext]=useState<{room:string;project:string;request:string;path:string;revision:string;draft?:boolean}>();
  const [pipTarget,setPipTarget]=useState<PipAction['kind']>();
  useEffect(()=>{
    if(!pipTarget)return;
    const timer=window.setTimeout(()=>setPipTarget(undefined),6000);
    return ()=>window.clearTimeout(timer);
  },[pipTarget,location]);
  const [hosted,setHosted]=useState<HostedAuthConfig|null>(null);
  useEffect(()=>{let mounted=true;void api<{hosted:HostedAuthConfig|null}>('/auth/config').then(r=>{if(mounted)setHosted(r.hosted);}).catch(()=>undefined);return()=>{mounted=false;};},[]);
  const booted = useRef(false);
  const pageFocus = useRef(false);
  const mobileToggle = useRef<HTMLButtonElement>(null);
  const { page, project: projectId, state: stateId = '', file: selectedFile = '', source: sourceMode = 'create', report: integrationId } = location;
  useEffect(() => {
    if (!pageFocus.current) return;
    pageFocus.current = false;
    window.scrollTo(0, 0);
    document.getElementById('main-content')?.focus({ preventScroll: true });
  }, [page]);
  const [quickOpen, setQuickOpen] = useState(false);
  const [mobileNav, setMobileNav] = useState(false);
  const [approvalId, setApprovalId] = useState('');
  const [previewCandidate, setPreviewCandidate] = useState('');
  const [connection, setConnection] = useState<'connecting' | 'live' | 'polling'>('connecting');
  const [tokenEpoch, setTokenEpoch] = useState(0);
  useEffect(() => {
    const sync = () => { setLocation(readLocation()); setMobileNav(false); };
    window.addEventListener('popstate', sync);
    window.addEventListener('hashchange', sync);
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault(); setQuickOpen(current => !current);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener('hashchange', sync);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  useEffect(() => {
    if (!mobileNav) return;
    const currentItem = document.querySelector<HTMLElement>('#workspace-menu button[aria-current="page"]')
      ?? document.querySelector<HTMLElement>('#workspace-menu button');
    currentItem?.focus({ preventScroll: true });
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('dialog[open]')) {
        setMobileNav(false);
        mobileToggle.current?.focus();
      }
    };
    window.addEventListener('keydown', dismiss);
    return () => window.removeEventListener('keydown', dismiss);
  }, [mobileNav]);

  function navigate(next: Location) {
    if (next.page !== page) pageFocus.current = true;
    else if (mobileNav) mobileToggle.current?.focus();
    const link = href(next);
    if (link !== window.location.hash) history.pushState(null, '', link);
    setLocation(next);
    setMobileNav(false);
    setError('');
  }
  const [notifyImpact, setNotifyImpact] = useState(localStorage.getItem('dualstate-impact-notices') !== 'off');
  const [theme, setTheme] = useState(localStorage.getItem('dualstate-theme') === 'light' ? 'light' : 'dark');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [selectedStates, setSelectedStates] = useState<string[]>([]);
  const [selectedPaths, setSelectedPaths] = useState<Record<string, string[]>>({});
  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem('dualstate-theme', theme); }, [theme]);
  const access = useQuery({ queryKey: ['workspace-access', tokenEpoch], queryFn: () => api<WorkspaceAccess>('/access/session'), refetchInterval: 15_000 });
  const projects = useQuery({ queryKey: ['projects', tokenEpoch], queryFn: () => api<Project[]>('/projects'),
    enabled: access.isSuccess, refetchInterval: 15_000 });
  const visibleProjects = access.isSuccess ? projects.data : undefined;
  const project = projectId ? visibleProjects?.find(row => row.id === projectId) : visibleProjects?.[0];
  const loadingWorkspace = access.isPending || (access.isSuccess && projects.isPending);
  const role = project ? access.data?.roles[project.id] : undefined;
  const canEdit = Boolean(access.data?.admin || role === 'contributor' || role === 'maintainer');
  const canIntegrate = Boolean(access.data?.admin || role === 'maintainer');
  const liveStates = project?.states.filter(row => !row.archived) ?? [];
  const integrationOrder = selectedStates.filter(id => liveStates.some(row => row.id === id));
  const requestedState = project?.states.find(row => row.id === stateId);
  const state = page === 'Code Studio' && stateId ? requestedState
    : requestedState && !requestedState.archived ? requestedState : liveStates[0];
  const base = project ? '/projects/' + project.id : '';
  const githubCapabilities = useQuery({ queryKey: ['github-capabilities', base, tokenEpoch], enabled: Boolean(project?.github),
    queryFn: () => api<{canManage:boolean;publish:boolean;accessBlocked?:boolean}>(base + '/github/capabilities') });
  const identity = access.data?.actor.id;
  const presence = useProjectPresence(project?.id, stateId === 'stable' ? undefined : state?.id,
    page === 'Code Studio' ? selectedFile || undefined : undefined, identity, Boolean(location.shared && selectedFile && page === 'Code Studio' && canEdit));
  const integrations = useQuery({
    queryKey: ['integrations', tokenEpoch, project?.id], queryFn: () => api<Integration[]>(base + '/integrations'),
    enabled: Boolean(project && page !== 'Home'), refetchInterval: 15_000,
  });
  const listedReport = integrationId ? integrations.data?.find(row => row.id === integrationId) : integrations.data?.[0];
  const linkedReport = useQuery({
    queryKey: ['integrations', tokenEpoch, project?.id, 'report', integrationId],
    queryFn: () => api<Integration>(base + '/integrations/' + encodeURIComponent(integrationId!)),
    enabled: Boolean(project && integrationId && integrations.isSuccess && !listedReport),
  });
  const integration = listedReport ?? linkedReport.data;
  const reportOptions = linkedReport.data && !listedReport ? [linkedReport.data, ...(integrations.data ?? [])] : integrations.data ?? [];
  const loadingReport = integrations.isPending || Boolean(integrationId && integrations.isSuccess && !listedReport && linkedReport.isPending);
  const missingReport = Boolean(integrationId && !integration && linkedReport.isError);
  const stale = Boolean(integration && !integration.approved && (project?.stable !== integration.stable ||
    integration.states.some(input => !liveStates.some(row => row.id === input.id && row.head === input.head))));
  const checkUrl = base + '/integrations/' + integration?.id + '/checks';
  const checkKey = ['candidate-checks', tokenEpoch, project?.id, integration?.id];
  const checkStatus = useQuery({ queryKey: checkKey, queryFn: () => api<CandidateCheckStatus>(checkUrl),
    enabled: page === 'Integration Sandbox' && Boolean(project && integration?.candidate),
    refetchInterval: query => ['queued', 'running'].includes(query.state.data?.check?.status ?? '') ? 1_500 : false,
  });
  const peerReview = checkStatus.data?.peerReview?.status;
  const organizationIntents = checkStatus.data?.organizationIntents;
  const testIntents = checkStatus.data?.testIntents;
  const checksPassed = checkStatus.data?.check?.status === 'passed';
  const canApprove = Boolean(canIntegrate && integration?.candidate && integration.impact && !integration.impact.diagnostics.length &&
    !integration.approved && !integration.pathIntents?.some(item => item.status === 'changed') &&
    !organizationIntents?.files.some(file => file.status === 'changed') &&
    !testIntents?.results.some(result => result.status !== 'passed') && !stale && (page !== 'Integration Sandbox' ||
      (checkStatus.isSuccess && (!checkStatus.data.required || checksPassed) && (!peerReview || peerReview === 'ready'))));
  const quickBranch = page === 'Code Studio' && stateId === 'stable' ? 'stable' : state?.id ?? 'stable';
  const quickFiles = useQuery({ queryKey: ['quick-files', tokenEpoch, project?.id, quickBranch, state?.head, project?.stable],
    enabled: quickOpen && Boolean(project), queryFn: () => api<string[]>(stateUrl(project!.id, quickBranch) + '/files'),
    staleTime: 30_000 });
  const jobKey = ['analysis', tokenEpoch, project?.id, state?.id, state?.head];
  const job = useQuery({ queryKey: jobKey,
    queryFn: () => api<AnalysisJob | null>(stateUrl(project!.id, state!.id) + '/analysis-jobs/latest'),
    enabled: Boolean(project && state),
    refetchInterval: query => ['queued', 'running'].includes(query.state.data?.status ?? '') ? 500 : 5_000,
  });
  const activeJob = job.data && ['queued', 'running'].includes(job.data.status) ? job.data : undefined;
  const impact = job.data?.report ?? undefined;
  const impactNotices = useQuery({ queryKey: ['impact-notices', project?.id, state?.id, selectedFile, state?.head],
    enabled: Boolean(notifyImpact && project && state && (page === 'Live Workspace' || page === 'Code Studio') && stateId !== 'stable'),
    queryFn: () => api<ImpactNotice[]>(stateUrl(project!.id, state!.id) + '/impact-notices' +
      (page === 'Code Studio' && selectedFile ? '?path=' + encodeURIComponent(selectedFile) : '')),
    refetchInterval: 8_000 });
  const refresh = () => Promise.all([client.invalidateQueries({ queryKey: ['projects'] }), client.invalidateQueries({ queryKey: ['integrations'] })]);
  useEffect(() => {
    if (!access.isSuccess) {
      setConnection(access.isError ? 'polling' : 'connecting');
      return;
    }
    let pipRefresh: ReturnType<typeof setTimeout>;
    const disconnect = subscribeToWorkspace(() => {
      void client.invalidateQueries({ queryKey: ['workspace-access'] });
      void client.invalidateQueries({ queryKey: ['projects'] });
      void client.invalidateQueries({ queryKey: ['integrations'] });
      void client.invalidateQueries({ queryKey: ['candidate-checks'] });
      void client.invalidateQueries({ queryKey: ['github-capabilities'] });
      void client.invalidateQueries({ queryKey: ['timeline'] });
      void client.invalidateQueries({ queryKey: ['impact-notices'] });
      clearTimeout(pipRefresh);
      pipRefresh = setTimeout(() => { void client.invalidateQueries({ queryKey: ['pip'] }); }, 300);
    }, setConnection);
    return () => { disconnect(); clearTimeout(pipRefresh); };
  }, [access.isError, access.isSuccess, client, tokenEpoch]);


  async function action(label: string, work: () => Promise<unknown>) {
    setError(''); setBusy(label);
    try { await work(); } catch (issue) { setError(issue instanceof Error ? issue.message : 'Operation failed'); }
    finally { setBusy(''); }
  }

  function go(next: Page) {
    const reviewPage = next === 'Integration Sandbox' || next === 'Alignment Room';
    navigate({ page: next, project: project?.id, state: stateId || state?.id,
      report: reviewPage && integrationId ? integrationId : undefined });
  }
  async function startBuilderSession(input: { kind: 'assistant' | 'discussion'; state: string; revision: string; path: string; title: string; request: string; draft?: boolean }) {
    if (!project) throw new Error('Choose a project first');
    const { kind, state, revision, path, title, request, draft } = input;
    const room = await api<{ id: string }>('/projects/' + project.id + '/spaces', 'POST', { kind, state, revision, title });
    setBuilderContext({ room: room.id, project: project.id, request, path, revision, draft });
    navigate({ page: 'Builder', project: project.id, state, room: room.id });
  }
  async function fixFinding(finding: PipFinding, discussion = false) {
    const evidence = finding.evidence.find(item => item.state && item.revision && item.paths?.length);
    if (!evidence?.state || !evidence.revision || !evidence.paths?.[0]) throw new Error('Current file evidence is required');
    await startBuilderSession({
      kind: discussion ? 'discussion' : 'assistant', state: evidence.state, revision: evidence.revision,
      title: 'Pip · ' + finding.ruleId, path: evidence.paths[0],
      request: (discussion ? 'Can we review this together? ' : '') + finding.conclusion + ' ' + finding.recommendation,
    });
  }
  function openPipAction(action: PipAction) {
    if (!project) return;
    setPipTarget(action.kind);
    if (action.kind === 'coordination') go('Coordinator');
    else if (action.kind === 'report') navigate({ page: 'Integration Sandbox', project: project.id, report: action.report });
    else if (action.kind === 'comparison') navigate({ page: 'Independent States', project: project.id,
      state: action.left, compare: action.right, file: action.path });
    else openFile(action.state, action.path ?? '');
  }
  const pipProject = identity && project && ['Live Workspace', 'Project Overview', 'Code Studio', 'Impact Intelligence',
    'Independent States', 'Alignment Room', 'Integration Sandbox', 'Activity', 'Coordinator'].includes(page) ? project : undefined;
  function openProject(id: string) { navigate({ page: 'Live Workspace', project: id }); }
  function showSource(source: Location['source']) { navigate({ page: 'Sources & Imports', project: project?.id, source }); }
  function selectReport(report: string) {
    const current = readLocation();
    if (current.page !== page || (current.project && current.project !== project?.id)) return;
    navigate({ ...current, project: project?.id, report });
  }
  function openFile(id: string, path: string, split = false) { navigate({ page: 'Code Studio', project: project?.id, state: id, file: path || undefined, split }); }
  function setStateId(id: string) { navigate({ page, project: project?.id, state: id,
    preview: location.preview, split: location.split, shared: location.shared, testing: id !== 'stable' && location.testing }); }
  function setSelectedFile(path: string) { navigate({ ...location, project: project?.id, state: stateId || state?.id || 'stable', file: path || undefined }); }
  function analyzeState() {
    if (!project || !state || !canEdit) return;
    void action('Queuing analysis…', async () => {
      const result = await api<AnalysisJob>(stateUrl(project.id, state.id) + '/analysis-jobs', 'POST');
      client.setQueryData(jobKey, result);
    });
  }

  function applyToken(token: string) {
    sessionStorage.removeItem('dualstate-closure-receipt');
    sessionStorage.setItem('dualstate-token', token);
    setTokenEpoch(value => value + 1);
    client.clear();
    setSelectedStates([]); setSelectedPaths({});
  }

  function selectProject(id: string) {
    navigate({ page, project: id });
    setSelectedStates([]); setSelectedPaths({}); setApprovalId('');
  }

  async function createProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const name = String(values.get('name'));
    const upload = values.get('upload');
    await action('Creating project…', async () => {
      const starter = values.get('starter');
      const files = starter === 'typescript' ? [
        { path: 'src/contract.ts', content: 'export interface Session { userId: string }\n' },
        { path: 'src/user.ts', content: "import type { Session } from './contract';\nexport const identity = (session: Session) => session.userId;\n" },
      ] : starter === 'website' ? [
        { path: 'index.html', content: '<!doctype html>\n<html lang="en">\n<head><meta charset="utf-8"><title>My website</title><link rel="stylesheet" href="site.css"></head>\n<body><main><h1>My first website</h1><p>Edit index.html and preview the result.</p></main></body>\n</html>\n' },
        { path: 'site.css', content: 'body { margin: 0; background: #f3f3f2; color: #141414; font: 16px system-ui; }\nmain { max-width: 660px; margin: auto; padding: 72px 24px; }\nh1 { font-size: clamp(32px, 5vw, 56px); letter-spacing: -.04em; }\n' },
      ] : [];
      const created = upload instanceof File && upload.size
        ? await api<Project>('/import/zip?name=' + encodeURIComponent(name), 'POST', upload)
        : await api<Project>('/projects', 'POST', { name, files });
      await refresh(); navigate({ page: 'Independent States', project: created.id }); form.reset();
    });
  }

  async function importProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    await action('Importing Git snapshot…', async () => {
      const created = await api<Project>('/import/git', 'POST', values);
      await refresh(); navigate({ page: 'Project Overview', project: created.id }); form.reset();
    });
  }

  async function createState(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    await action('Creating worktree…', async () => {
      const created = await api<State>(base + '/states', 'POST', values);
      await refresh(); setStateId(created.id); form.reset();
    });
  }

  function createIntegration() {
    void action('Building candidate…', async () => {
      const created = await api<Integration>(base + '/integrations', 'POST', {
        states: integrationOrder, selected: Object.fromEntries(Object.entries(selectedPaths).filter(([id]) => integrationOrder.includes(id))),
      });
      await refresh(); selectReport(created.id);
    });
  }

  function moveState(id: string, delta: number) {
    const order = [...integrationOrder];
    const index = order.indexOf(id);
    const target = index + delta;
    if (index < 0 || target < 0 || target >= order.length) return;
    [order[index], order[target]] = [order[target], order[index]];
    setSelectedStates(order);
  }

  const commands: Command[] = quickOpen ? [
    ...[...nav, ...tools].map(([title, label, Icon]) => ({ id: title, label, group: 'Navigate', icon: <Icon size={16} />, run: () => go(title) })),
    ...(state && canEdit && !busy && !activeJob ? [{ id: 'run-analysis', label: 'Run analysis for ' + state.name, group: 'Action',
      icon: <Play size={16} />, run: analyzeState }] : []),
    ...(quickFiles.data ?? []).map(path => ({ id: 'file:' + path, label: path, group: 'Source file', icon: <FileCode2 size={16} />,
      run: () => openFile(quickBranch, path) })),
  ] : [];

  if (!loadingWorkspace) booted.current = true;
  if (!booted.current) return <Startup />;

  return <div className="shell">
    <a className="skip-link" href="#main-content" onClick={event => {
      event.preventDefault(); document.getElementById('main-content')?.focus();
    }}>Skip to workspace</a>
    <header className="top">
      <a className="brand" href={href({ page: 'Home', project: project?.id })} onClick={event => { event.preventDefault(); go('Home'); }}><Brand /></a>
      <label className="project-select">Project<select aria-label="Project" value={project?.id ?? ''} disabled={!visibleProjects?.length} onChange={event => selectProject(event.target.value)}>
        {!project && <option value="">{visibleProjects?.length ? 'Select project' : 'No project'}</option>}{visibleProjects?.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
      </select></label>
      {project && <div className="stable"><GitBranch size={16} /><span><small>Stable branch</small>main</span></div>}
      <div className="top-right">
        <button className="quick-launch" aria-keyshortcuts="Control+k Meta+k" onClick={() => setQuickOpen(true)}>
          <Search size={16} /><span>Quick switch</span><kbd aria-hidden="true">Ctrl K</kbd>
        </button>
        <span className="status" data-connection={connection}><i />{connection === 'live' ? 'Live updates' : connection === 'polling' ? 'Refreshing periodically' : 'Connecting'}</span>
        <button aria-label="Settings" className="icon header-settings" onClick={() => go('Settings')}><Settings size={18} /></button>
        <button ref={mobileToggle} className="icon mobile-toggle" aria-label={mobileNav ? 'Close navigation' : 'Open navigation'} aria-expanded={mobileNav}
          aria-controls="workspace-menu" onClick={() => setMobileNav(!mobileNav)}>{mobileNav ? <X size={20} /> : <Menu size={20} />}</button>
      </div>
    </header>
    {mobileNav && <button className="nav-scrim" aria-label="Dismiss navigation" tabIndex={-1} onClick={() => { setMobileNav(false); mobileToggle.current?.focus(); }} />}
    <aside className={'sidebar' + (mobileNav ? ' is-open' : '')}>
      <nav aria-label="Primary navigation" id="workspace-menu">{nav.map(([title, label, Icon]) =>
        <button key={title} aria-current={page === title ? 'page' : undefined} onClick={() => go(title)}><Icon size={17} />{label}</button>)}
        <details className="tool-nav" open={tools.some(([title]) => page === title) || undefined}>
          <summary>Project tools</summary>{tools.map(([title, label, Icon]) =>
            <button key={title} aria-current={page === title ? 'page' : undefined} onClick={() => go(title)}><Icon size={15} />{label}</button>)}
        </details>
      </nav>
      {project && <div className="sidebar-project"><small>Current project</small><strong>{project.name}</strong><span><GitBranch size={13} /> main · {short(project.stable)}</span></div>}
    </aside>
    <main id="main-content" tabIndex={-1} data-pip-target={pipTarget}>
      {page !== 'Home' && <div className="page-header"><div>{page === 'Live Workspace' && state && <div className="page-context"><GitBranch size={13} /><span>{project?.name} / {state.name} · {short(state.head)}</span></div>}<h1>{pageLabels[page] ?? page}</h1>{page === 'Live Workspace' && <p>Pick a state, build your changes, then review their impact.</p>}</div>
        {page === 'Live Workspace' && project && <div className="actions workspace-actions">
          {state ? <button className="primary" onClick={() => openFile(state.id, '')}><CodeXml size={16} /> Open Code Studio</button>
            : canEdit ? <button className="primary" onClick={() => go('Independent States')}><Plus size={16} /> Start building</button>
              : <button className="primary" onClick={() => openFile('stable', '')}><CodeXml size={16} /> Browse stable files</button>}
          <button disabled={!state || !canEdit || !!busy || !!activeJob} onClick={analyzeState}><Play size={15} /> Run Analysis</button>
          <button onClick={() => go('Integration Sandbox')}><GitMerge size={15} /> Create Integration</button>
        </div>}
      </div>}
      {busy && <Notice>{busy}</Notice>}{error && <Notice error>{error}</Notice>}
      {!!impactNotices.data?.length && <section className="notice change-notice" aria-label="Possible cross-state impact">
        <h2>Changes in other states may affect your work</h2>
        {impactNotices.data.map(item => <div key={item.state}><p><strong>{item.stateName}</strong> <code>{short(item.revision)}</code> may affect {item.files.map(file => <code key={file}>{file} </code>)}</p>
          <button onClick={() => navigate({ page: 'Impact Intelligence', project: project?.id, state: item.state })}>Review report</button></div>)}
      </section>}
      {(page === 'Live Workspace' || page === 'Impact Intelligence') && project && state && <>
        {activeJob && <Notice>{activeJob.status === 'queued' ? 'Analysis queued' : 'Analyzing source…'}{' '}
          <button disabled={!!busy || !canEdit} onClick={() => void action('Cancelling analysis…', async () => {
            await api(stateUrl(project.id, state.id) + '/analysis-jobs/' + activeJob.id, 'DELETE');
            await job.refetch();
          })}>Cancel analysis</button>
        </Notice>}
        {job.data?.status === 'failed' && <Notice error>{job.data.message}</Notice>}
        {job.data?.status === 'cancelled' && <Notice>Analysis cancelled.</Notice>}
      </>}
      {(access.error || projects.error) && page !== 'Settings' && page !== 'Join project' && <Notice error>{(access.error || projects.error)?.message} <button onClick={() => go('Settings')}>Access settings</button></Notice>}
      {hosted&&<Suspense fallback={null}><HostedAccount config={hosted} visible={page==='Settings'||!!access.error} onSession={(token,changed)=>{
        if(changed)applyToken(token);else sessionStorage.setItem('dualstate-token',token);
      }}/></Suspense>}
      {loadingWorkspace && <Notice>Loading workspace…</Notice>}
      {page === 'Sources & Imports' && access.data && !access.data.admin && <Notice>Project creation and import require workspace administrator access.</Notice>}
      {projectId && projects.isSuccess && !project && <Notice error>The linked project is unavailable. Select another project from the workspace header.</Notice>}
      {page === 'Code Studio' && project && stateId && stateId !== 'stable' && !state &&
        <Notice error>The linked state is unavailable. Select a development state before editing.</Notice>}
      {page === 'Join project' ? <Panel title="Use a project invitation"><JoinProject signIn={applyToken}
        open={id => navigate({ page: 'Live Workspace', project: id })} /><p className="muted">Already have an access token? <button className="link" onClick={() => go('Settings')}>Open access settings</button></p></Panel>
      : page === 'Builder' && access.data && project ? <Suspense fallback={<p>Loading conversations…</p>}><Builder key={project.id+access.data.actor.id+(location.room??'')} roomLink={location.room} project={project} access={access.data} theme={theme} open={openFile} initial={builderContext?.project===project.id?builderContext:undefined}/></Suspense>
      : page === 'Team' && access.data ? <div className="stack">
        {project && <TeamGallery key={project.id} project={project} people={presence.error?[]:presence.data??[]}/>}
        {project && <Suspense fallback={null}><FeatureMap key={project.id+access.data.actor.id} project={project} access={access.data} coordinator={()=>go('Coordinator')} compare={openPipAction} openSource={openFile}
          startBuilder={({ name, state, revision, path }) => startBuilderSession({
            kind: 'assistant', state, revision, path, title: 'Feature · ' + name, draft: false,
            request: 'Help me plan the next change for the ' + name + ' feature using the selected source file.',
          })}/></Suspense>}
        <TeamSpace key={access.data.actor.id} access={access.data} open={id=>navigate({page:'Live Workspace',project:id})}/>
      </div>
      : page === 'Settings' ? <div className="stack">
        {sessionStorage.getItem('dualstate-closure-receipt') && <p role="status">{sessionStorage.getItem('dualstate-closure-receipt')}</p>}
        <Panel title="Appearance"><div className="actions"><button aria-pressed={theme === 'dark'} onClick={() => setTheme('dark')}>Executive Monochrome Dark</button><button aria-pressed={theme === 'light'} onClick={() => setTheme('light')}>Executive Monochrome Light</button></div></Panel>
        {!hosted && <Panel title="Workspace access"><form className="actions" onSubmit={event => {
          event.preventDefault(); const data = new FormData(event.currentTarget);
          applyToken(String(data.get('token'))); event.currentTarget.reset();
        }}><label>Access token<input name="token" type="password" autoComplete="off" /></label><button>Apply token</button></form></Panel>}
        {access.data?.membershipEnabled && !access.data.admin && <Suspense fallback={<p>Loading account controls…</p>}>
          <PersonalAccount key={access.data.actor.id} actor={access.data.actor.id} team={()=>go('Team')} closed={()=>{
            sessionStorage.removeItem('dualstate-token');
            sessionStorage.removeItem('dualstate-auth-subject');
            if(hosted){
              const prefix='dualstate-auth:'+new URL(hosted.issuer).host;
              for(const key of Object.keys(sessionStorage)) if(key===prefix||key.startsWith(prefix+'-'))sessionStorage.removeItem(key);
              localStorage.removeItem(prefix+'-code-verifier');
            }
            window.location.reload();
          }}/>
        </Suspense>}
        {access.data && <Panel title="Signed-in identity"><p>{access.data.actor.name}{role ? ' · ' + roleNames[role] : access.data.admin ? ' · Owner' : ''}</p></Panel>}
        {access.data?.admin && access.data.membershipEnabled && project &&
          <><Panel title="Invite collaborators"><ProjectInvitations key={project.id} project={project.id} /></Panel>
          <Panel title="Project members"><ProjectMembers key={project.id} project={project} /></Panel></>}
        {access.data?.admin && <Panel title="Workspace operations"><OperationsPanel /></Panel>}
        <Panel title="Impact notifications"><label className="checkbox"><input type="checkbox" checked={notifyImpact} onChange={event => {
          setNotifyImpact(event.target.checked); localStorage.setItem('dualstate-impact-notices', event.target.checked ? 'on' : 'off');
        }} /> Show possible downstream impact from other development states</label></Panel>
        <Panel title="Analysis capabilities"><p>JavaScript and TypeScript source analysis. Candidate builds and tests require a configured isolated runner.</p></Panel>
      </div> : (page === 'Home' || page === 'Project Overview') && !loadingWorkspace ? <div className="catalog-layout">
        {page === 'Home' ? <CatalogWelcome project={project} canCreate={Boolean(access.data?.admin)}
          create={() => showSource('create')} importGit={() => showSource('git')} join={() => go('Join project')} open={openProject} />
          : <div className="catalog-actions actions">{access.data?.admin && <>
            <button className="primary" onClick={() => showSource('create')}><Plus size={16} /> New project</button>
            <button onClick={() => showSource('git')}>Import repository</button>
          </>}<button onClick={() => go('Join project')}>Join project</button></div>}
        {(Boolean(visibleProjects?.length) || page === 'Project Overview') && <ProjectLibrary
          projects={visibleProjects ?? []} title={page === 'Home' ? 'Your projects' : 'Accessible projects'} current={project?.id} open={openProject} />}
        {page === 'Home' && project && <div className="home-secondary">
          <Panel title="Recent project activity" extra={<button onClick={() => go('Activity')}>View activity</button>}>
            <ActivityTimeline key={project.id} project={project.id} states={project.states} compact />
          </Panel>
          <Panel title="Integration reviews">
            <ReviewQueue key={project.id + ':' + tokenEpoch} project={project} identity={tokenEpoch}
              open={(report, conflicts) => navigate({ page: conflicts ? 'Alignment Room' : 'Integration Sandbox', project: project.id, report })}/>
          </Panel>
        </div>}
        {page === 'Project Overview' && project && <div className="stack"><Panel title={project.name} extra={<code>main · {short(project.stable)}</code>}>
          {project.origin && <p>Source <a className="link" href={project.origin.url} target="_blank" rel="noreferrer">{project.origin.url}</a> <code>{project.origin.branch}</code></p>}
          {project.githubUpdate && <Notice>{project.githubUpdate.deleted ? <>GitHub reported that the upstream branch was deleted. Local states and stable remain pinned; verify branch access before fetching again.</> : <>GitHub reported a push to <code>{short(project.githubUpdate.revision)}</code>. An administrator can fetch the latest source.</>}</Notice>}
          <div className="actions"><button onClick={() => go('Independent States')}>Manage development states</button><button onClick={() => go('Activity')}>View project activity</button></div>
        </Panel>{project.github && githubCapabilities.data?.canManage && <GitHubProject key={project.id} project={project}
          accessBlocked={githubCapabilities.data.accessBlocked}
          owner={access.data?.actor.name ?? "Project member"} theme={theme}
          changed={async () => { await refresh(); await githubCapabilities.refetch(); }}
          open={state => navigate({ page: 'Code Studio', project: project.id, state: state.id })} />}
          <VercelDeploymentStatus project={project.id} endpoint={base + '/states/stable'} revision={project.stable} identity={identity} />
        </div>}
        </div> : page === 'Sources & Imports' && access.data?.admin ? <div className="source-layout">
          <SourceChoices selected={sourceMode} select={showSource} />
          {(sourceMode === 'create' || sourceMode === 'archive') && <Panel title={sourceMode === 'archive' ? 'Import a ZIP archive' : 'Create a project'}>
            <form key={sourceMode} className="form" onSubmit={createProject}>
              <label>Project name<input name="name" required maxLength={80} /></label>
              {sourceMode === 'archive' ? <label>ZIP file<input type="file" name="upload" accept=".zip,application/zip" required /></label>
                : <label>Starter files<select name="starter"><option value="">Empty project</option>
                  <option value="typescript">TypeScript example</option><option value="website">HTML website</option>
                </select></label>}
              <button className="primary" disabled={!!busy}><Plus size={16} /> {sourceMode === 'archive' ? 'Import archive' : 'Create project'}</button>
              {sourceMode === 'archive' && <p className="muted">Choose an archive containing UTF-8 source files. For individual uploads, use Code Studio.</p>}
            </form>
          </Panel>}
          {sourceMode === 'git' && <div className="stack"><GitHubImport imported={async created => {
            await refresh(); navigate({ page: 'Project Overview', project: created.id });
          }} /><Panel title="Import a public Git repository">
            <form className="form" onSubmit={importProject}>
              <label>Imported project name<input name="name" required maxLength={80} /></label>
              <label>Public repository URL<input name="url" type="url" placeholder="https://github.com/owner/repository" required maxLength={250} /></label>
              <label>Source branch<input name="branch" defaultValue="main" required maxLength={120} /></label>
              <button className="primary" disabled={!!busy}><GitBranch size={16} /> Import Git snapshot</button>
              <p className="muted">Imports one public branch from GitHub.com or GitLab.com at its current commit. Symlinks and submodules are excluded.</p>
            </form>
          </Panel></div>}
          {sourceMode === 'folder' && <Panel title="Import a local folder"><FolderImport created={async created => {
            await refresh(); navigate({ page: 'Independent States', project: created.id });
          }} /></Panel>}
        </div> : !project ? !loadingWorkspace && <Panel title="Start a workspace"><p>Create a project or import a source archive to begin.</p>{access.data?.admin && <button className="primary" onClick={() => go('Sources & Imports')}><Plus size={16} /> Add project</button>}</Panel>
      : page === 'Live Workspace' ? <div className="workspace-layout">
        <Panel title="Development states" className="workspace-states" extra={<button aria-label="Manage development states" onClick={() => go('Independent States')}><GitBranch size={15} /> Manage</button>}>
          {!liveStates.length && <p className="muted">Create a state to edit files while keeping stable available for review.</p>}
          <div className="state-index">{liveStates.map(row => <button key={row.id} aria-pressed={row.id === state?.id} onClick={() => setStateId(row.id)}>
            <GitBranch size={15} /><strong>{row.name}</strong><small>{row.owner} · {row.changes.length} changed</small>
          </button>)}</div>
          {state && <div className="selected-state">
            <h3>Changed files <code>{short(state.head)}</code></h3>
            <Changes changes={state.changes} open={path => openFile(state.id, path)} />
            <h3>Recent activity</h3><CommitHistory project={project.id} state={state} compact />
          </div>}
        </Panel>
        <div className="stack"><Panel title="Collaborators" extra={access.data?.admin && access.data.membershipEnabled && <button onClick={() => go('Settings')}><Users size={15} /> Invite</button>}>
          <PresenceList people={presence.data ?? []} states={project.states} />
        </Panel><Panel title="Impact and readiness" className="workspace-impact" extra={<span className={'badge ' + (integration?.conflicts.length || impact?.diagnostics.length ? 'warning' : '')}>
          {stale ? 'Candidate is stale' : integration?.conflicts.length || impact?.diagnostics.length ? 'Review required' : integration?.approved ? 'Integrated' : impact ? 'Analysis available' : 'Awaiting analysis'}
        </span>}>
          <p>{integration?.conflicts.length ? 'Git found conflicts in the selected integration candidate.' : impact
            ? impact.affected.length + ' downstream modules may be affected. Open the report to see files and diagnostics.'
            : 'Run analysis to see which files may be affected by the selected state.'}</p>
          <div className="actions"><button onClick={() => go('Impact Intelligence')}>Review impact <ArrowRight size={14} /></button>
            <button onClick={() => go('Alignment Room')}>Alignment Room</button></div>
        </Panel>
        <Panel title="Impact Map">{impact && state ? <Suspense fallback={<p>Loading graph…</p>}><Graph impact={impact} open={path => openFile(state.id, path)} compact theme={theme} /></Suspense>
          : <p className="muted">The graph appears when analysis completes.</p>}</Panel></div>
      </div> : page === 'Activity' ? <div className="stack">
        <Panel title="Project timeline"><ActivityTimeline key={project.id} project={project.id} states={project.states} /></Panel>
        <Panel title="State activity" extra={<StateSelector project={project} value={state?.id ?? ''} select={setStateId} />}>
          {state ? <CommitHistory project={project.id} state={state} /> : <p className="muted">State commits will appear here.</p>}
        </Panel><ApprovalHistory project={project.id} />
      </div> : page === 'Independent States' ? <div className="stack">
        {canEdit && <Panel title="Create isolated state"><form className="actions" onSubmit={createState}><label>State name<input name="name" required maxLength={80} /></label>
          <label>Owner<input name="owner" required maxLength={80} /></label><button className="primary" disabled={!!busy}><Plus size={16} /> Create state</button></form></Panel>}
        {project.states.map(row => <Panel key={row.id} title={row.name} extra={<code>{row.archived ? 'Archived · ' : ''}{short(row.base)} → {short(row.head)}</code>}>
          {canEdit ? <form className="actions" onSubmit={event => {
            event.preventDefault(); const data = Object.fromEntries(new FormData(event.currentTarget));
            void action('Updating state…', async () => { await api(stateUrl(project.id, row.id), 'PATCH', data); await refresh(); });
          }}><label>Name<input name="name" defaultValue={row.name} disabled={row.archived} required maxLength={80} /></label><label>Owner<input name="owner" defaultValue={row.owner} disabled={row.archived} required maxLength={80} /></label><button disabled={!!busy || row.archived}>Update details</button><button type="button" onClick={() => openFile(row.id, '')}>Open Code Studio</button>
            <button type="button" disabled={!!busy} onClick={() => void action(row.archived ? 'Restoring state…' : 'Archiving state…', async () => {
              await api(stateUrl(project.id, row.id) + '/archive', 'PATCH', { archived: !row.archived, revision: row.head });
              if (!row.archived) setSelectedStates(current => current.filter(id => id !== row.id));
              await refresh();
            })}>{row.archived ? 'Restore state' : 'Archive state'}</button></form>
            : <button onClick={() => openFile(row.id, '')}>Open Code Studio</button>}
          {canEdit && !row.archived && row.base !== project.stable && <RebasePanel key={[row.head, project.stable].join(':')}
            endpoint={stateUrl(project.id, row.id)} state={row} stable={project.stable} copied={async created => {
              await refresh(); openFile(created.id, '');
            }} />}
          <CommitHistory project={project.id} state={row} />
        </Panel>)}
        {project.states.length > 1 && <Compare key={project.id + ':' + (location.compare ?? '')} project={project} theme={theme}
          initial={location.compare ? { left: stateId, right: location.compare, file: selectedFile } : undefined}
          building={Boolean(busy)} forecast={canEdit ? inputs => {
            void action('Building combined preview…', async () => {
              const result = await api<{ report: string }>(base + '/forecasts', 'POST', { stable: project.stable, states: inputs });
              await refresh();
              navigate({ page: 'Integration Sandbox', project: project.id, report: result.report });
            });
          } : undefined} /> }
      </div> : page === 'Coordinator' && pipProject && identity ? <Suspense fallback={<Notice>Opening Coordinator…</Notice>}>
        <Pip key={pipProject.id + ':' + identity} project={pipProject} actor={identity} state={state?.id} coordinator
          signed={!!access.data?.membershipEnabled} canEdit={canEdit} canManage={canIntegrate} fix={access.data?.membershipEnabled?fixFinding:undefined} openAction={openPipAction} openActivity={() => go('Activity')} />
      </Suspense> : page === 'Code Studio' ? <div className="stack">
        <Panel title="Branch">{state?.archived && <p className="muted">Archived state · read-only</p>}<StateSelector project={project} value={stateId === 'stable' ? 'stable' : state?.id ?? 'stable'} select={setStateId} stable /></Panel>
        <Studio key={project.id + ':' + (stateId === 'stable' ? 'stable' : state?.id ?? 'stable')} project={project}
          state={stateId === 'stable' ? undefined : state} selected={state || stateId === 'stable' ? selectedFile : ''} select={setSelectedFile} refresh={refresh} canEdit={canEdit} identity={identity} theme={theme} shared={Boolean(location.shared)} preview={Boolean(location.preview)} split={Boolean(location.split)} testing={Boolean(location.testing)}
          setMode={(mode, file) => navigate({ ...location, project: project.id, state: stateId || state?.id || 'stable',
            shared: mode === 'shared' || mode === 'shared-split', preview: mode === 'preview', split: mode === 'split' || mode === 'shared-split', testing: mode === 'tests', file })} />
      </div> : page === 'Impact Intelligence' ? <div className="stack">
        <Panel title="Analyze a state"><div className="actions"><StateSelector project={{ ...project, states: liveStates }} value={state?.id ?? ''} select={setStateId} /><button className="primary" disabled={!state || !canEdit || !!busy || !!activeJob} onClick={analyzeState}><Play size={15} /> Run Analysis</button></div></Panel>
        {impact && state && <ImpactView impact={impact} theme={theme} open={path => openFile(state.id, path)} />}
      </div> : <div className="stack">
        {page === 'Integration Sandbox' && canEdit && <Panel title="New integration candidate">
          <div className="integration-selection">{liveStates.map(row => {
            const order = integrationOrder.indexOf(row.id);
            const active = order >= 0;
            const paths = selectedPaths[row.id];
            return <div key={row.id} className="state-detail">
              <div className="selection-row"><label className="checkbox"><input type="checkbox" checked={active} onChange={event =>
                setSelectedStates(event.target.checked ? [...integrationOrder, row.id] : integrationOrder.filter(id => id !== row.id))} />{row.name} <code>{short(row.head)}</code></label>
                {active && <div className="selection-order"><span className="badge" aria-label="Merge position">{order + 1}</span>
                  <button className="icon" aria-label={'Move ' + row.name + ' earlier'} disabled={order === 0} onClick={() => moveState(row.id, -1)}><ArrowUp size={13} /></button>
                  <button className="icon" aria-label={'Move ' + row.name + ' later'} disabled={order + 1 === integrationOrder.length} onClick={() => moveState(row.id, 1)}><ArrowDown size={13} /></button>
                </div>}
              </div>
              {active && row.changes.length > 0 && <details><summary>Files to include</summary>
                <label className="checkbox"><input type="checkbox" checked={!paths} onChange={event => {
                  const checked = event.target.checked;
                  setSelectedPaths(current => {
                    const next = { ...current };
                    if (checked) delete next[row.id];
                    else next[row.id] = [];
                    return next;
                  });
                }} />Include the entire state</label>
                {paths && <ul className="file-list">{row.changes.map(change => <li key={change.path}>
                  <label className="checkbox"><input type="checkbox" checked={paths.includes(change.path)} onChange={event => {
                    const checked = event.target.checked;
                    setSelectedPaths(current => ({ ...current, [row.id]: checked ? [...paths, change.path] : paths.filter(path => path !== change.path) }));
                  }} /><code>{change.path}</code></label>
                </li>)}</ul>}
              </details>}
            </div>;
          })}</div>
          <button className="primary" disabled={!integrationOrder.length || !!busy || integrationOrder.some(id =>
            selectedPaths[id] && (selectedPaths[id].length === 0 || selectedPaths[id].length > 100))}
            onClick={createIntegration}><GitMerge size={16} /> Preview integration</button>
        </Panel>}
        {page==='Integration Sandbox' && project && <Forecast key={project.id} project={project} canEdit={canEdit}/>}
        <Panel title="Integration reports">
          {integrations.error && <Notice error>{integrations.error.message}</Notice>}
          {missingReport && <Notice error>The linked report is unavailable in this project.</Notice>}
          {loadingReport && <Notice>Loading integration reports…</Notice>}
          {reportOptions.length ? <label>Report<select value={integration?.id ?? ''} onChange={event => selectReport(event.target.value)}>
            {!integration && <option value="">Select a report</option>}
            {reportOptions.map(row => <option key={row.id} value={row.id}>{short(row.candidate ?? row.id)} · {row.approved ? 'Integrated' : row.conflicts.length ? 'Conflicts' : 'Review'}</option>)}
          </select></label> : integrations.isSuccess && !loadingReport && !missingReport && <p className="muted">No integration reports yet.</p>}
        </Panel>
        {integration && <Panel title={page === 'Alignment Room' ? 'Proposed resolutions' : 'Candidate review'}
          extra={<span className="badge">{integration.approved ? 'Integrated' : integration.conflicts.length ? 'Conflicts found' : 'Pending approval'}</span>}>
          <p>Stable <code>{short(integration.stable)}</code> · Candidate <code>{short(integration.candidate ?? undefined)}</code></p>
          <p>State revisions {integration.states.map(row => short(row.head)).join(', ')}</p>
          {page === 'Integration Sandbox' && integration.candidate && <VercelDeploymentStatus
            project={project.id} identity={identity} endpoint={base + '/integrations/' + integration.id} revision={integration.candidate} />}
          {organizationIntents && <details>
            <summary>Organization Intent Contracts · Policy {organizationIntents.version}</summary>
            <ul className="file-list">{organizationIntents.files.map(file => <li key={file.path}>
              <code>{file.path}</code> · {file.status === 'preserved' ? 'Preserved' :
                file.status === 'changed' ? 'Approval blocked' : 'Absent from stable'}
            </li>)}</ul>
          </details>}
          {page === 'Integration Sandbox' && integration.candidate && <details>
            <summary>File preservation requirements ({integration.pathIntents?.length ?? 0})</summary>
            {integration.pathIntents?.map(item => <p key={item.path}><strong>{item.status === 'preserved' ? 'Preserved' : 'Approval blocked'}</strong> · <code>{item.path}</code> · {item.description} · recorded by {item.actor.name}</p>)}
            {canIntegrate && !integration.approved && !stale && <form className="form" onSubmit={event => {
              event.preventDefault();
              const form = event.currentTarget, fields = new FormData(form);
              void action('Checking file against stable…', async () => {
                await api(base + '/integrations/' + integration.id + '/intents', 'POST', {
                  candidate: integration.candidate, path: fields.get('path'), description: fields.get('reason'),
                });
                form.reset();
                await refresh();
              });
            }}>
              <p>Require a stable file to remain identical in this candidate. A changed or removed file blocks approval of this report.</p>
              <label>Stable file to preserve<input name="path" required maxLength={240} /></label>
              <label>Reason for preserving this file<input name="reason" required maxLength={200} /></label>
              <button disabled={!!busy}>Add requirement to this candidate</button>
            </form>}
          </details>}
          {page === 'Integration Sandbox' && <button disabled={!!busy} onClick={() => void action('Exporting integration passport…', async () => {
            const passport = await api<IntegrationPassport>(base + '/integrations/' + integration.id + '/passport');
            const url = URL.createObjectURL(new Blob([JSON.stringify(passport, null, 2) + '\n'], { type: 'application/json' }));
            const link = document.createElement('a');
            link.href = url;
            link.download = 'dualstate-passport-' + integration.id + '.json';
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 1_000);
          })}>Download integration passport</button>}
          {page === 'Integration Sandbox' && integration.candidate && <>
            <button aria-expanded={previewCandidate === integration.id} onClick={() => setPreviewCandidate(previewCandidate === integration.id ? '' : integration.id)}>
              {previewCandidate === integration.id ? 'Hide application preview' : 'Preview candidate app'}
            </button>
            {previewCandidate === integration.id && <Suspense fallback={<p>Loading application preview…</p>}>
              <ApplicationPreview current={{ label: 'Integration candidate', url: base + '/integrations/' + integration.id, revision: integration.candidate }}
                alternatives={[{ label: 'Stable', url: base+'/integrations/'+integration.id+'/inputs/stable', revision: integration.stable },
                  ...integration.states.map(input=>({label: project.states.find(s=>s.id===input.id)?.name??input.id,url:base+'/integrations/'+integration.id+'/inputs/'+input.id,revision:input.head}))]} />
            </Suspense>}
          </>}

          {page === 'Integration Sandbox' && <GitHubPublish key={integration.id} project={project}
            integration={integration} admin={githubCapabilities.data?.canManage === true} publish={githubCapabilities.data?.publish === true} changed={refresh} />}
          {integration.states.some(row => row.paths) && <ul className="file-list">{integration.states.filter(row => row.paths).flatMap(row =>
            row.paths!.map(path => <li key={row.id + path}><code>{path}</code> · {short(row.head)}</li>))}</ul>}
          {integration.conflicts.length > 0 && <Changes changes={integration.conflicts.map(path => ({ path, status: 'U' }))} />}
          {page === 'Alignment Room' && integration.conflictDetails?.map(detail => <details className="conflict" key={detail.path}><summary>Compare conflict versions · {detail.path}</summary>
            <div className="details-grid">{detail.versions.map(version => <div key={version.side}><h3>{version.side}</h3>
              <pre className="patch">{version.content ?? 'Text unavailable for this blob.'}</pre></div>)}</div>
          </details>)}
          {page === 'Integration Sandbox' && integration.conflictedState && integration.conflictDetails?.length === integration.conflicts.length &&
            <ConflictReview key={integration.id} report={integration} disabled={!!busy || stale || !canEdit} submit={edits => {
              void action('Replaying resolved candidate…', async () => {
                const result = await api<Integration>(base + '/integrations/' + integration.id + '/resolve', 'POST', { edits });
                await refresh(); selectReport(result.id);
              });
            }} />}
          {(page === 'Alignment Room' || !!peerReview || !!integration.reviews?.length) && <section className="resolution-review" aria-label="Maintainer review">
            <h3>Maintainer review</h3>
            {integration.reviews?.length ? <ul className="file-list">{integration.reviews.map(item =>
              <li key={item.actor.id}><strong>{item.actor.name}</strong> · {item.decision === 'looks_good' ? 'Looks good' : 'Needs changes'} · <code>{short(item.revision)}</code></li>)}</ul>
              : <p className="muted">No maintainer feedback on this candidate yet.</p>}
            {(page === 'Alignment Room' || peerReview) && canIntegrate && integration.candidate && !stale && !integration.approved && <>
              <p>Feedback is attached to the candidate revision. Stable integration has a separate approval step.</p>
              <div className="actions">{(['looks_good', 'needs_changes'] as const).map(decision =>
                <button key={decision} disabled={!!busy} onClick={() => void action('Recording review…', async () => {
                  await api(base + '/integrations/' + integration.id + '/review', 'POST', { candidate: integration.candidate, decision });
                  await refresh();
                  if (page === 'Integration Sandbox') await checkStatus.refetch();
                })}>{decision === 'looks_good' ? 'Looks good' : 'Request changes'}</button>)}</div>
            </>}
            {page === 'Alignment Room' && <button className="link" onClick={() => go('Integration Sandbox')}>Open integration <ArrowRight size={14} /></button>}
          </section>}
          {integration.approval && <p>Approved by <strong>{integration.approval.actor.name}</strong> · <time dateTime={integration.approval.at}>
            {new Date(integration.approval.at).toLocaleString()}</time></p>}
          {integration.previousReport && <button className="link" onClick={() => selectReport(integration.previousReport!)}>Open previous report</button>}
          {page === 'Integration Sandbox' && integration.candidate && <>
            <ProjectIntentPolicy base={base} actor={identity??''} write={canIntegrate} changed={async()=>{await checkStatus.refetch();await refresh();}}/>
            {testIntents?.results.length ? <section className="stack" aria-label="Required test evidence">
              <strong>Required tests</strong>
              <ul>{testIntents.results.map(({ requirement, status, scope }, index) => <li key={index}>
                <code>{requirement.file}</code> · {requirement.kind === 'export' ? 'exports ' : requirement.kind === 'no_dependency' ? 'must not import ' : requirement.kind === 'dependency' ? 'imports ' : requirement.kind === 'suite' ? 'suite ' : ''}{requirement.name} · {status} ({scope})
              </li>)}</ul>
            </section> : null}
            {canIntegrate && !stale && !integration.approved && <details>
              <summary>Require a named test</summary>
              <form className="form" onSubmit={event => {
                event.preventDefault();
                const form = event.currentTarget;
                const fields = new FormData(form);
                if (!window.confirm('Require passing evidence for this exact test before approval?')) return;
                void action('Saving required test…', async () => {
                  await api(base + '/integrations/' + integration.id + '/test-intents', 'POST', {
                    candidate: integration.candidate,
                    requirement: { file: String(fields.get('file')), name: String(fields.get('name')) },
                    confirm: true,
                  });
                  form.reset();
                  await refresh();
                  await checkStatus.refetch();
                });
              }}>
                <label>Test file<input name="file" placeholder="tests/example.test.mjs" required maxLength={240} /></label>
                <label>Exact test name<input name="name" required maxLength={180} /></label>
                <button>Add required test</button>
              </form>
            </details>}
          </>}
          {page === 'Integration Sandbox' && integration.candidate &&
            <CandidateChecks artifactBase={base + '/integrations/' + integration.id + '/check-artifacts'} data={checkStatus.data} loading={checkStatus.isPending} error={checkStatus.error?.message}
              disabled={Boolean(busy || stale || integration.approved || !canEdit)} cancelDisabled={Boolean(busy || !canEdit)} cancel={() => void action('Cancelling isolated checks…', async () => {
                await api(checkUrl, 'DELETE');
                await checkStatus.refetch();
              })} run={() => void action('Queuing isolated checks…', async () => {
                const check = await api<CandidateCheck>(checkUrl, 'POST');
                client.setQueryData<CandidateCheckStatus>(checkKey, previous => previous && ({ ...previous, check }));
                await checkStatus.refetch();
              })} />}
          <details open={page === 'Alignment Room' || undefined}>
            <summary>Review discussion · {integration.notes.length}</summary>
            {!integration.notes.length && <p>No notes for this review yet.</p>}
            <ul className="notes">{integration.notes.map((item, index) => <li key={index}>
              <time dateTime={item.at}>{new Date(item.at).toLocaleString()}</time>
              {item.revision && <> · <code title={item.revision}>{short(item.revision)}</code></>}
              {item.report && item.report !== integration.id &&
                <button className="link" onClick={() => selectReport(item.report!)}>Open original review</button>}
              <p>{item.actor && <strong>{item.actor.name} · </strong>}{item.text}</p>
            </li>)}</ul>
            {canEdit && <form className="form" onSubmit={event => {
              event.preventDefault();
              const form = event.currentTarget;
              const text = new FormData(form).get('text');
              void action('Saving review note…', async () => {
                await api(base + '/integrations/' + integration.id + '/notes', 'POST',
                  { text, revision: integration.candidate ?? integration.stable });
                await refresh();
                form.reset();
              });
            }}>
              <label>{page === 'Alignment Room' ? 'Proposed resolution' : 'Review note'}<textarea name="text" required maxLength={2_000} /></label>
              <button disabled={!!busy}>{page === 'Alignment Room' ? 'Record resolution' : 'Post review note'}</button>
            </form>}
          </details>
          {page === 'Integration Sandbox' && <div className="approval-actions">
            {stale && <Notice error>Candidate inputs changed. Build a fresh preview before continuing.</Notice>}
            {!!integration.impact?.diagnostics.length && <Notice error>Resolve the new compiler diagnostics before approving this candidate.</Notice>}
            {peerReview === 'needs_reviewer' && <Notice>A different active project maintainer must review this candidate before approval.</Notice>}
            {peerReview === 'changes_requested' && <Notice error>An active maintainer has requested changes. Resolve the feedback before approval.</Notice>}
            <button className="primary" disabled={!!busy || !canApprove} onClick={() => setApprovalId(integration.id)}>
              <CheckCircle2 size={16} /> Approve and update stable
            </button>
          </div>}

        </Panel>}
        {page === 'Integration Sandbox' && integration?.impact && <>
          <CandidatePatch key={integration.id} endpoint={base + '/integrations/' + integration.id} changed={integration.impact.changed} />
          <ImpactView impact={integration.impact} theme={theme} />
        </>}
      </div>}
    </main>
    {pipProject && identity && page !== 'Coordinator' && <Suspense fallback={null}><Pip key={pipProject.id + ':' + identity}
      project={pipProject} actor={identity} state={state?.id}
      report={page === 'Integration Sandbox' || page === 'Alignment Room' ? integration?.id : undefined}
      candidate={page === 'Integration Sandbox' && canEdit && !checkStatus.error && checkStatus.data?.configured &&
        !stale && integration?.candidate && !integration.approved ? { report: integration.id, revision: integration.candidate } : undefined}
      coordinator={false} proactive={page === 'Live Workspace' || page === 'Integration Sandbox'} signed={!!access.data?.membershipEnabled} canEdit={canEdit} fix={access.data?.membershipEnabled?fixFinding:undefined} openAction={openPipAction} openActivity={() => go('Activity')} /></Suspense>}
    {quickOpen && <CommandMenu commands={commands} close={() => setQuickOpen(false)} />}
    {approvalId && integration?.id === approvalId && <ConfirmDialog title="Advance stable to this candidate?"
      close={() => setApprovalId('')} confirmDisabled={!canApprove} confirm={() => {
        setApprovalId('');
        if (!canApprove) return;
        void action('Approving candidate…', async () => {
          await api(base + '/integrations/' + integration.id + '/approve', 'POST', { candidate: integration.candidate, testIntentFingerprint: testIntents?.fingerprint });
          await refresh();
          await client.invalidateQueries({ queryKey: ['approvals'] });
        });
      }}>
      <p><code>main</code> will move from <code>{short(project?.stable)}</code> to <code>{short(integration.candidate ?? undefined)}</code>.</p>
      <p>{stale ? 'This candidate is stale. Cancel and build a new preview.' : checksPassed ? 'Supported static and isolated checks passed.' :
        'Supported static checks passed. This candidate has no passing isolated check.'}</p>
    </ConfirmDialog>}
  </div>;
}

function ApprovalHistory({ project }: { project: string }) {
  const history = useQuery({ queryKey: ['approvals', project], queryFn: () =>
    api<{ report: string; revision: string | null; approval: IntegrationApproval | null }[]>('/projects/' + project + '/approvals?limit=8'),
  });
  return <Panel title="Recent approvals">
    {history.error && <Notice error>{history.error.message}</Notice>}
    {history.isPending && <p className="muted">Loading approvals…</p>}
    {history.data?.length === 0 && <p className="muted">No approved candidates.</p>}
    {!!history.data?.length && <ul className="file-list">{history.data.map(row => <li key={row.report}>
      <code>{short(row.revision ?? undefined)}</code> · {row.approval?.actor.name ?? 'Legacy approval'}
      {row.approval && <> · <time dateTime={row.approval.at}>{new Date(row.approval.at).toLocaleString()}</time></>}
    </li>)}</ul>}
  </Panel>;
}

function CandidatePatch({ endpoint, changed }: { endpoint: string; changed: string[] }) {
  const [path, setPath] = useState('');
  const query = useQuery({ queryKey: ['candidate-patch', endpoint, path], enabled: Boolean(path),
    queryFn: () => api<{ diff: string }>(endpoint + '/diff?path=' + encodeURIComponent(path)), staleTime: Infinity });
  return <Panel title="Candidate changes" extra={<span className="badge">{changed.length} files</span>}>
    {changed.length ? <label>Review file<select value={path} onChange={event => setPath(event.target.value)}>
      <option value="">Select a file to review</option>{changed.map(file => <option key={file} value={file}>{file}</option>)}
    </select></label> : <p className="muted">The candidate has no file changes.</p>}
    {path && query.isPending && <Notice>Loading patch…</Notice>}
    {query.error && <Notice error>{query.error.message}</Notice>}
    {query.data && <pre className="patch candidate-patch" aria-label="Candidate Git diff" tabIndex={0}>{query.data.diff || 'No text patch.'}</pre>}
  </Panel>;
}

function CommitHistory({ project, state, compact = false }: { project: string; state: State; compact?: boolean }) {
  const [offset, setOffset] = useState(0);
  const [checkpoint,setCheckpoint]=useState('');
  const limit = compact ? 3 : 15;
  const history = useQuery({ queryKey: ['history', project, state.id, state.head, offset, limit],
    queryFn: () => api<StateHistory>(stateUrl(project, state.id) + '/history?offset=' + offset + '&limit=' + limit),
  });
  return <div className="history">
    {!compact && <h3>Commit history</h3>}
    {history.error && <Notice error>{history.error.message}</Notice>}
    {history.isPending && <p className="muted">Loading activity…</p>}
    {history.data?.commits.length === 0 && <p className="muted">No state commits yet.</p>}
    <ul className="file-list">{history.data?.commits.map(commit => <li key={commit.revision}>
      <time dateTime={commit.at}>{new Date(commit.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</time>
      <span>{commit.subject}</span>{!compact && <button aria-label={'Inspect checkpoint '+short(commit.revision)} onClick={()=>setCheckpoint(commit.revision)}><code>{short(commit.revision)}</code></button>}
    </li>)}</ul>
    {!compact && checkpoint && <Checkpoint key={checkpoint} project={project} state={state} revision={checkpoint} close={()=>setCheckpoint('')}/>}
    {!compact && (offset > 0 || history.data?.next != null) && <div className="actions">
      <button disabled={offset === 0} onClick={() => setOffset(offset - limit)}>Newer</button>
      <button disabled={history.data?.next == null} onClick={() => setOffset(offset + limit)}>Older</button>
    </div>}
  </div>;
}

function StateSelector({ project, value, select, stable = false }: { project: Project; value: string; select: (id: string) => void; stable?: boolean }) {
  return <select aria-label="Development state" value={value} onChange={event => select(event.target.value)}>
    {stable && <option value="stable">Stable · main</option>}{!stable && !project.states.length && <option value="">No development states</option>}
    {project.states.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
  </select>;
}

function Compare({ project, theme, initial, forecast, building }: {
  project: Project; theme: string; initial?: { left: string; right: string; file: string };
  forecast?: (inputs: {id: string; head: string}[]) => void; building: boolean;
}) {
  const [left, setLeft] = useState(project.states.find(state => state.id === initial?.left)?.id ?? project.states[0].id);
  const [right, setRight] = useState(project.states.find(state => state.id === initial?.right)?.id ?? project.states[1].id);
  const [file, setFile] = useState(initial?.file ?? '');
  const [previewPair, setPreviewPair] = useState<{
    left: { id: string; label: string; revision: string };
    right: { id: string; label: string; revision: string };
  }>();
  const [sideBySide, setSideBySide] = useState(() => matchMedia('(min-width: 1000px)').matches);
  const a = project.states.find(state => state.id === left)!;
  const b = project.states.find(state => state.id === right)!;
  const url = '/projects/' + project.id + '/compare?left=' + left + '&right=' + right;
  const key = ['compare', project.id, left, a.head, right, b.head];
  const comparison = useQuery({ queryKey: key, enabled: left !== right, queryFn: () => api<StateComparison>(url), refetchInterval: 12_000 });
  const patch = useQuery({ queryKey: [...key, file], enabled: Boolean(file && left !== right),
    queryFn: () => api<StateComparison>(url + '&path=' + encodeURIComponent(file)) });
  const previewTargets = previewPair && [previewPair.left, previewPair.right].map(({ id, label, revision }) => ({
    label, revision, url: stateUrl(project.id, id) + '/checkpoints/' + revision,
  }));
  return <Panel title="Compare states">
    <div className="actions">
      <label>First state<select value={left} onChange={event => { setLeft(event.target.value); setFile(''); setPreviewPair(undefined); }}>
        {project.states.map(state => <option key={state.id} value={state.id}>{state.name}</option>)}
      </select></label><GitCompare size={18} />
      <label>Second state<select value={right} onChange={event => { setRight(event.target.value); setFile(''); setPreviewPair(undefined); }}>
        {project.states.map(state => <option key={state.id} value={state.id}>{state.name}</option>)}
      </select></label>
    </div>
    {left === right && <p className="muted">Choose two different states.</p>}
    {comparison.error && <Notice error>{comparison.error.message}</Notice>}
    {comparison.data && <>
      <p>Common base <code>{short(comparison.data.base)}</code></p>
      <div className="comparison-summary">{[{ state: a, side: comparison.data.left }, { state: b, side: comparison.data.right }].map(({ state, side }) =>
        <div key={state.id}><strong>{state.name}</strong><code>{short(side.head)}</code>
          <span>{side.changed} {side.changed === 1 ? 'file' : 'files'} changed since the common base</span>
          <span>{side.symbols === null ? 'No completed analysis for this revision' : side.symbols + ' changed symbols · ' + side.diagnostics + ' diagnostics'}</span>
          <span>Isolated checks {side.check ?? 'unavailable or not run'}</span>
        </div>)}</div>
      {comparison.data.overlap.length > 0 && <p className="notice">{comparison.data.overlap.length} {comparison.data.overlap.length === 1 ? 'file' : 'files'} changed in both states. Build an integration candidate to check for Git conflicts.</p>}
      <button aria-expanded={!!previewPair} onClick={() => {
        if (previewPair) {
          setPreviewPair(undefined);
          return;
        }
        const result = comparison.data;
        if (result) setPreviewPair({
          left: { id: a.id, label: a.name, revision: result.left.head },
          right: { id: b.id, label: b.name, revision: result.right.head },
        });
      }}>{previewPair ? 'Hide compared applications' : 'Preview compared applications'}</button>
      {previewTargets && <Suspense fallback={<p>Loading compared applications…</p>}>
        <p>These previews are pinned to the compared revisions.</p>
        <ApplicationPreview current={previewTargets[0]} alternatives={[previewTargets[1]]} initialComparison={previewTargets[1].url} />
      </Suspense>}
      {forecast && !a.archived && !b.archived && (
        <button disabled={building || comparison.isFetching || Boolean(comparison.error)} onClick={() => {
          const result = comparison.data;
          if (previewPair) {
            forecast([previewPair.left, previewPair.right].map(({ id, revision }) => ({ id, head: revision })));
          } else if (result) {
            forecast([{ id: a.id, head: result.left.head }, { id: b.id, head: result.right.head }]);
          }
        }}>Build combined candidate</button>
      )}
      <Changes changes={comparison.data.changes} />
      {!!comparison.data.changes.length && <div className="actions">
        <label>Compare file<select value={file} onChange={event => setFile(event.target.value)}>
          <option value="">Select a file</option>{comparison.data.changes.map(change => <option key={change.path} value={change.path}>{change.path}</option>)}
        </select></label>
        {file && <label className="checkbox"><input type="checkbox" checked={sideBySide} onChange={event => setSideBySide(event.target.checked)} /> Side by side</label>}
      </div>}
      {file && patch.isPending && <Notice>Loading file comparison…</Notice>}
      {patch.error && <Notice error>{patch.error.message}</Notice>}
      {patch.data?.file && <div className="comparison-editor" aria-label="State file comparison">
        <p>{a.name} · {patch.data.file.left === null ? 'Missing in first state' : 'Original'} / {b.name} · {patch.data.file.right === null ? 'Missing in second state' : 'Compared'}</p>
        <Suspense fallback={<p>Loading diff editor…</p>}><Editor path={file} original={patch.data.file.left ?? ''} value={patch.data.file.right ?? ''}
          compare readOnly theme={theme} sideBySide={sideBySide} onChange={() => {}} /></Suspense>
      </div>}
    </>}
  </Panel>;
}

function ImpactView({ impact, open, theme }: { impact: Impact; open?: (path: string) => void; theme: string }) {
  return <div className="stack">
    <Panel title="Impact Map"><Suspense fallback={<p>Loading graph…</p>}><Graph impact={impact} open={open} theme={theme} /></Suspense>
      <p className="muted">Showing up to 60 files. The map includes changes, downstream consumers by distance, and direct dependencies of changed files.</p></Panel>
    <div className="details-grid">
      <Panel title="Compiler diagnostics">{impact.diagnostics.length ? <ul>{impact.diagnostics.map((item, index) => <li key={index}><code>{item.path}:{item.line} · TS{item.code}</code><p>{item.message}</p></li>)}</ul> : <p className="muted">No newly detected diagnostics in supported checks.</p>}</Panel>
      <Panel title="Potential breaking changes">{impact.removedExports.length ? <ul>{impact.removedExports.map(item => <li key={item.path + ':' + item.name}><code>{item.path}</code> removed export <strong>{item.name}</strong></li>)}</ul> : <p className="muted">No removed named or default exports found.</p>}</Panel>
      <Panel title="Changed symbols">{impact.symbols.length ? <ul>{impact.symbols.map(item => <li key={item.path + ':' + item.name}><code>{item.name}</code> · {item.kind} · {item.path}</li>)}</ul> : <p className="muted">No changed top-level symbols.</p>}</Panel>
      <Panel title="Downstream modules">{impact.affected.length ? <ul>{impact.affected.map(item => <li key={item.path}>{open ? <button className="link" onClick={() => open(item.path)}>{item.path}</button> : item.path} · {item.distance} {item.distance === 1 ? 'hop' : 'hops'}</li>)}</ul> : <p className="muted">No downstream modules discovered.</p>}</Panel>
    </div>
    <Panel title="Module relationships"><ul className="file-list">{impact.modules.map(module => <li key={module.path}><details><summary>{module.path}</summary><p>Imports {module.imports.join(', ') || '—'}</p><p>Exports {module.exports.join(', ') || '—'}</p></details></li>)}</ul></Panel>
    <Panel title="Coverage"><p>{impact.modules.length} JS/TS modules · {impact.changed.length} changed files</p><p>Relevant tests: {impact.tests.join(', ') || 'None found by path'}</p>
      {impact.unsupported.length > 0 && <p>Unsupported changes: {impact.unsupported.join(', ')}</p>}
      <p className="muted">Static checks use in-memory source, relative imports, and local tsconfig aliases. External packages, config inheritance, and runtime behavior are outside coverage.</p></Panel>
  </div>;
}

function Studio({ project, state, selected, select, refresh, canEdit, identity, theme, shared, preview, split, testing, setMode }: {
  project: Project; state?: State; selected: string; select: (path: string) => void; refresh: () => Promise<unknown>; canEdit: boolean;
  identity?: string; theme: string; shared: boolean; preview: boolean; split: boolean; testing: boolean; setMode: (mode: 'edit' | 'shared' | 'preview' | 'split' | 'shared-split' | 'tests', file: string) => void;
}) {
  const id = state?.id ?? 'stable';
  const editable = Boolean(canEdit && state && !state.archived);
  const head = state?.head ?? project.stable;
  const url = stateUrl(project.id, id);
  const client = useQueryClient();
  const draftScope = !identity || identity === 'workspace-admin' ? url : identity + ':' + url;
  const files = useQuery({ queryKey: ['files', url, head], queryFn: () => api<string[]>(url + '/files') });
  const [tabs, setTabs] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [filePage, setFilePage] = useState(0);
  const [explorerOpen, setExplorerOpen] = useState(false);
  const [explorerHidden, setExplorerHidden] = useState(false);
  const [explorerWidth, setExplorerWidth] = useState(() => {
    const saved = Number(localStorage.getItem('dualstate-explorer-width'));
    return saved >= 165 && saved <= 340 ? saved : 225;
  });
  const [codeWidth, setCodeWidth] = useState(() => {
    const saved = Number(localStorage.getItem('dualstate-split-width'));
    return saved >= 30 && saved <= 70 ? saved : 52;
  });
  const [uploadError, setUploadError] = useState('');
  const drafts = useRef(new Map<string, EditorDraft>());
  const [newPath, setNewPath] = useState('');
  const [newFiles, setNewFiles] = useState<SourceFile[]>([]);
  const [draftsReady, setDraftsReady] = useState(!state);
  const [draftStorageError, setDraftStorageError] = useState(false);
  useEffect(() => {
    if (id === 'stable') return;
    let mounted = true;
    void readDrafts(draftScope).then(rows => {
      if (!mounted) return;
      for (const row of rows) drafts.current.set(row.path, row);
      setNewFiles(rows.filter(row => row.newFile).map(row => ({ path: row.path, revision: row.revision, content: row.text })));
    }).catch(() => { if (mounted) setDraftStorageError(true); }).finally(() => { if (mounted) setDraftsReady(true); });
    return () => { mounted = false; };
  }, [id, draftScope]);

  function persist(path: string, draft?: EditorDraft) {
    if (!draft && !drafts.current.has(path)) return;
    if (draft) drafts.current.set(path, draft);
    else drafts.current.delete(path);
    void writeDraft(draftScope, path, draft).catch(() => setDraftStorageError(true));
  }
  const active = selected || tabs[0] || files.data?.[0] || '';
  const isNew = files.data?.includes(active) ? undefined : newFiles.find(file => file.path === active);
  const canShare = Boolean(state && active && !isNew && identity);
  const showingShared = Boolean(shared && canShare);
  const source = useQuery({
    queryKey: ['file', url, active, head], enabled: Boolean(active) && !isNew,
    queryFn: () => api<SourceFile>(url + '/file?path=' + encodeURIComponent(active)),
  });
  useEffect(() => { if (active) setTabs(current => current.includes(active) ? current : [...current, active]); }, [active]);
  function add(path: string, content = '') {
    if (!path) return;
    if (!files.data?.includes(path) && !drafts.current.has(path)) {
      persist(path, { original: '', text: content, revision: head, newFile: true });
      setNewFiles(current => [...current, { path, content, revision: head }]);
    }
    openTab(path); setNewPath('');
  }
  function removeDraftTab(path: string) {
    persist(path);
    setNewFiles(current => current.filter(file => file.path !== path));
    setTabs(current => current.filter(tab => tab !== path));
  }
  function openTab(path: string) { select(path); setExplorerOpen(false); }
  function closeTab(path: string) {
    const index = tabs.indexOf(path);
    const remaining = tabs.filter(tab => tab !== path);
    if (!remaining.length) return;
    setTabs(remaining);
    if (path === active) openTab(remaining[Math.max(0, index - 1)]);
  }
  if (!draftsReady) return <Notice>Loading local drafts…</Notice>;
  const filtered = [...new Set([...(files.data ?? []), ...newFiles.map(file => file.path)])].filter(path => path.toLowerCase().includes(query.toLowerCase()));
  return <div className={'studio' + (explorerOpen ? ' explorer-open' : '') + (explorerHidden ? ' explorer-hidden' : '')}
    style={{ '--explorer-width': explorerWidth + 'px' } as CSSProperties}>
    <div className="studio-toolbar">
      <button className="explorer-toggle" aria-expanded={explorerOpen} aria-controls="studio-files" onClick={() => setExplorerOpen(!explorerOpen)}>
        <PanelLeft size={17} /> {explorerOpen ? 'Hide files' : 'Browse files'}
      </button>
      <button className="desktop-explorer" aria-expanded={!explorerHidden} aria-controls="studio-files" onClick={() => setExplorerHidden(!explorerHidden)}>
        <PanelLeft size={16} /> {explorerHidden ? 'Show explorer' : 'Hide explorer'}
      </button>
      {!explorerHidden && <details className="explorer-width"><summary>Editor layout</summary>
        <label>Explorer width<input type="range" min="165" max="340" value={explorerWidth} onChange={event => {
          const width = Number(event.target.value); setExplorerWidth(width); localStorage.setItem('dualstate-explorer-width', String(width));
        }} /></label>
      </details>}
    </div>
    <div id="studio-files" className="studio-files"><Panel title="Files">{draftStorageError && <Notice error>Browser draft storage is unavailable. Drafts will be kept while Code Studio is open.</Notice>}<input aria-label="Filter files" placeholder="Filter files" value={query} onChange={event => { setQuery(event.target.value); setFilePage(0); }} />
      {files.error && <Notice error>{files.error.message}</Notice>}
      <ul className="file-list">{filtered.slice(filePage * 100, filePage * 100 + 100).map(path =>
        <li key={path}><button className="link" aria-current={active === path ? 'true' : undefined} onClick={() => openTab(path)}><FileCode2 size={15} /> {path}</button></li>)}</ul>
      {!filtered.length && !files.isPending && <p className="muted">{query ? 'No matching files.' : 'No files in this state.'}</p>}
      {filtered.length > 100 && <div className="actions"><button disabled={filePage === 0} onClick={() => setFilePage(filePage - 1)}>Previous</button><button disabled={(filePage + 1) * 100 >= filtered.length} onClick={() => setFilePage(filePage + 1)}>Next</button></div>}
      {uploadError && <Notice error>{uploadError}</Notice>}
      {editable && <><form className="form" onSubmit={event => { event.preventDefault(); add(newPath); }}><label>New file path<input value={newPath} onChange={event => setNewPath(event.target.value)} required placeholder="src/module.ts" /></label><button><Plus size={15} /> New file</button></form>
        <label className="upload">Upload source file<input type="file" onChange={async event => {
          const file = event.target.files?.[0];
          event.target.value = '';
          setUploadError('');
          if (file) {
            if (file.size > 256 * 1024) { setUploadError('Source file exceeds 256 KiB.'); return; }
            try {
              const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
              if (text.includes('\0')) throw new Error('Binary input');
              if (files.data?.includes(file.name) || newFiles.some(row => row.path === file.name)) {
                setUploadError('A file with this name exists. Use Paste / replace to propose a replacement.'); return;
              }
              add(file.name, text);
            } catch { setUploadError('Only UTF-8 text files can be uploaded.'); }
          }
        }} /></label></>}
    </Panel></div>
    <section className="panel editor-panel">
      <div className="tabs" aria-label="Open files">{tabs.map(path => <div className="file-tab" key={path} data-current={active === path}>
        <button aria-pressed={active === path} title={path} onClick={() => openTab(path)}>{path.split('/').at(-1)}</button>
        {tabs.length > 1 && <button className="icon" aria-label={'Close tab for ' + path} onClick={() => closeTab(path)}><X size={13} /></button>}
      </div>)}</div>
      <div className="studio-mode actions" role="group" aria-label="Studio view">
        <button aria-pressed={!preview && !split && !testing} onClick={() => setMode(showingShared ? 'shared' : 'edit', active)}>Code</button>
        <button aria-label="Preview app" aria-pressed={preview} onClick={() => setMode('preview', active)}>Preview</button>
        <button aria-pressed={split} onClick={() => setMode(showingShared ? 'shared-split' : 'split', active)}>Split</button>
        {state && <button aria-pressed={testing} onClick={() => setMode('tests', active)}>Run tests</button>}
      </div>
      {(split || (!preview && !testing)) && canShare && <div className="editor-source actions" role="group" aria-label="Editing mode">
        <button aria-pressed={!showingShared} onClick={() => setMode(split ? 'split' : 'edit', active)}>Local draft</button>
        <button aria-pressed={showingShared} onClick={() => setMode(split ? 'shared-split' : 'shared', active)}><Users size={15} /> Shared editing</button>
      </div>}
      {split && <label className="split-width">Code pane width
        <input type="range" min={30} max={70} value={codeWidth} onChange={event => {
          setCodeWidth(event.target.valueAsNumber); localStorage.setItem('dualstate-split-width', event.target.value);
        }} aria-valuetext={codeWidth + '% code'} />
      </label>}
      <div className={split ? 'studio-split' : undefined} style={split ? { '--code-share': codeWidth + 'fr', '--preview-share': (100 - codeWidth) + 'fr' } as CSSProperties : undefined}>
      {!preview && <div className="studio-code">
      {testing && state ? <StateChecks key={head} url={url} revision={head} writable={editable} /> : showingShared ? <Suspense fallback={<p className="muted">Loading shared editor…</p>}>
        <SharedEditor key={identity + ':' + active + ':' + editable} url={url + '/collaboration/document'} path={active}
          identity={identity!} writable={editable} theme={theme} saved={refresh} />
      </Suspense> : <>
      {source.error && !isNew && <Notice error>{source.error.message}</Notice>}
      {active ? (isNew || source.data) ? <FileDraft key={active} source={(isNew || source.data)!} url={url} editable={editable} isNew={!!isNew} draft={drafts.current.get(active)} persist={persist} head={head} theme={theme}
        transformed={async path => {
          removeDraftTab(active);
          // Refresh before selecting a renamed destination or a replacement for a deleted file.
          await refresh();
          select(path ?? files.data?.find(file => file !== active) ?? '');
        }}
        discardNew={() => {
          removeDraftTab(active);
          select(files.data?.[0] ?? '');
        }}
        saved={async file => {
          client.setQueryData(['file', url, file.path, file.revision], file);
          if (isNew) setNewFiles(current => current.filter(row => row.path !== file.path));
          await refresh();
        }} /> : <p className="muted">Opening source…</p> : <p className="muted">Open or create a source file.</p>}</>}</div>}
      {(preview || split) && <Suspense fallback={<p className="muted">Opening preview…</p>}>
        <ApplicationPreview current={{ label: state?.name ?? 'Stable', url, revision: head, branch: state?.branch ?? 'main', owner: state?.owner }} alternatives={[
          ...(state ? [{ label: 'Stable', url: stateUrl(project.id, 'stable'), revision: project.stable, branch: 'main' }] : []),
          ...project.states.filter(row => row.id !== id && !row.archived).map(row => ({
            label: row.name, url: stateUrl(project.id, row.id), revision: row.head, branch: row.branch, owner: row.owner,
          })),
        ]} />
      </Suspense>}
      </div>
    </section>
  </div>;
}

function FileDraft({ source, url, editable, isNew, saved, draft, persist, head, transformed, discardNew, theme }: {
  source: SourceFile; url: string; editable: boolean; isNew: boolean;
  saved: (file: SourceFile) => Promise<void>; draft?: EditorDraft; head: string; theme: string;
  persist: (path: string, draft?: EditorDraft) => void;
  transformed: (path: string | null) => Promise<void>;
  discardNew: () => void;
}) {
  const prior = draft;
  const [original, setOriginal] = useState(prior?.original ?? (isNew ? '' : source.content));
  const [text, setText] = useState(prior?.text ?? source.content);
  const [revision, setRevision] = useState(prior?.revision ?? source.revision);
  const [compare, setCompare] = useState(Boolean(prior?.proposal));
  const [paste, setPaste] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [operation, setOperation] = useState<'rename' | 'delete' | null>(null);
  const [patch, setPatch] = useState<string | null>(null);
  const [review, setReview] = useState<Impact | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState(false);
  const newFile = isNew && !created;
  useEffect(() => {
    if (newFile || text !== original || source.revision === revision) return;
    setOriginal(source.content); setText(source.content); setRevision(source.revision); setReview(null);
  }, [source, text, original, revision, newFile]);
  const body = { path: source.path, content: text, revision };
  async function run(work: () => Promise<void>) {
    setBusy(true); setError('');
    try { await work(); } catch (issue) { setError(issue instanceof Error ? issue.message : 'Operation failed'); }
    finally { setBusy(false); }
  }
  function edit(value: string) {
    setText(value); setReview(null);
    persist(source.path, newFile || value !== original ? { original, text: value, revision, newFile } : undefined);
  }
  const dirty = newFile || text !== original;
  const canAnalyze = editable && dirty && !busy && head === revision;
  const canSave = canAnalyze && Boolean(review);
  const reviewDraft = () => void run(async () => setReview(await api<Impact>(url + '/impact', 'POST', body)));
  const saveDraft = () => void run(async () => {
    const result = await api<SourceFile>(url + '/file', 'PUT', body);
    setCreated(true); setRevision(result.revision); setOriginal(result.content); setReview(null); setPatch(null);
    persist(source.path); await saved(result);
  });

  return <div className="draft-surface" onKeyDownCapture={event => {
    if (!editable || !(event.ctrlKey || event.metaKey)) return;
    if (event.key.toLowerCase() === 's') {
      event.preventDefault();
      if (canSave) saveDraft();
      else if (canAnalyze) reviewDraft();
    }
  }}>
    <div className="editor-file-header"><code>{source.path}</code><span className="badge" role="status">
      {!editable ? 'Read-only' : busy ? 'Working…' : review ? 'Draft reviewed' : dirty ? 'Draft pending review' : 'Committed'}
    </span></div>
    <div className="editor-actions actions">
      <button aria-pressed={compare} onClick={() => setCompare(!compare)}>Draft diff</button>
      {editable && <>{!newFile && <button disabled={busy || text !== original || head !== revision} onClick={() => setOperation(operation ? null : 'rename')}>Rename or delete</button>}
      <button disabled={busy} onClick={() => void run(async () => {
        setPatch(patch === null ? (await api<{ diff: string }>(url + '/diff?path=' + encodeURIComponent(source.path))).diff : null);
      })}>Git diff</button><button disabled={busy} onClick={() => { setPaste(!paste); setHistoryOpen(false); }}>Paste / replace</button>
      {!newFile && <button disabled={dirty || busy || head !== revision} aria-expanded={historyOpen}
        onClick={() => { setHistoryOpen(!historyOpen); setPaste(false); setOperation(null); }}>Restore previous version</button>}
      {(newFile || text !== original) && <button disabled={busy} onClick={() => {
        if (!window.confirm('Discard the local draft for ' + source.path + '?')) return;
        if (newFile) discardNew();
        else {
          setOriginal(source.content); setText(source.content); setRevision(source.revision);
          setReview(null); setPaste(false); persist(source.path);
        }
      }}>Discard draft</button>}
      <button disabled={!canAnalyze} onClick={reviewDraft}>Analyze draft</button>
      <button className="primary" aria-keyshortcuts="Control+s Meta+s" disabled={!canSave} onClick={saveDraft}>Accept &amp; save</button></>}
    </div>
    {error && <Notice error>{error}</Notice>}
    {editable && head !== revision && (newFile || text !== original) && <Notice error>
      State advanced while you were editing. Compare against the latest source and review the draft again.
      {' '}<button disabled={busy || (!newFile && source.revision !== head)} onClick={() => {
        const latest = newFile ? '' : source.content;
        setOriginal(latest); setRevision(head); setReview(null); setCompare(true);
        persist(source.path, newFile || text !== latest ? { original: latest, text, revision: head, newFile } : undefined);
      }}>Compare with latest</button>
    </Notice>}
    {paste && <form className="form paste" onSubmit={event => {
      event.preventDefault(); edit(String(new FormData(event.currentTarget).get('paste'))); setPaste(false);
    }}><label>Replacement source<textarea name="paste" rows={6} /></label><button disabled={busy}>Stage replacement draft</button></form>}
    {historyOpen && editable && !dirty && revision === head && <FileVersions key={head} url={url} path={source.path} head={head}
      close={() => setHistoryOpen(false)} prepare={content => { edit(content); setCompare(true); setHistoryOpen(false); }} />}
    {operation && editable && !newFile && text === original && <FileOperations key={head} initial={operation} source={source} url={url} transformed={transformed} />}
    {patch !== null && <pre className="patch">{patch || 'No committed changes for this file.'}</pre>}
    <Suspense fallback={<p className="muted">Loading editor…</p>}><Editor path={url + '/' + source.path} value={text} original={original} compare={compare} readOnly={!editable || busy} theme={theme} onChange={edit} /></Suspense>
    {review && <div className="draft-review"><h3><Braces size={16} /> Draft analysis</h3><p>{review.symbols.length} changed symbols · {review.affected.length} affected modules · {review.diagnostics.length} compiler diagnostics</p>
      {review.diagnostics.map((item, index) => <p key={index}><code>{item.path}:{item.line}</code> {item.message}</p>)}
      {review.unsupported.includes(source.path) && <p className="muted">Semantic analysis is unavailable for this file type.</p>}
    </div>}
  </div>;
}

function FileOperations({ initial, source, url, transformed }: {
  initial: FileOperation['operation']; source: SourceFile; url: string; transformed: (path: string | null) => Promise<void>;
}) {
  const [kind, setKind] = useState(initial);
  const [to, setTo] = useState('');
  const [review, setReview] = useState<Impact | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const fields = { path: source.path, revision: source.revision };
  const operation: FileOperation = kind === 'rename'
    ? { ...fields, operation: kind, to } : { ...fields, operation: kind };
  async function submit(preview: boolean) {
    setBusy(true); setError('');
    try {
      if (preview) setReview(await api<Impact>(url + '/file-operation', 'POST', { ...operation, preview }));
      else {
        const result = await api<{ path: string | null }>(url + '/file-operation', 'POST', { ...operation, preview });
        await transformed(result.path);
      }
    } catch (issue) { setError(issue instanceof Error ? issue.message : 'File operation failed'); }
    finally { setBusy(false); }
  }
  return <form className="form paste" onSubmit={event => { event.preventDefault(); void submit(true); }}>
    <label>File operation<select value={kind} disabled={busy} onChange={event => {
      setKind(event.target.value === 'delete' ? 'delete' : 'rename'); setReview(null);
    }}><option value="rename">Rename file</option><option value="delete">Delete file</option></select></label>
    {kind === 'rename' && <label>Destination path<input required value={to} disabled={busy}
      onChange={event => { setTo(event.target.value); setReview(null); }} /></label>}
    <div className="actions"><button disabled={busy}>Analyze file operation</button>
      <button type="button" className="primary" disabled={!review || busy} onClick={() => void submit(false)}>
        {kind === 'rename' ? 'Commit rename' : 'Commit deletion'}</button></div>
    {error && <Notice error>{error}</Notice>}
    {review && <div role="status"><p>{review.affected.length} affected modules · {review.diagnostics.length} compiler diagnostics</p>
      {review.diagnostics.map((item, index) => <p key={index}><code>{item.path}:{item.line}</code> {item.message}</p>)}</div>}
  </form>;
}
