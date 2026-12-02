import { ArrowDown, ArrowUp, CornerDownLeft, Search, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

export interface Command {
  id: string;
  label: string;
  group: string;
  icon: ReactNode;
  run: () => void;
}

export function CommandMenu({ commands, close }: { commands: Command[]; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [activeId, setActiveId] = useState('');
  const filtered = commands.filter(command => {
    const target = (command.label + ' ' + command.group).toLowerCase();
    return query.trim().toLowerCase().split(/\s+/).every(term => target.includes(term));
  }).slice(0, 60);
  const active = Math.max(0, filtered.findIndex(command => command.id === activeId));

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    input.current?.focus();
    return () => { if (element?.open) element.close(); };
  }, []);

  useEffect(() => {
    const selected = dialog.current?.querySelector('[aria-selected="true"]');
    selected?.scrollIntoView({ block: 'nearest' });
  }, [active, activeId, query]);

  function invoke(command: Command) { close(); command.run(); }

  return <dialog className="command-dialog" ref={dialog} aria-label="Quick switch" onCancel={close}
    onClick={event => { if (event.target === event.currentTarget) close(); }}>
    <div className="command-inner">
      <div className="command-search">
        <Search size={19} />
        <input ref={input} role="combobox" aria-label="Search pages and files" aria-controls="command-results" aria-expanded="true"
          aria-activedescendant={filtered[active] ? 'command-option-' + active : undefined}
          placeholder="Search pages, actions, and files…" value={query} onChange={event => { setQuery(event.target.value); setActiveId(''); }}
          onKeyDown={event => {
            if (!filtered.length) return;
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              const delta = event.key === 'ArrowDown' ? 1 : -1;
              setActiveId(filtered[(active + delta + filtered.length) % filtered.length].id);
            }
            if (event.key === 'Enter') { event.preventDefault(); invoke(filtered[active]); }
          }} />
        <button className="icon" aria-label="Close quick switch" onClick={close}><X size={17} /></button>
      </div>
      <ul className="command-results" id="command-results" role="listbox" aria-label="Search results">
        {filtered.map((command, index) => <li id={'command-option-' + index} key={command.id} role="option"
          aria-selected={index === active} onPointerMove={() => setActiveId(command.id)}
          onPointerDown={event => event.preventDefault()} onClick={() => invoke(command)}>
          {command.icon}<span>{command.label}</span><small>{command.group}</small>
        </li>)}
      </ul>
      {!filtered.length && <p className="command-empty" role="status">No matching pages or files.</p>}
      <footer><span><ArrowUp size={13} /><ArrowDown size={13} /> Navigate</span><span><CornerDownLeft size={13} /> Open</span><span><kbd>Esc</kbd> Close</span></footer>
    </div>
  </dialog>;
}
