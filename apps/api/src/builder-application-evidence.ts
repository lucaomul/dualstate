import {z} from 'zod';
import {InputError,sourcePath} from './git.ts';
const revision=z.string().regex(/^[a-f0-9]{40}$/);
const path=z.string().min(1).max(240).transform(sourcePath);
const receiptSchema=z.object({state:z.uuid(),base:revision,revision,actor:z.string().min(1).max(100),acceptedAt:z.iso.datetime(),files:z.array(z.object({kind:z.enum(['add','update','delete','rename']),path,to:path.optional()}).strict()).min(1).max(12)}).strict();
export function applicationEvidence(raw:unknown,completed:unknown,state:string,base:string,actor:string){
 try{
  if(typeof raw!=='string'||Buffer.byteLength(raw)>32768||![0,1].includes(Number(completed)))throw new Error();
  const receipt=receiptSchema.parse(JSON.parse(raw));
  if(receipt.state!==state||receipt.base!==base||receipt.actor!==actor)throw new Error();
  return {status:Number(completed)===1?'completed' as const:'recorded_incomplete' as const,receipt,verification:'persisted_only',recovery:Number(completed)===1?'not_required':'requires_explicit_validation'};
 }catch{throw new InputError('Builder application evidence failed validation',409);}
}
