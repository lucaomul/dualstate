import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { InputError, MAX_FILE, sourcePath } from './git.ts';
import type { Workspace } from './workspace.ts';
import type { NativeTool } from './builder-native.ts';

const scope = z.object({ project: z.uuid(), state: z.uuid() });
const revision = z.string().regex(/^[a-f0-9]{40}$/);
const path = z.string().min(1).max(240).transform(sourcePath);
const tools = z.enum(['read_source', 'list_selected_paths', 'read_source_range', 'search_source']);
const argumentsSchema=z.discriminatedUnion('tool',[
  z.object({tool:z.literal('read_source'),arguments:z.object({path}).strict()}),
  z.object({tool:z.literal('list_selected_paths'),arguments:z.object({}).strict()}),
  z.object({tool:z.literal('read_source_range'),arguments:z.object({path,start:z.number().int().min(1).max(20000),end:z.number().int().min(1).max(20000)}).strict().refine(v=>v.end>=v.start&&v.end-v.start<200)}),
  z.object({tool:z.literal('search_source'),arguments:z.object({query:z.string().min(1).max(80)}).strict()}),
]);
async function interruptible<T>(operation:Promise<T>,signal?:AbortSignal):Promise<T>{
  if(!signal)return operation;
  let abort=()=>{};
  const cancelled=new Promise<never>((_,reject)=>{abort=()=>reject(signal.reason??new Error('Cancelled'));if(signal.aborted)abort();else signal.addEventListener('abort',abort,{once:true});});
  try{return await Promise.race([operation,cancelled]);}finally{signal.removeEventListener('abort',abort);}
}
type Grant = { actor: string; project: string; state: string; revision: string; paths: string[];
  tools: z.infer<typeof tools>[]; expires: number; remaining: number };

