export async function api<T>(url: string, method = 'GET', body?: unknown): Promise<T> {
  const token = sessionStorage.getItem('dualstate-token');
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body !== undefined) headers['Content-Type'] = body instanceof Blob ? 'application/zip' : 'application/json';
  const response = await fetch('/api' + url, {
    method, headers, body: body === undefined ? undefined : body instanceof Blob ? body : JSON.stringify(body),
  });
  if (response.status === 204) return undefined as T;
  const result = await response.json();
  if (!response.ok) throw new Error(result.message ?? 'Request failed');
  return result;
}

export function subscribeToWorkspace(onChange: () => void, status: (state: 'connecting' | 'live' | 'polling') => void) {
  const lifetime = new AbortController();
  status('connecting');
  let cursor: number | undefined;
  let lineage: string | null = null;
  let credential: string | null = null;
  let retry: ReturnType<typeof setTimeout>;
  async function connect() {
    try {
      const token = sessionStorage.getItem('dualstate-token');
      if (token !== credential) {
        cursor = undefined;
        lineage = null;
        credential = token;
      }
      const response = await fetch('/api/events', {
        headers: {
          ...(token && { Authorization: 'Bearer ' + token }),
          ...(cursor !== undefined && { 'Last-Event-ID': String(cursor) }),
          ...(lineage && { 'x-dualstate-event-lineage': lineage }),
        },
        signal: lifetime.signal,
      });
      if (!response.ok || !response.body) return;
      const responseLineage = response.headers.get('x-dualstate-event-lineage');
      if (lineage !== responseLineage) cursor = undefined;
      lineage = responseLineage;
      status('live');
      onChange();
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let pending = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        pending += value;
        const frames = pending.split('\n\n');
        pending = frames.pop() ?? '';
        let changed = false;
        for (const frame of frames) {
          const id = /^id: (\d+)$/m.exec(frame);
          if (id && frame.includes('event: checkpoint')) { cursor = Number(id[1]); continue; }
          if (!frame.split('\n').includes('data: workspace')) continue;
          if (!id) { changed = true; continue; }
          const seq = Number(id[1]);
          if (frame.includes('event: reset') || cursor === undefined || seq > cursor) {
            cursor = seq;
            changed = true;
          }
        }
        if (changed) onChange();
      }
    } catch {
      // Periodic queries cover proxies and browsers where streaming is unavailable.
    } finally {
      if (!lifetime.signal.aborted) {
        status('polling');
        retry = setTimeout(() => void connect(), 5_000);
      }
    }
  }
  void connect();
  return () => { lifetime.abort(); clearTimeout(retry); };
}
