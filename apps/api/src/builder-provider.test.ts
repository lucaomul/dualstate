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
