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
  let retry: ReturnType<typeof setTimeout>;
  async function connect() {
    try {
      const token = sessionStorage.getItem('dualstate-token');
      const response = await fetch('/api/events', {
        headers: token ? { Authorization: 'Bearer ' + token } : undefined,
        signal: lifetime.signal,
      });
      if (!response.ok || !response.body) return;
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
        if (frames.includes('data: workspace')) onChange();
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
