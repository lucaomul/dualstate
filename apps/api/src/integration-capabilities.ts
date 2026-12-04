import { z } from 'zod';
import type { ProjectRole } from '../../../packages/shared/src/index.ts';
export interface CapabilityContext {project:string;actor:string;role:ProjectRole;connections:ReadonlySet<string>}
const operation=z.object({id:z.string().regex(/^[a-z][a-z0-9_]{0,63}$/),role:z.enum(['reader','contributor','maintainer']),
  readOnly:z.boolean(),requiresConfirmation:z.boolean(),revisionBound:z.literal(true),configuration:z.string().regex(/^[a-z][a-z0-9_]{0,63}$/).optional()}).strict()
  .refine(v=>v.readOnly||v.requiresConfirmation,'Mutating capabilities require explicit confirmation');
type Operation=z.infer<typeof operation>;
const rank={reader:1,contributor:2,maintainer:3};
/** Only trusted server code registers metadata. Catalog discovery never authorizes or executes an action. */
export class IntegrationCapabilities {
  private adapters=new Map<string,{version:number;operations:Operation[];available:(context:CapabilityContext)=>boolean}>();
  register(id:string,version:number,operations:Operation[],available:(context:CapabilityContext)=>boolean) {
    z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/).parse(id);z.number().int().positive().parse(version);
    if(this.adapters.has(id)||this.adapters.size>=16)throw new Error('Duplicate or excessive integration adapter');
    const parsed=z.array(operation).min(1).max(16).parse(operations);
    if(new Set(parsed.map(o=>o.id)).size!==parsed.length)throw new Error('Duplicate integration capability');
    this.adapters.set(id,{version,operations:parsed,available});
  }
  catalog(context:CapabilityContext) {
    return [...this.adapters].map(([provider,adapter])=>({provider,version:adapter.version,operations:adapter.operations.map(({configuration,...op})=>({...op,
      available:adapter.available(context)&&rank[context.role]>=rank[op.role]&&(!configuration||context.connections.has(configuration))}))}));
  }
}
export function builtinIntegrationCapabilities() {
  const registry=new IntegrationCapabilities();
  registry.register('github',1,[
    {id:'fetch',role:'maintainer',readOnly:false,requiresConfirmation:true,revisionBound:true},
    {id:'publication_status',role:'maintainer',readOnly:true,requiresConfirmation:false,revisionBound:true},
    {id:'publish_candidate',role:'maintainer',readOnly:false,requiresConfirmation:true,revisionBound:true,configuration:'github_publish'},
  ],context=>context.connections.has('github'));
  registry.register('vercel',1,[{id:'deployment_status',role:'reader',readOnly:true,requiresConfirmation:false,revisionBound:true}],context=>context.connections.has('vercel'));
  return registry;
}
