import type { ComponentChildren } from 'preact'
import { useRef, useState } from 'preact/hooks'

import { type BillingResult, useBilling } from '@/billing'
import { billingWords } from '@/billing/copy'
import type { Entitlement } from '@/billing/shared/entitlement'
import { openUpgrade } from '@/components/UpgradeDialog/UpgradeDialog'

const dateOf = (time: string) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: 'long' }).format(new Date(time))

/**
 * The account's plan. Nothing at all while it is not known, and for a free account that is offered
 * none: neither may learn here that there are plans.
 */
export function PlanRow() {
  const { entitlement, offer, openPortal, refresh } = useBilling()
  const [message, setMessage] = useState('')
  const isAsking = useRef(false)
  const latest = useRef(entitlement)
  latest.current = entitlement
  if (!entitlement || (entitlement.state === 'none' && !offer.upgrade)) return null

  const ask = async (work: () => Promise<BillingResult>, done: () => string) => {
    if (isAsking.current) return
    isAsking.current = true
    setMessage('')
    const result = await work()
    isAsking.current = false
    setMessage(result.ok ? done() : billingWords(`error.${result.error}`))
  }
  const check = () => {
    const before = JSON.stringify(entitlement)
    return ask(refresh, () =>
      JSON.stringify(latest.current) === before ? billingWords('plan.unchanged') : '',
    )
  }

  return (
    <div class="account-plan">
      <PlanWords entitlement={entitlement} />
      {offer.upgrade && (
        <button class="settings__button" onClick={() => openUpgrade('account')} type="button">
          {billingWords('upgrade')}
        </button>
      )}
      {offer.manage && (
        <button
          class="settings__button"
          onClick={() => void ask(openPortal, () => '')}
          type="button"
        >
          {billingWords('plan.manage')}
        </button>
      )}
      <button class="settings__link" onClick={() => void check()} type="button">
        {billingWords('plan.check')}
      </button>
      {/* Always there, so that a screen reader hears what is put in it. */}
      <p role="status">{message}</p>
    </div>
  )
}

function PlanWords({ entitlement }: { entitlement: Entitlement }): ComponentChildren {
  const { cancelsAt, endedAt, periodEnd, plan, state } = entitlement
  if (state === 'none' || !plan) return <p>{billingWords('plan.free')}</p>
  if (state === 'ended') {
    return (
      <>
        <p>{billingWords('plan.free')}</p>
        {endedAt && <p>{billingWords('plan.ended', { date: dateOf(endedAt) })}</p>}
        <p>{billingWords('plan.kept')}</p>
      </>
    )
  }
  return (
    <>
      <p>{billingWords(`plan.${plan}`)}</p>
      {state === 'past_due' ? (
        <p>{billingWords('plan.failed')}</p>
      ) : cancelsAt ? (
        <p>{billingWords('plan.cancels', { date: dateOf(cancelsAt) })}</p>
      ) : (
        periodEnd && <p>{billingWords('plan.renews', { date: dateOf(periodEnd) })}</p>
      )}
    </>
  )
}
