const prefix = 'DUALSTATE_TEST ';
const limit = 64 * 1024;
const labels = new Set(['passed', 'failed', 'skipped']);

export function testOutput() {
  let chunks = [], bytes = 0, overflow = false;
  return {
    add(chunk) {
      const room = limit - bytes;
      if (chunk.length > room) overflow = true;
      if (room > 0) chunks.push(chunk.subarray(0, room));
      bytes += Math.min(room, chunk.length);
    },
    finish(outcome) {
      const text = Buffer.concat(chunks).toString('utf8');
      chunks = [];
      const lines = text.split('\n');
      lines.pop(); // A partial frame can never become evidence.
      const tests = [];
      let framework, output = '', ended = false, truncated = overflow;
      for (const line of lines) {
        if (!line.startsWith(prefix)) continue;
        let item;
        try { item = JSON.parse(line.slice(prefix.length)); } catch { truncated = true; continue; }
        if (item?.kind === 'framework' && ['node', 'vitest'].includes(item.name)) framework = item.name;
        if (item?.kind === 'end') ended = true;
        if (item?.kind === 'output' && typeof item.text === 'string') {
          if (output.length + item.text.length > 4096) truncated = true;
          output = (output + item.text).slice(0, 4096);
        }
        if (item?.kind !== 'test') continue;
        if (tests.length >= 100 || typeof item.file !== 'string' || typeof item.name !== 'string' ||
          item.file.length > 240 || item.file.split('/').some(part => !part || part === '.' || part === '..' || /^\.git$/i.test(part) || /[<>:"|?*\\\p{Cc}]/u.test(part) || /[. ]$/.test(part)) || !item.name.trim() || !labels.has(item.status) ||
          !Number.isInteger(item.line) || item.line < 0 || item.line > 1_000_000 ||
          !Number.isInteger(item.durationMs) || item.durationMs < 0 || item.durationMs > 300_000) {
          truncated = true;
          continue;
        }
        const suites = Array.isArray(item.suites) ? item.suites.slice(0, 8).map(name => String(name).slice(0, 120)) : undefined;
        tests.push({ ...(suites?.length && { suites }), file: item.file, name: item.name.slice(0, 180), line: item.line, status: item.status,
          durationMs: item.durationMs, ...(typeof item.error === 'string' && { error: item.error.slice(0, 480) }) });
      }
      if (!ended && !tests.length && !output) return undefined;
      return { complete: ended && !truncated && (outcome === 'passed' || outcome === 'test'), tests, output, ...(framework && { framework }) };
    },
  };
}
