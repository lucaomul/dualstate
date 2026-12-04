import { expect, it } from 'vitest';
import { discoverModels, streamChat } from './builder-provider.ts';

it.each(['gemini', 'anthropic'] as const)('uses the %s API dialect and only emits ordinary text', async (provider) => {
  const key = 'controlled-fixture',
    collected: string[] = [];
  const transport: typeof fetch = async (input, init) => {
    const url = new URL(String(input)),
      h = new Headers(init?.headers);
    expect(url.toString()).not.toContain(key);
    expect(h.get(provider === 'gemini' ? 'x-goog-api-key' : 'x-api-key')).toBe(key);
    expect(init?.redirect).toBe('error');
    if (init?.method === 'GET')
      return Response.json(
        provider === 'gemini'
          ? {
              models: [
                { name: 'models/chat', supportedGenerationMethods: ['generateContent'] },
                { name: 'models/embed', supportedGenerationMethods: ['embedContent'] },
              ],
            }
          : { data: [{ id: 'chat' }] },
      );
    const body = JSON.parse(String(init?.body));
    if (provider === 'gemini') {
      expect(url.pathname).toBe('/v1beta/models/chat:streamGenerateContent');
      expect(body.contents[0]).toEqual({ role: 'user', parts: [{ text: 'Review' }] });
      return new Response(
        'data: {"candidates":[{"content":{"parts":[{"thought":true,"text":"private"},{"text":"Visible"}]},"finishReason":"STOP"}]}\n\n',
      );
    }
    expect(url.pathname).toBe('/v1/messages');
    expect(body.system).toBe('Instruction');
    return new Response(
      'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Visible"}}\n\ndata: {"type":"message_stop"}\n\n',
    );
  };
  expect(await discoverModels(provider, key, transport)).toEqual(['chat']);
  await streamChat(
    provider,
    key,
    'chat',
    [
      { role: 'system', content: 'Instruction' },
      { role: 'user', content: 'Review' },
    ],
    AbortSignal.timeout(2000),
    (chunk) => collected.push(chunk),
    transport,
  );
  expect(collected).toEqual(['Visible']);
});
it('rejects unfinished provider output before a replacement draft can be offered', async () => {
  await expect(
    streamChat(
      'gemini',
      'fixture',
      'model',
      [],
      AbortSignal.timeout(1000),
      () => {},
      async () => new Response('data: {"candidates":[{"finishReason":"MAX_TOKENS"}]}\n\n'),
    ),
  ).rejects.toThrow('incomplete');
});

it.each(['openai', 'openrouter', 'xai'] as const)('uses the %s bounded chat contract and withholds reasoning metadata', async provider => {
  const credential = 'credential-fixture',
    expectedOrigin = { openai: 'https://api.openai.com', openrouter: 'https://openrouter.ai', xai: 'https://api.x.ai' }[provider];
  const visible: string[] = [];
  const transport: typeof fetch = async (input, config) => {
    const url = new URL(String(input));
    expect(url.origin).toBe(expectedOrigin);
    expect(url.pathname).toBe((provider === 'openrouter' ? '/api' : '') + '/v1/' +
      (config?.method === 'GET' ? 'models' : 'chat/completions'));
    expect(new Headers(config?.headers).get('authorization')).toBe('Bearer ' + credential);
    expect(config?.redirect).toBe('error');
    if (config?.method === 'GET') return Response.json({ data: [{ id: 'opaque-discovered-id' }] });
    const body = JSON.parse(String(config?.body));
    expect(body[provider === 'openai' ? 'max_completion_tokens' : 'max_tokens']).toBe(2048);
    return new Response('data: {"choices":[{"delta":{"reasoning_content":"private","content":"Visible"}}]}\n\n' +
      'data: {"choices":[{"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
  };
  expect(await discoverModels(provider, credential, transport)).toEqual(['opaque-discovered-id']);
  await streamChat(provider, credential, 'opaque-discovered-id', [{ role: 'user', content: 'Review' }],
    AbortSignal.timeout(2000), text => visible.push(text), transport);
  expect(visible).toEqual(['Visible']);
});

it('rejects a provider-requested tool action as an incomplete Builder response', async () => {
  await expect(streamChat('xai', 'fixture', 'model', [], AbortSignal.timeout(1000), () => {},
    async () => new Response('data: {"choices":[{"finish_reason":"tool_calls"}]}\n\ndata: [DONE]\n\n')))
    .rejects.toThrow('could not complete');
});

it.each([
  ['openai', [{usage:{prompt_tokens:7,completion_tokens:2}}, '[DONE]'], 'chat.completions.usage'],
  ['xai', [{usage:{prompt_tokens:7,completion_tokens:2}}, '[DONE]'], 'chat.completions.usage'],
  ['openrouter', [{usage:{prompt_tokens:7,completion_tokens:2}}, '[DONE]'], 'chat.completions.usage'],
  ['anthropic', [{type:'message_start',message:{usage:{input_tokens:7}}},{type:'message_delta',usage:{output_tokens:2}},{type:'message_stop'}], 'messages.usage'],
  ['gemini', [{candidates:[{finishReason:'STOP'}],usageMetadata:{promptTokenCount:7,candidatesTokenCount:2}}], 'usageMetadata'],
] as const)('extracts bounded provider-native counts from %s', async (provider, events, source) => {
  const response = events.map(e => 'data: ' + (typeof e === 'string' ? e : JSON.stringify(e)) + '\n\n').join('');
  expect(await streamChat(provider, 'fixture', 'model', [], AbortSignal.timeout(1000), () => {}, async () => new Response(response)))
    .toEqual({source, inputTokens:7, outputTokens:2});
});
it.each([{}, {prompt_tokens:-1,completion_tokens:3},{prompt_tokens:'7',completion_tokens:2},{prompt_tokens:1e12,completion_tokens:2}])(
  'leaves absent or malformed usage unavailable', async usage => {
    expect(await streamChat('openai','fixture','model',[],AbortSignal.timeout(1000),()=>{},
      async () => new Response('data: '+JSON.stringify({usage})+'\n\ndata: [DONE]\n\n'))).toBeNull();
});
