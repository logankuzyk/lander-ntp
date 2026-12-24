import { createHmac } from 'node:crypto'
import { once } from 'node:events'
import { type IncomingMessage, request } from 'node:http'
import { expect, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'

import { fakeWebhookSecret } from '../server/src/config.js'
import { STRIPE_API_VERSION, type SubscriptionSnapshot } from '../server/src/stripeGateway.js'
import type { PlanId } from '../src/billing/shared/plans.js'
import type { Device, Server } from './devices.js'

// Stripe's side of paying, over `FakeStripeGateway`: a person's page there, and its events, which are
// signed as Stripe signs them and sent to the server over the network.

const DAY = 24 * 60 * 60_000
const PERIOD_DAYS: Record<PlanId, number> = { monthly: 30, yearly: 365 }
let made = 0

/** A moment some days from now. */
export const inDays = (days: number) => new Date(Date.now() + days * DAY)

type SendOptions = { id?: string; secret?: string }

/** Sends an event, and gives the status of the answer. It has more in it than anyone may log. */
export async function sendEvent(
  server: Server,
  type: string,
  object: object,
  { id = `evt_${(made += 1)}`, secret = fakeWebhookSecret }: SendOptions = {},
): Promise<number> {
  const body = JSON.stringify({
    api_version: STRIPE_API_VERSION,
    data: { object: { customer: 'cus_payer', customer_email: 'payer@example.com', ...object } },
    id,
    object: 'event',
    type,
  })
  const at = Math.floor(Date.now() / 1000)
  const signature = createHmac('sha256', secret).update(`${at}.${body}`).digest('hex')
  // Not with `fetch`, which a page has with the rules of a browser.
  const asked = request(`${server.url}/v1/stripe/webhook`, {
    headers: { 'stripe-signature': `t=${at},v1=${signature}` },
    method: 'POST',
  })
  asked.end(body)
  const [answer] = (await once(asked, 'response')) as [IncomingMessage]
  answer.resume()
  await once(answer, 'end')
  return answer.statusCode!
}

/**
 * Opens Checkout from a device, as the button does, and leaves it open. Gives what pays on that page
 * and has Stripe tell the server, and gives the subscription's id.
 */
export async function openCheckout(device: Device, plan: PlanId) {
  const { server } = device
  const tab = vi.spyOn(fakeBrowser.tabs, 'create')
  // The fake gives addresses that no browser opens, and the page opens only those of Stripe.
  const { stripe } = server
  vi.spyOn(stripe, 'createCheckoutSession').mockImplementationOnce(
    async (params, idempotencyKey) => {
      stripe.sessions.push({ idempotencyKey, params })
      return { url: 'https://checkout.stripe.com/c/pay' }
    },
  )
  const billing = device.openBilling()
  expect(await billing.startCheckout(plan)).toEqual({ ok: true })
  expect(tab).toHaveBeenLastCalledWith({ url: 'https://checkout.stripe.com/c/pay' })
  const session = stripe.sessions.at(-1)!
  return () => pay(server, plan, session)
}

/** Pays on Stripe's page: the one that was opened last, unless another is given. */
export async function pay(
  server: Server,
  plan: PlanId,
  { params } = server.stripe.sessions.at(-1)!,
): Promise<string> {
  const id = `sub_${(made += 1)}`
  server.stripe.subscriptions.set(id, {
    accountId: String(params.subscription_data!.metadata!.accountId),
    cancelsAt: null,
    closed: false,
    customerId: `cus_${made}`,
    endedAt: null,
    id,
    periodEnd: inDays(PERIOD_DAYS[plan]),
    priceId: params.line_items![0]!.price!,
    refund: null,
    status: 'active',
  })
  server.stripe.payments.set(`pi_${id}`, id)
  expect(await sendEvent(server, 'checkout.session.completed', { subscription: id })).toBe(200)
  return id
}

export const buy = async (device: Device, plan: PlanId = 'yearly') =>
  (await openCheckout(device, plan))()

/** Changes a subscription at Stripe, which then says so. */
export async function change(
  server: Server,
  id: string,
  changed: Partial<SubscriptionSnapshot>,
  type = 'customer.subscription.updated',
) {
  server.stripe.subscriptions.set(id, { ...server.stripe.subscriptions.get(id)!, ...changed })
  const isInvoice = type.startsWith('invoice.')
  const object = isInvoice ? { parent: { subscription_details: { subscription: id } } } : { id }
  expect(await sendEvent(server, type, object)).toBe(200)
}

/** Stripe gives up on it, or its period is over. */
export const end = (server: Server, id: string) =>
  change(
    server,
    id,
    { cancelsAt: null, closed: true, endedAt: new Date(), status: 'ended' },
    'customer.subscription.deleted',
  )

/** The owner refunds, in full, the payment for the period now paid for. */
export async function refund(server: Server, id: string) {
  const subscription = server.stripe.subscriptions.get(id)!
  server.stripe.subscriptions.set(id, { ...subscription, refund: { at: new Date() } })
  expect(await sendEvent(server, 'charge.refunded', { payment_intent: `pi_${id}` })).toBe(200)
}

/** The person's bank takes a payment back. */
export async function loseDispute(server: Server, id: string) {
  const dispute = `dp_${(made += 1)}`
  server.stripe.disputes.set(dispute, { lost: true, paymentId: `pi_${id}` })
  expect(await sendEvent(server, 'charge.dispute.closed', { id: dispute })).toBe(200)
}
