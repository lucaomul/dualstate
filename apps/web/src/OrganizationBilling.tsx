import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { OrganizationBilling as Billing } from '../../../packages/shared/src/billing';
import { api } from './api';

const labels: Record<Billing['status'], string> = {
  none: 'No subscription', active: 'Active', trialing: 'Trial', past_due: 'Payment past due', unpaid: 'Unpaid',
  canceled: 'Cancelled', incomplete: 'Payment incomplete', incomplete_expired: 'Checkout expired', paused: 'Paused',
  unmapped: 'Subscription needs operator review',
};

export function OrganizationBilling({ endpoint, actor }: { endpoint: string; actor: string }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const query = useQuery({ queryKey: ['billing', endpoint, actor], queryFn: () => api<Billing>(endpoint),
    enabled: open, refetchOnWindowFocus: true, refetchInterval: open ? 15_000 : false });
  const billing = query.error ? undefined : query.data;
  async function act(work: () => Promise<unknown>) {
    setError('');
    setBusy(true);
    try { await work(); } catch (issue) { setError((issue as Error).message); } finally { setBusy(false); }
  }
  async function navigate(path: string, fields: object) {
    const { url } = await api<{ url: string }>(endpoint + path, 'POST', { ...fields, confirm: true });
    window.location.assign(url);
  }
  return <section className="panel"><details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Billing and usage</summary>
    {open && <div className="stack">
      {query.isPending && <p role="status">Loading billing…</p>}
      {(query.error || error) && <p role="alert">{query.error?.message ?? error}</p>}
      {billing && !billing.configured && <p>Billing is unavailable for this workspace.</p>}
      {billing?.configured && <>
        <p><strong>{labels[billing.status]}</strong>{billing.plan && ' · ' + (billing.plans.find(plan => plan.id === billing.plan)?.label ?? billing.plan)}</p>
        {billing.periodEnd && <p>{billing.cancellationScheduled ? 'Scheduled to end on ' : 'Current period ends on '}
          <time dateTime={billing.periodEnd}>{new Date(billing.periodEnd).toLocaleDateString()}</time></p>}
                {billing.seats && <p>Organization seats · {billing.seats.used} of {billing.seats.limit}
          {billing.seats.used > billing.seats.limit && ' · Excess seats are inactive. Increase capacity or remove members to admit others'}</p>}
        {billing.builder && <p>Builder requests today · {billing.builder.used} of {billing.builder.dailyLimit} · Resets at 00:00 UTC</p>}
        {billing.usage && <p>Interactive preview starts today · {billing.usage.previewStarts} of {billing.usage.dailyLimit} · Resets at 00:00 UTC</p>}
        {billing.checkoutPendingUntil && <p>A checkout is open until {new Date(billing.checkoutPendingUntil).toLocaleString()}.</p>}
        {billing.canCheckout && <form className="actions" onSubmit={event => {
          event.preventDefault();
          const plan = String(new FormData(event.currentTarget).get('plan'));
          void act(() => navigate('/checkout', { plan }));
        }}>
          <label>Subscription plan<select name="plan" required>
            {billing.plans.map(plan => <option key={plan.id} value={plan.id}>{plan.label}</option>)}
          </select></label>
          <button disabled={busy}>Continue to Stripe checkout</button>
        </form>}
        {billing.canManage && <div className="actions">
          <button disabled={busy} onClick={() => void act(() => navigate('/portal', {}))}>Manage subscription on Stripe</button>
          <button disabled={busy} onClick={() => void act(async () => {
            await api(endpoint + '/refresh', 'POST');
            await query.refetch();
          })}>Refresh billing status</button>
        </div>}
      </>}
    </div>}
  </details></section>;
}
