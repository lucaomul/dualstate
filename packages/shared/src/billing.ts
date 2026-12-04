export interface BillingPlan {
  id: string;
  label: string;
  previewStarts: number;
  seatsPerUnit?: number;
  builderRequests?: number;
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
  entitlementVersion?: number;
  seats?: { used: number; active: number; limit: number; quantity: number | null };
  builder?: { used: number; dailyLimit: number };
  usage: { previewStarts: number; dailyLimit: number } | null;
}