/** Ephemeral human-issued capabilities. Restart invalidates all grants; repository text cannot issue one. */
export function agentToolRoutes(api: FastifyInstance, workspace: Workspace,
  verify: (req: FastifyRequest, project: string, minimum: 'reader') => void,
  now: () => number = Date.now) {
  const grants = new Map<string, Grant>();
  const root = '/api/projects/:project/states/:state/agent-tools';
  const route = { config: { readerPreference: true } };
  function prune() { for (const [id, grant] of grants) if (grant.expires <= now()) grants.delete(id); }
  async function current(req: FastifyRequest, project: string, state: string, selected: string) {
    verify(req, project, 'reader');
    if (await workspace.sourceRevision(project, state) !== selected) throw new InputError('Agent tool revision is stale', 409);
    verify(req, project, 'reader');
  }
  function authorized(req: FastifyRequest, token: string, project: string, state: string) {
    prune(); verify(req, project, 'reader');
    const grant = grants.get(token);
    if (!grant || grant.actor !== req.access!.actor.id || grant.project !== project || grant.state !== state)
      throw new InputError('Agent tool grant is unavailable', 404);
    return grant;
  }
  async function invoke(req: FastifyRequest, project: string, state: string, token: string, name: string, args: unknown, signal?:AbortSignal) {
    const grant=authorized(req,token,project,state);
    if(!grant.tools.includes(name as z.infer<typeof tools>))throw new InputError('Agent tool action is outside the explicit grant',403);
    const input=argumentsSchema.parse({tool:name,arguments:args});
    if('path' in input.arguments&&!grant.paths.includes(input.arguments.path))throw new InputError('Agent tool action is outside the explicit grant',403);
    if(grant.remaining<=0)throw new InputError('Agent tool call budget exhausted',429);
    grant.remaining--;
    const check=async()=>{
      signal?.throwIfAborted();authorized(req,token,project,state);
      await interruptible(current(req,project,state,grant.revision),signal);authorized(req,token,project,state);signal?.throwIfAborted();
    };
    await check();
    const read=async(path:string)=>{const file=await interruptible(workspace.file(project,state,path),signal);if(file.revision!==grant.revision)throw new InputError('Agent tool revision is stale',409);await check();return file;};
    let result:unknown;
    if(input.tool==='list_selected_paths')result={paths:grant.paths};
    else if(input.tool==='search_source'){
      const matches:{path:string;line:number;text:string}[]=[];
      for(const path of grant.paths){const file=await read(path);const lines=file.content.split('\n');
        for(let i=0;i<lines.length&&matches.length<20;i++)if(lines[i].includes(input.arguments.query))matches.push({path,line:i+1,text:lines[i].slice(0,500)});
        if(matches.length>=20)break;
      }
      result={matches,truncated:matches.length>=20};
    } else {
      const file=await read(input.arguments.path);
      if(input.tool==='read_source')result=file;
      else {const lines=file.content.split('\n');if(input.arguments.start>lines.length)throw new InputError('Source range is outside the file',416);result={path:file.path,revision:file.revision,start:input.arguments.start,end:Math.min(input.arguments.end,lines.length),content:lines.slice(input.arguments.start-1,input.arguments.end).join('\n')};}
    }
    if(Buffer.byteLength(JSON.stringify(result))>MAX_FILE)throw new InputError('Agent tool output exceeds its limit',413);
    await check();
    return {tool:name,revision:grant.revision,result,remaining:grant.remaining};
  }
  api.get(root, req => {
    const { project } = scope.parse(req.params); verify(req, project, 'reader');
    return { version: 2, tools: tools.options, maxCalls: 8, maxDurationSeconds: 300, maxOutputBytes: MAX_FILE,
      writes: false, grantRequired: true };
  });
  api.post(root + '/grants', route, async req => {
    const { project, state } = scope.parse(req.params);
    const input = z.object({ revision, paths: z.array(path).min(1).max(12), tools: z.array(tools).min(1).max(4),
      calls: z.number().int().min(1).max(8).default(4), confirm: z.literal(true) }).strict().parse(req.body);
    await current(req, project, state, input.revision); prune();
    const actor = req.access!.actor.id;
    if (grants.size >= 1024 || [...grants.values()].filter(g => g.actor === actor).length >= 12)
      throw new InputError('Too many active agent tool grants', 429);
    const token = randomBytes(32).toString('base64url');
    const grant: Grant = { actor, project, state, revision: input.revision, paths: [...new Set(input.paths)],
      tools: [...new Set(input.tools)], expires: now() + 300_000, remaining: input.calls };
    grants.set(token, grant);
    return { token, revision: grant.revision, expires: grant.expires, remaining: grant.remaining };
  });
  api.post(root + '/revoke', route, req => {
    const { token } = z.object({ token: z.string().length(43) }).strict().parse(req.body);
    const {project,state}=scope.parse(req.params);authorized(req, token, project,state);grants.delete(token);
    return { revoked: true };
  });
  api.post(root + '/execute', route, async req => {
    const input = z.object({ token: z.string().length(43), tool: tools, path: path.optional(), arguments:z.unknown().optional() }).strict().parse(req.body);
    if(input.path!==undefined&&input.arguments!==undefined)throw new InputError('Choose one tool argument format');
    const {project,state}=scope.parse(req.params);
    return invoke(req,project,state,input.token,input.tool,input.arguments===undefined?(input.path?{path:input.path}:{}):input.arguments);
  });
  api.addHook('onClose', async () => { grants.clear(); });
  return {
    async prepare(req:FastifyRequest, project:string, state:string, selected:string, token:string) {
      const grant=authorized(req,token,project,state);
      if(grant.revision!==selected)throw new InputError('Agent tool revision is stale',409);
      await current(req,project,state,selected);authorized(req,token,project,state);
      const definitions:NativeTool[]=grant.tools.map(name=>{
        const properties:Record<string,unknown>=name==='list_selected_paths'?{}:name==='search_source'?{query:{type:'string',minLength:1,maxLength:80}}:
          {path:{type:'string',enum:grant.paths},...(name==='read_source_range'?{start:{type:'integer',minimum:1,maximum:20000},end:{type:'integer',minimum:1,maximum:20000}}:{})};
        return {name,description:{read_source:'Read one explicitly approved source file',list_selected_paths:'List explicitly approved source paths',read_source_range:'Read at most 200 lines from an approved source file',search_source:'Find literal text in approved source files; at most 20 matches'}[name],
          parameters:{type:'object',properties,required:Object.keys(properties),additionalProperties:false}};
      });
      return {tools:definitions,execute:(name:string,args:unknown,signal:AbortSignal)=>invoke(req,project,state,token,name,args,signal),release:()=>{grants.delete(token);}};
    },
  };
}
export type AgentTools=ReturnType<typeof agentToolRoutes>;
