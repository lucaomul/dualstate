# Organization billing and preview entitlements

Billing starts disabled. Configure Stripe from a secrets store on the API. Supply all five settings in [.env.example](../.env.example). Define only approved recurring prices, plan labels and preview allowances. Stripe hosts checkout, pricing disclosure, payment details, cancellation and plan changes. DualState contains no prices or trial duration. A provider-reported active trial can qualify for the same preview allowance as an active subscription. Seat billing, trial eligibility campaigns and additional billable usage are separate work.

## Configure and verify in Stripe test mode

1. Configure the approved test-mode recurring Prices and their Customer Portal settings. Keep changes and cancellations on the Stripe-hosted portal. Allow the Stripe Customer, Checkout Session and Portal Session operations and read access to subscriptions for the server key.
2. Set `DUALSTATE_BILLING_PLANS` to an array of objects with `id`, `label`, `price` and `previewStarts`. Set `DUALSTATE_BILLING_UNSUBSCRIBED_PREVIEWS` explicitly. The workspace's separate live-start ceiling still applies when configured. Test and live modes must use separate billing databases. Keep `billing.sqlite` with the workspace backup.
3. Set `DUALSTATE_BILLING_RETURN_ORIGIN` to the intended HTTPS origin. A loopback HTTP origin is permitted with a test key. Register a Stripe event destination for the standard account at `POST /api/billing/stripe/webhook`, with subscription-created, updated and deleted events and the API version `2024-06-20`. Supply the destination's signing secret. Test-mode fixtures do not validate hosted event delivery.
4. Sign in as an organization owner and open **Team → Billing and usage**. Start checkout for a test Price and confirm the hosted amount before completing Stripe's test checkout. Verify subscription activation in the original organization's workspace. Other organizations should remain unaffected.
5. Exercise a duplicate event, an out-of-order event, cancellation at period end and actual termination. Verify the resulting allowance across two projects in the organization. Inspect access as an ordinary org member and as a separate user. Keep staging off real payment methods.

Webhooks verify raw bytes, the timestamp window and the event mode before reading provider state. A delivery is persisted once after reconciliation. Retries after transport failure remain possible. The service reads the authoritative customer subscriptions, binds them to the server-created customer, and checks the exact allowlisted Price before granting an entitlement. Ambiguous active subscriptions fall back to the configured unsubscribed allowance. The owner can refresh after a delayed event. Stripe object IDs and credentials are omitted from client responses.

## Client API

Base path `/api/organizations/:org/billing`. Requests use the existing authentication session. Nonmembers receive 404. Changes require the current organization owner.

| Method | Path suffix | Input and result |
| --- | --- | --- |
| GET | none | Returns `OrganizationBilling` with current observed state, configured plan choices, period/cancellation summary and metered preview starts. |
| POST | `/checkout` | `{plan, confirm: true}`. Returns a hosted checkout URL. Concurrent or repeated checkout creation is bounded by an organization reservation and a server-generated provider idempotency key. |
| POST | `/portal` | `{confirm: true}`. Returns the Stripe-hosted customer portal URL. |
| POST | `/refresh` | Reconciles the provider state for the linked customer. No billing change is made at Stripe. |

Entitlements govern new live browser dispatches. They do not cancel existing previews or affect source access, deterministic analysis or local validation. A failed runtime dispatch consumes a start once delegated to the worker. Requests refused before dispatch do not consume a start. Changes to checkout pricing only take effect in Stripe under approved operator settings.

Seat and Builder limits are opt-in. Set `seatsPerUnit` on an operator-configured price and `DUALSTATE_BILLING_UNSUBSCRIBED_SEATS` for fallback capacity. Seat capacity uses the verified Stripe item quantity. The owner occupies a seat. Invitation acceptance reserves a seat in the same transaction that consumes the invitation. Removing a member releases the seat. A downgrade reserves the first seat for the owner and keeps other seats active in admission order. Excess seats lose project and organization access until capacity returns. Membership records and team assignments are retained. The API returns both roster size and active seats.

Set `builderRequests` on a plan and `DUALSTATE_BILLING_UNSUBSCRIBED_BUILDER` for fallback. The per-organization daily count is checked and incremented in the same transaction as the Builder request. Empty limits and exhausted limits return 429 before provider dispatch. Personal account deletion does not change the aggregate organization counter. Existing per-user budgets and preview start allowances still apply. The billing response returns the reconciled entitlement version and available usage counts. Configure and verify real quantity changes in a Stripe test-mode portal before enabling commercial billing.
