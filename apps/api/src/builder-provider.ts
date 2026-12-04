import type { ProviderTokenUsage } from '../../../packages/shared/src/builder.ts';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { InputError } from './git.ts';

export const providerNames = z.enum(['openai', 'openrouter', 'anthropic', 'gemini', 'xai']);
export type ProviderName = z.infer<typeof providerNames>;
const origins: Record<ProviderName, string> = {
  openai: 'https://api.openai.com/v1',
  openrouter: 'https://openrouter.ai/api/v1',
  anthropic: 'https://api.anthropic.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  xai: 'https://api.x.ai/v1',
};

export class KeyVault {
  private key: Buffer;
  constructor(encoded: string) {
    this.key = Buffer.from(encoded, 'base64');
    if (this.key.length !== 32 || this.key.toString('base64') !== encoded)
      throw new Error('Configure a base64-encoded 32-byte builder vault key');
  }
  seal(value: string, scope: string) {
    const iv = randomBytes(12),
      cipher = createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(Buffer.from(scope));
    const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
  }
  open(value: string, scope: string) {
    try {
      const bytes = Buffer.from(value, 'base64'),
        cipher = createDecipheriv('aes-256-gcm', this.key, bytes.subarray(0, 12));
      cipher.setAAD(Buffer.from(scope));
      cipher.setAuthTag(bytes.subarray(12, 28));
      return Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString('utf8');
    } catch {
      throw new InputError('Provider credential is unavailable. Reconnect your account.', 409);
    }
  }
}

export async function request(
  provider: ProviderName,
  path: string,
  key: string,
  signal: AbortSignal,
  body?: object,
  transport = fetch,
) {
  let response: Response;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (provider === 'gemini') headers['x-goog-api-key'] = key;
  else if (provider === 'anthropic') {
    headers['x-api-key'] = key;
    headers['anthropic-version'] = '2023-06-01';
  } else headers.Authorization = 'Bearer ' + key;
  try {
    response = await transport(origins[provider] + path, {
      method: body ? 'POST' : 'GET',
      headers,
      body: body && JSON.stringify(body),
      redirect: 'error',
      signal,
    });
  } catch {
    throw new InputError('Provider connection interrupted', 502);
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new InputError(
      'The provider rejected the request (HTTP ' + response.status + ').',
      response.status === 429 ? 429 : 502,
    );
  }
  return response;
}
export async function discoverModels(provider: ProviderName, key: string, transport = fetch) {
  const path =
    provider === 'gemini' ? '/models?pageSize=100' : provider === 'anthropic' ? '/models?limit=100' : '/models';
  const response = await request(provider, path, key, AbortSignal.timeout(10000), undefined, transport);
  if (provider === 'gemini') {
    const catalog = z
      .object({
        models: z.array(z.object({ name: z.string(), supportedGenerationMethods: z.array(z.string()) })).max(100),
      })
      .safeParse(await response.json());
    if (!catalog.success) throw new InputError('Unsupported provider model catalog', 502);
    return catalog.data.models
      .filter(
        (m) => m.supportedGenerationMethods.includes('generateContent') && /^models\/[a-zA-Z0-9._-]+$/.test(m.name),
      )
      .map((m) => m.name.slice(7))
      .sort();
  }
  const result = z
    .object({ data: z.array(z.object({ id: z.string().min(1).max(200) })).max(10000) })
    .safeParse(await response.json());
  if (!result.success) throw new InputError('Unsupported provider model catalog', 502);
  return [...new Set(result.data.data.map((m) => m.id))].sort();
}
export async function streamChat(
  provider: ProviderName,
  key: string,
  model: string,
  messages: { role: string; content: string }[],
  signal: AbortSignal,
  onText: (text: string) => void,
  transport = fetch,
) {
  let usage: ProviderTokenUsage | null = null;
  let anthropicInput: unknown;
  const count = z.number().int().min(0).max(1_000_000_000);
  function receipt(source: ProviderTokenUsage['source'], input: unknown, output: unknown) {
    const pair = z.tuple([count, count]).safeParse([input, output]);
    return pair.success ? { source, inputTokens: pair.data[0], outputTokens: pair.data[1] } : null;
  }
  const system = messages.find((m) => m.role === 'system')?.content;
  const conversation = messages.filter((m) => m.role === 'assistant' || m.role === 'user');
  let path = '/chat/completions',
    body: object = { model, messages, stream: true, stream_options: { include_usage: true },
      ...(provider === 'openai' ? { max_completion_tokens: 2048 } : { max_tokens: 2048 }) };
  if (provider === 'anthropic') {
    path = '/messages';
    body = { model, system, messages: conversation, stream: true, max_tokens: 2048 };
  } else if (provider === 'gemini') {
    if (!/^[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,199}$/.test(model)) throw new InputError('Choose a supported Gemini model');
    path = '/models/' + model + ':streamGenerateContent?alt=sse';
    body = {
      systemInstruction: { parts: [{ text: system }] },
      generationConfig: { maxOutputTokens: 2048 },
      contents: conversation.map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      })),
    };
  }
  const response = await request(provider, path, key, signal, body, transport);
  if (!response.body) throw new InputError('Provider stream unavailable', 502);
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = '',
    received = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) throw new InputError('Provider stream ended before completion', 502);
      received += value.length;
      if (received > 1024 * 1024) throw new InputError('Provider stream exceeds limit', 413);
      pending += value;
      let end;
      while ((end = pending.indexOf('\n')) !== -1) {
        const line = pending.slice(0, end).trimEnd();
        pending = pending.slice(end + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]' && (provider === 'openai' || provider === 'openrouter' || provider === 'xai')) return usage;
        const chunk = JSON.parse(data);
        const reason = chunk.choices?.[0]?.finish_reason;
        if (
          chunk.error ||
          (reason && reason !== 'stop')
        )
          throw new InputError('Provider could not complete this response', 502);
        if (provider === 'anthropic') {
          if (
            chunk.type === 'message_delta' &&
            chunk.delta?.stop_reason &&
            !['end_turn', 'stop_sequence'].includes(chunk.delta.stop_reason)
          )
            throw new InputError('Provider returned an incomplete response', 502);
          if (chunk.type === 'message_start') anthropicInput = chunk.message?.usage?.input_tokens;
          if (chunk.type === 'message_delta' && chunk.usage)
            usage = receipt('messages.usage', anthropicInput, chunk.usage.output_tokens);
          if (chunk.type === 'message_stop') return usage;
          if (
            chunk.type === 'content_block_delta' &&
            chunk.delta?.type === 'text_delta' &&
            typeof chunk.delta.text === 'string'
          )
            onText(chunk.delta.text);
          continue;
        }
        if (provider === 'gemini') {
          const choice = chunk.candidates?.[0];
          if (chunk.promptFeedback?.blockReason || (choice?.finishReason && choice.finishReason !== 'STOP'))
            throw new InputError('Provider returned an incomplete response', 502);
          for (const part of choice?.content?.parts ?? [])
            if (!part.thought && typeof part.text === 'string') onText(part.text);
          if (chunk.usageMetadata)
            usage = receipt('usageMetadata', chunk.usageMetadata.promptTokenCount, chunk.usageMetadata.candidatesTokenCount);
          if (choice?.finishReason === 'STOP') return usage;
          continue;
        }
        if (chunk.usage) usage = receipt('chat.completions.usage', chunk.usage.prompt_tokens, chunk.usage.completion_tokens);
        const delta = chunk.choices?.[0]?.delta?.content;
        if (typeof delta === 'string') onText(delta);
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}
