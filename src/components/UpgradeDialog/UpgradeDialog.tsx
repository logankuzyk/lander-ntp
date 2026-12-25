import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'preact/hooks'

import { useAccount } from '@/account/account'
import config from '@/account/config'
import { type BillingError, type BillingResult, useBilling } from '@/billing'
import type { Billing } from '@/billing/context'
import { billingWords as w } from '@/billing/copy'
import type { PlanId } from '@/billing/shared/plans'
import { Dialog } from '@/components/Dialog/Dialog'

export type UpgradeReason = 'account' | 'calendar' | 'devices' | 'photos' | 'widgets'
type Request = { reason: UpgradeReason }
const OPEN = 'lander:upgrade'

/** Page-local only: the one dialog host decides whether the Offer allows opening. */
export function openUpgrade(reason: UpgradeReason) {
  document.dispatchEvent(new CustomEvent<Request>(OPEN, { detail: { reason } }))
}

type UpgradeDialogProps = {
  /** Whether another dialog is up, or about to be. This one waits, and comes back after it. */
  blocked: boolean
  /** Opens signing in, for which this one makes way. */
  onSignIn: () => void
}

/** Mounted once beside the settings panel, never inside it. */
export function UpgradeDialog({ blocked, onSignIn }: UpgradeDialogProps) {
  const account = useAccount()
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
  // Whoever gave up signing in is not asked again.
  const isSignedIn = account.status === 'signed-in'
  const sentToSignIn = useRef(false)
  const madeWay = useRef(false)
  useLayoutEffect(() => {
    if (blocked) {
      madeWay.current = sentToSignIn.current
      return
    }
    if (madeWay.current && !isSignedIn) setRequest(null)
    sentToSignIn.current = madeWay.current = false
  }, [blocked, isSignedIn])
  if (!request || blocked) return null
  return (
    <Upgrade
      billing={billing}
      onClose={() => setRequest(null)}
      onSignIn={() => {
        sentToSignIn.current = true
        onSignIn()
      }}
      request={request}
    />
  )
}

function Upgrade({
  billing,
  onClose,
  onSignIn,
  request,
}: {
  billing: Billing
  onClose: () => void
  onSignIn: () => void
  request: Request
}) {
  const account = useAccount()
  const statusId = useId()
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
  const isChoosing = status === 'choose'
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
  return (
    <Dialog
      close={{ label: w('close'), onPress: onClose }}
      labelledBy={`${statusId}-title`}
      onEscape={onClose}
      returnTo={() => document.querySelector('[data-callout-target="settings"]')}
      step={status ?? 'already'}
    >
      <h2 data-dialog-focus={isChoosing ? undefined : true} id={`${statusId}-title`} tabIndex={-1}>
        {w('title')}
      </h2>
      <div class="upgrade">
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
              class="dialog__button"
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
              class="dialog__button"
              onClick={() => void run(billing.refresh, () => setUnchanged(true))}
              type="button"
            >
              {w('check')}
            </button>
            <button
              aria-disabled={busy}
              class="dialog__button"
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
            {account.status !== 'signed-in' ? (
              <button class="dialog__button" onClick={onSignIn} type="button">
                {w('signIn.button')}
              </button>
            ) : unknown ? (
              <>
                <button
                  aria-disabled={busy}
                  class="dialog__button"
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
                        data-dialog-focus={plan === id ? true : undefined}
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
                  class="dialog__button"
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
      </div>
    </Dialog>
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
