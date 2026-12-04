import { createServer, request as httpRequest } from 'node:http';
import type { IncomingHttpHeaders } from 'node:http';
import { request as httpsRequest } from 'node:https';

const hopHeaders = ['connection', 'keep-alive', 'proxy-connection', 'proxy-authenticate',
  'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'expect'];

function endToEnd(headers: IncomingHttpHeaders) {
  const remove = new Set([...hopHeaders, ...(headers.connection ?? '').split(',').map(value => value.trim().toLowerCase())]);
  return Object.fromEntries(Object.entries(headers).filter(([name]) =>
    !remove.has(name) && name !== 'host' && name !== 'forwarded' && !name.startsWith('x-forwarded-')));
}

/** Stateless edge. Every writable repository and durable queue stays with the single workspace writer. */
export function workspaceGateway(upstream: string) {
  const writer = new URL(upstream);
  if (!['http:', 'https:'].includes(writer.protocol) || writer.username || writer.password ||
      writer.pathname !== '/' || writer.search || writer.hash) throw new Error('Configure one absolute workspace writer origin');
  const request = writer.protocol === 'https:' ? httpsRequest : httpRequest;
  return createServer({ headersTimeout: 10_000, requestTimeout: 60_000, maxHeaderSize: 16_384 }, (incoming, outgoing) => {
    const target = incoming.url ?? '';
    if (!target.startsWith('/') || target.startsWith('//') || target.includes('\\')) {
      outgoing.writeHead(400).end();
      return;
    }
    const remote = request(writer, { path: target, method: incoming.method, headers: endToEnd(incoming.headers) });
    remote.setTimeout(75_000, () => remote.destroy());
    remote.on('response', response => {
      if (outgoing.destroyed) { response.destroy(); return; }
      outgoing.writeHead(response.statusCode ?? 502, endToEnd(response.headers));
      response.on('error', () => outgoing.destroy());
      response.pipe(outgoing);
    });
    remote.on('error', () => {
      if (outgoing.headersSent) outgoing.destroy();
      else outgoing.writeHead(502, { 'content-type': 'application/json', 'cache-control': 'no-store' })
        .end(JSON.stringify({ error: 'Workspace writer unavailable' }));
    });
    outgoing.on('close', () => remote.destroy());
    incoming.on('error', () => remote.destroy());
    incoming.pipe(remote);
  });
}
