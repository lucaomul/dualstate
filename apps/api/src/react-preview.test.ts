import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { createApi } from './server.ts';

it('discards late renderer output when the live state moves, while allowing explicit checkpoint replay', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ds-render-race-'));
  const token = 'fixture-local-administrator';
  const api = await createApi({ root, token, previewBroker: { port: 13131, token: 'r'.repeat(32) } });
  const headers = { authorization: 'Bearer ' + token };
  const rendered = () => Response.json({ entry: 'App.tsx', html: '<h1>Original revision</h1>' });
  try {
    const project = (await api.inject({ method: 'POST', url: '/api/projects', headers,
      payload: { name: 'Late render', files: [{ path: 'App.tsx', content: 'export default () => null;' }] } })).json();
    const base = '/api/projects/' + project.id + '/states';
    const state = (await api.inject({ method: 'POST', url: base, headers,
      payload: { name: 'Edit', owner: 'Cam' } })).json();
    const live = base + '/' + state.id;
    const historical = live + '/checkpoints/' + state.head + '/react-preview';
    const render = (url: string) => api.inject({ method: 'POST', url, headers, payload: { revision: state.head } });
    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(async () => {
      const edit = await api.inject({ method: 'PUT', url: live + '/file', headers,
        payload: { revision: state.head, path: 'App.tsx', content: 'export default () => 1;' } });
      expect(edit.statusCode, edit.body).toBe(200);
      return rendered();
    }).mockResolvedValueOnce(rendered());
    const late = await render(live + '/react-preview');
    expect(late.statusCode, late.body).toBe(409);
    expect((await api.inject({ url: historical + '?revision=' + state.head, headers })).statusCode).toBe(404);
    const replay = await render(historical);
    expect(replay.statusCode, replay.body).toBe(200);
    expect(replay.json()).toMatchObject({ revision: state.head, runtime: 'vite-react-ssr' });
  } finally { vi.restoreAllMocks(); await api.close(); await rm(root, { recursive: true, force: true }); }
});
