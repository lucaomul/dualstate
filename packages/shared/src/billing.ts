export interface BillingPlan {
  id: string;
  label: string;
  previewStarts: number;
}

export interface OrganizationBilling {
  configured: boolean;
  status: 'none' | 'active' | 'trialing' | 'past_due' | 'unpaid' | 'canceled' | 'incomplete' | 'incomplete_expired' | 'paused' | 'unmapped';
  plan: string | null;
  plans: BillingPlan[];
  periodEnd: string | null;
  cancellationScheduled: boolean;
  checkoutPendingUntil: string | null;
  canCheckout: boolean;
  canManage: boolean;
  usage: { previewStarts: number; dailyLimit: number } | null;
}
