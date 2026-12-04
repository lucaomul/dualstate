import { z } from 'zod';
import type { ProviderName } from './builder-provider.ts';
import { InputError } from './git.ts';
export const builderControls=z.object({
  maxOutputTokens:z.number().int().min(128).max(8192).optional(),
  temperature:z.number().min(0).max(2).optional(),
  reasoningEffort:z.enum(['low','medium','high']).optional(),
}).strict();
export type BuilderControls=z.infer<typeof builderControls>;
export function providerControls(provider:ProviderName,input:unknown):BuilderControls {
  const controls=builderControls.parse(input);
  if(provider==='anthropic'&&controls.temperature!==undefined&&controls.temperature>1)throw new InputError('Anthropic temperature must be between zero and one');
  if(provider!=='openai'&&controls.reasoningEffort!==undefined)throw new InputError('Reasoning effort is supported only by the OpenAI control adapter');
  return controls;
}
export function controlCapabilities(provider:ProviderName) {
  return {version:1,provider,nativeTools:true,modelCompatibility:'provider-dependent',
    controls:{maxOutputTokens:{minimum:128,maximum:8192,default:2048},temperature:{minimum:0,maximum:provider==='anthropic'?1:2},
      ...(provider==='openai'?{reasoningEffort:['low','medium','high']}:{})}};
}
