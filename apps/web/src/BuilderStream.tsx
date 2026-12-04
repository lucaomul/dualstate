import { useEffect, useState } from 'react';

/** A short-lived authenticated SSE connection. Polling the persisted thread covers interruption. */
export function BuilderStream({ endpoint, fallback }: { endpoint: string; fallback: string }) {
  const [live, setLive] = useState<string>();
  const [tool,setTool]=useState<string>();
  useEffect(() => {
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined,
      current = '';
    async function read() {
      const token = sessionStorage.getItem('dualstate-token');
      const response = await fetch('/api' + endpoint + '/live', {
        headers: token ? { Authorization: 'Bearer ' + token } : undefined,
        signal: abort.signal,
      });
      if (!response.ok || !response.body) return;
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += value;
          let end;
          while ((end = buffer.indexOf('\n\n')) !== -1) {
            const frame = buffer.slice(0, end);
            buffer = buffer.slice(end + 2);
            if (!frame.startsWith('data: ')) continue;
            const event = JSON.parse(frame.slice(6));
            if (typeof event.snapshot === 'string') current = event.snapshot;
            else if (typeof event.chunk === 'string') {current += event.chunk;setTool(undefined);}
            if(typeof event.tool?.name==='string'&&event.tool.name)setTool(event.tool.name);
            if (!timer)
              timer = setTimeout(() => {
                timer = undefined;
                setLive(current);
              }, 45);
          }
        }
      } finally {
        await reader.cancel().catch(() => undefined);
      }
    }
    void read().catch(() => undefined);
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [endpoint]);
  return <>{tool&&<p role="status">Requested read-only tool: {tool}</p>}<pre className="patch">{live!==undefined ? live : fallback}</pre></>;
}
