import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'preact/hooks'

import { useAccount } from '@/account/account'
import config from '@/account/config'
import { PendingDevice } from '@/account/PendingDevice'
import { SignInForm } from '@/account/SignInForm'
import { type BillingError, type BillingResult, useBilling } from '@/billing'
import type { Billing } from '@/billing/context'
import { billingWords as w } from '@/billing/copy'
import type { PlanId } from '@/billing/shared/plans'

export type UpgradeReason = 'account' | 'calendar' | 'devices' | 'photos' | 'widgets'
type Request = { opener: Element | null; reason: UpgradeReason }
const OPEN = 'lander:upgrade'

/** Page-local only: the one dialog host decides whether the Offer allows opening. */
export function openUpgrade(reason: UpgradeReason) {
  document.dispatchEvent(
    new CustomEvent<Request>(OPEN, { detail: { opener: document.activeElement, reason } }),
  )
}

/** Mounted once beside the settings panel, never inside it. */
export function UpgradeDialog() {
  const billing = useBilling()
  const [request, setRequest] = useState<Request | null>(null)
  useLayoutEffect(() => {
    const open = (event: Event) => {
      if (billing.offer.upgrade)
        setRequest((current) => current ?? (event as CustomEvent<Request>).detail)
    }
    document.addEventListener(OPEN, open)
    return () => document.removeEventListener(OPEN, open)
  }, [billing.offer.upgrade])
  return request && <Dialog billing={billing} onClose={() => setRequest(null)} request={request} />
}

