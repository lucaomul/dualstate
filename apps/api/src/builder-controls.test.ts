import { expect, it, vi } from 'vitest';
import { streamToolChat } from './builder-native.ts';
import { providerControls,controlCapabilities } from './builder-controls.ts';
it.each(['openai','openrouter','xai','anthropic','gemini'] as const)('maps explicit %s controls without inventing model capability evidence',async provider=>{
  const controls={maxOutputTokens:512,temperature:0,...(provider==='openai'?{reasoningEffort:'high' as const}:{})};
  const transport:typeof fetch=async(_url,init)=>{
    const body=JSON.parse(String(init?.body));
    if(provider==='gemini'){expect(body.generationConfig).toEqual({maxOutputTokens:512,temperature:0});return new Response('data: {"candidates":[{"content":{"parts":[{"text":"Done"}]},"finishReason":"STOP"}]}\n\n');}
    expect(body[provider==='openai'?'max_completion_tokens':'max_tokens']).toBe(512);expect(body.temperature).toBe(0);
    if(provider==='openai')expect(body.reasoning_effort).toBe('high');else expect(body.reasoning_effort).toBeUndefined();
    return new Response(provider==='anthropic'?'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Done"}}\n\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}\n\ndata: {"type":"message_stop"}\n\n':'data: {"choices":[{"delta":{"content":"Done"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
  };
  expect(await streamToolChat(provider,'fixture','model',[],AbortSignal.timeout(1000),()=>{},{tools:[],execute:vi.fn()},transport,controls)).toBeNull();
  expect(controlCapabilities(provider).modelCompatibility).toBe('provider-dependent');
});
it('rejects unsupported, excessive and unknown controls before contacting a provider',async()=>{
  for(const input of [{maxOutputTokens:8193},{temperature:-1},{tools:['shell']},{baseUrl:'https://attacker.invalid'}])expect(()=>providerControls('openai',input)).toThrow();
  expect(()=>providerControls('anthropic',{temperature:1.1})).toThrow();expect(()=>providerControls('gemini',{reasoningEffort:'high'})).toThrow();
  const transport=vi.fn<typeof fetch>();
  await expect(streamToolChat('anthropic','fixture','model',[],AbortSignal.timeout(1000),()=>{},{tools:[],execute:vi.fn()},transport,{temperature:2})).rejects.toThrow();
  expect(transport).not.toHaveBeenCalled();
});
