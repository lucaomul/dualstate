import { ShieldCheck, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';

export function ConfirmDialog({ title, children, confirm, close, confirmDisabled, confirmLabel = 'Approve candidate' }: {
  title: string; children: ReactNode; confirm: () => void; close: () => void; confirmDisabled?: boolean; confirmLabel?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    cancel.current?.focus();
    return () => { if (element?.open) element.close(); };
  }, []);
  return <dialog className="confirm-dialog" ref={dialog} aria-labelledby="confirm-title" onCancel={close}>
    <header><span className="confirm-symbol"><ShieldCheck size={23} /></span><button aria-label="Close confirmation" className="icon" onClick={close}><X size={17} /></button></header>
    <h2 id="confirm-title">{title}</h2>
    <div className="confirm-body">{children}</div>
    <footer><button ref={cancel} onClick={close}>Cancel</button><button className="primary" disabled={confirmDisabled} onClick={confirm}>{confirmLabel}</button></footer>
  </dialog>;
}