function Dialog({
  billing,
  onClose,
  request,
}: {
  billing: Billing
  onClose: () => void
  request: Request
}) {
  const account = useAccount()
  const statusId = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const [plan, setPlan] = useState<PlanId>('yearly')
  const [waiting, setWaiting] = useState(billing.checkout.waiting)
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  const alive = useRef(true)
  const [unchanged, setUnchanged] = useState(false)
  const [error, setError] = useState<BillingError | null>(null)
  const [already, setAlready] = useState(false)
  const unknown = account.status === 'signed-in' && billing.capabilities === null
  const done = billing.capabilities?.paid === true
  const isWaiting = waiting && account.status === 'signed-in'
  const status = done
    ? 'done'
    : already
      ? null
      : isWaiting
        ? 'waiting'
        : account.status === 'signed-out'
          ? 'signIn'
          : account.status === 'pending-device'
            ? 'error.pending-device'
            : unknown
              ? 'checking'
              : 'choose'
  useEffect(
    () => () => {
      alive.current = false
    },
    [],
  )
  // Nothing is offered until the plan is known, which it is not right after signing in.
  const isOver = billing.capabilities !== null && !billing.offer.upgrade && !done && !already
  useEffect(() => {
    if (isOver) onClose()
  }, [isOver, onClose])
  const watchCheckout = billing.checkout.watch
  useLayoutEffect(() => {
    if (waiting && !done && !already && account.status === 'signed-in') return watchCheckout()
  }, [waiting, done, already, account.status, watchCheckout])
  const run = useCallback(async (action: () => Promise<BillingResult>, success: () => void) => {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError(null)
    try {
      const result = await action()
      if (!alive.current) return
      if (result.ok) success()
      else {
        setError(result.error)
        if (result.error === 'already-subscribed') setAlready(true)
      }
    } catch {
      if (alive.current) setError('network')
    } finally {
      inFlight.current = false
      if (alive.current) setBusy(false)
    }
  }, [])
  useEffect(() => {
    if (unknown) void run(billing.refresh, () => {})
  }, [unknown, billing.refresh, run])
  useLayoutEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => {
      element?.close()
      if (request.opener instanceof HTMLElement && request.opener.isConnected)
        request.opener.focus()
      else document.querySelector<HTMLElement>('[data-callout-target="settings"]')?.focus()
    }
  }, [request])
  useLayoutEffect(() => {
    if (!dialog.current?.contains(document.activeElement)) dialog.current?.focus()
  })
  const keyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      onClose()
    } else if (event.key === 'Tab') {
      const controls = [
        ...(dialog.current?.querySelectorAll<HTMLElement>(
          'button:not(:disabled), a[href], input:not(:disabled)',
        ) ?? []),
      ]
      const first = controls[0]
      const last = controls.at(-1)
      if (
        event.shiftKey &&
        (document.activeElement === first || document.activeElement === dialog.current)
      ) {
        event.preventDefault()
        last?.focus()
      } else if (
        !event.shiftKey &&
        (document.activeElement === last || document.activeElement === dialog.current)
      ) {
        event.preventDefault()
        first?.focus()
      }
    }
  }
  return (
    <dialog
      aria-label={w('title')}
      aria-modal="true"
      class="welcome upgrade"
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onClose={onClose}
      onKeyDown={keyDown}
      ref={dialog}
      tabIndex={-1}
    >
      <h1>{w('title')}</h1>
      {!done && !already && !isWaiting && (
        <>
          <p>{w('intro')}</p>
          {/* With the choice of plans it would say each price twice. */}
          {status !== 'choose' && <p>{w('price')}</p>}
          <Benefits reason={request.reason} />
        </>
      )}
      <div aria-atomic="true" aria-live="polite" id={statusId} role="status">
        {status && <p>{w(status)}</p>}
        {isWaiting && !done && unchanged && <p>{w('unchanged')}</p>}
      </div>
      {done ? (
        <>
          <Benefits reason={request.reason} />
        </>
      ) : already ? (
        <>
          <p role="alert">{w('error.already-subscribed')}</p>
          <button
            aria-disabled={busy}
            class="settings__button"
            onClick={() => void run(billing.openPortal, () => {})}
            type="button"
          >
            {w('manage')}
          </button>
        </>
      ) : isWaiting ? (
        <>
          <button
            aria-disabled={busy}
            class="settings__button"
            onClick={() => void run(billing.refresh, () => setUnchanged(true))}
            type="button"
          >
            {w('check')}
          </button>
          <button
            aria-disabled={busy}
            class="settings__button"
            onClick={() => {
              setWaiting(false)
              setUnchanged(false)
            }}
            type="button"
          >
            {w('back')}
          </button>
        </>
      ) : (
        <>
          {account.status === 'signed-out' ? (
            <>
              <div class="account-settings">
                <SignInForm />
              </div>
            </>
          ) : account.status === 'pending-device' ? (
            <div class="account-settings">
              <p>{account.email}</p>
              <PendingDevice state={account} />
            </div>
          ) : unknown ? (
            <>
              <button
                aria-disabled={busy}
                class="settings__button"
                onClick={() => void run(billing.refresh, () => {})}
                type="button"
              >
                {w('retry')}
              </button>
            </>
          ) : (
            <>
              <fieldset aria-disabled={busy} aria-labelledby={statusId}>
                {(['yearly', 'monthly'] as const).map((id) => (
                  <label key={id}>
                    <input
                      checked={plan === id}
                      name="plan"
                      onChange={() => setPlan(id)}
                      type="radio"
                      value={id}
                    />
                    {w(id)}
                  </label>
                ))}
              </fieldset>
              <p>{w('tax')}</p>
              <p>{w('renews')}</p>
              <p>{w('seller')}</p>
              <p>{w('refund')}</p>
              <p>
                <a href={`${config.serverUrl}/terms`} rel="noreferrer" target="_blank">
                  {w('terms')}
                </a>
                {' · '}
                <a href={`${config.serverUrl}/pricing`} rel="noreferrer" target="_blank">
                  {w('pricing')}
                </a>
              </p>
              <button
                aria-disabled={busy}
                class="settings__button"
                onClick={() =>
                  void run(
                    () => billing.startCheckout(plan),
                    () => setWaiting(true),
                  )
                }
                type="button"
              >
                {w('continue')}
              </button>
            </>
          )}
        </>
      )}
      {!done && error && error !== 'already-subscribed' && (
        <p role="alert">{w(`error.${error}`)}</p>
      )}
      <button class="settings__button" onClick={onClose} type="button">
        {w('close')}
      </button>
    </dialog>
  )
}
function Benefits({ reason }: { reason: UpgradeReason }) {
  const benefits = ['photos', 'calendar', 'widgets', 'devices'] as const
  const ordered = [...benefits].sort((a, b) => (a === reason ? -1 : b === reason ? 1 : 0))
  return (
    <ul>
      {ordered.map((key) => (
        <li key={key}>{w(`benefit.${key}`)}</li>
      ))}
    </ul>
  )
}
