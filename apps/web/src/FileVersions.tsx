import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { SourceFile, StateHistory } from '../../../packages/shared/src/index';
import { api } from './api';

export function FileVersions({ url, path, head, prepare, close }: {
  url: string; path: string; head: string; prepare: (content: string) => void; close: () => void;
}) {
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState('');
  const query = '?path=' + encodeURIComponent(path);
  const history = useQuery({ queryKey: ['file-history', url, path, head, offset],
    queryFn: () => api<StateHistory>(url + '/history' + query + '&offset=' + offset) });
  const version = useQuery({ queryKey: ['file-version', url, path, selected], enabled: Boolean(selected),
    queryFn: () => api<SourceFile>(url + '/file-version' + query + '&revision=' + selected) });
  return <section className="form version-picker" aria-label="Restore a file version">
    <p>Stage an earlier version as a draft. Review its diff and impact before saving.</p>
    <label>File revision<select value={selected} onChange={event => setSelected(event.target.value)} disabled={history.isPending}>
      <option value="">{history.isPending ? 'Loading versions…' : 'Select a version'}</option>
      {history.data?.commits.map(commit => <option key={commit.revision} value={commit.revision}>
        {commit.revision.slice(0, 8)} · {commit.subject}
      </option>)}
    </select></label>
    {(offset > 0 || history.data?.next != null) && <div className="actions">
      {offset > 0 && <button onClick={() => { setSelected(''); setOffset(offset - 15); }}>Newer versions</button>}
      {history.data?.next != null && <button onClick={() => { setSelected(''); setOffset(history.data!.next!); }}>Older versions</button>}
    </div>}
    {(history.error || version.error) && <p className="notice error" role="alert">{(history.error || version.error)?.message}</p>}
    <div className="actions"><button disabled={!version.data} className="primary" onClick={() => {
      if (version.data) prepare(version.data.content);
    }}>Stage selected version</button><button onClick={close}>Close history</button></div>
  </section>;
}
