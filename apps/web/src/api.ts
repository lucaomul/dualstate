export async function api<T>(url: string, method = 'GET', body?: unknown): Promise<T> {
  const token = sessionStorage.getItem('dualstate-token');
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body !== undefined) headers['Content-Type'] = body instanceof Blob ? 'application/zip' : 'application/json';
  const response = await fetch('/api' + url, {
    method, headers, body: body === undefined ? undefined : body instanceof Blob ? body : JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.message ?? 'Request failed');
  return result;
}
