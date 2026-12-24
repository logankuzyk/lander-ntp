import { expect, it, vi } from 'vitest'

import { BillingClient } from '../src/billing/client.js'
import type { SyncRecord } from '../src/sync/state.js'
import { makeDevice, makeServer } from './devices.js'

it('a grant reaches a second device through sync, and a 304 hides nothing', async () => {
  const server = await makeServer({ billing: true })
  const first = makeDevice(server)
  const second = makeDevice(server)
  await first.signIn()
  await second.signIn()
  const before = await second.storage.getItem<SyncRecord>('local:sync')
  server.entitlements.grantComplimentary(server.accountId(), 'Billing integration fixture')
  server.entitlements.markPreview(server.accountId())
  await first.view()
  await second.view()
  const kept = await second.storage.getItem('local:entitlement')
  expect(kept).toMatchObject({
    entitlement: { plan: 'complimentary', state: 'active' },
    preview: true,
  })
  const after = await second.storage.getItem<SyncRecord>('local:sync')
  expect(after?.tag).not.toBe(before?.tag)
  const session = await second.account.session()
  const unchanged = await second.account.send(session?.token, '/v1/sync', {
    headers: { 'if-none-match': `"${after?.tag}"` },
  })
  expect(unchanged.status).toBe(304)
  await second.view()
  expect(await second.storage.getItem('local:entitlement')).toEqual(kept)
  expect(await second.page()).toEqual({})
})

it('recovers after an update kept a current tag without its entitlement', async () => {
  const server = await makeServer({ billing: true })
  const device = makeDevice(server)
  await device.signIn()
  server.entitlements.grantComplimentary(server.accountId())
  await device.view()
  const record = await device.storage.getItem<SyncRecord>('local:sync')
  await device.storage.setItem('local:entitlement', null)
  await device.view()
  expect(await device.storage.getItem('local:entitlement')).toMatchObject({
    entitlement: { state: 'active' },
  })
  expect((await device.storage.getItem<SyncRecord>('local:sync'))?.tag).toBe(record?.tag)
})

it('posts to the real billing routes backed only by FakeStripeGateway', async () => {
  const server = await makeServer({ billing: true })
  const device = makeDevice(server)
  await device.signIn()
  server.entitlements.markPreview(server.accountId())
  const billing = new BillingClient({ account: device.account, storage: device.storage })
  // FakeStripeGateway intentionally returns .invalid addresses. The client must reject them too.
  expect(await billing.startCheckout('yearly')).toEqual({ error: 'unavailable', ok: false })
  expect(server.stripe.sessions).toHaveLength(1)
  expect(server.stripe.sessions[0]?.params).toMatchObject({
    client_reference_id: server.accountId(),
  })
  expect(await billing.openPortal()).toEqual({ error: 'no-billing-profile', ok: false })
  const refresh = vi.spyOn(device.account, 'send')
  await billing.refresh()
  expect(refresh).toHaveBeenCalledWith(expect.any(String), '/v1/me')
  expect(billing.state.preview).toBe(true)
})
