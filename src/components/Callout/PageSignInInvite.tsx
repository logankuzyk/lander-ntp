import { useAddMenuControl } from '@/components/AddMenu/useAddMenuControl'
import { useEditMode } from '@/components/EditMode/useEditMode'
import type { Layout } from '@/layout/slots'
import { COPY } from '@/onboarding/copy'
import { useInviteClaim } from '@/onboarding/useInviteClaim'
import { useOptionsPopover } from '@/widgetSystem/useOptionsPopover'

import { PageNews } from './PageNews'

type PageSignInInviteProps = {
  dismiss: (id: string) => void
  layout: Layout
  openSettings: () => void
  ready: boolean
}

/** The same note as account news, once the person's own change is finished. */
export function PageSignInInvite({ dismiss, layout, openSettings, ready }: PageSignInInviteProps) {
  const { editing } = useEditMode()
  const adding = useAddMenuControl()
  const options = useOptionsPopover()
  const quiet = ready && !editing && !adding?.open && options.openId === null
  const claimed = useInviteClaim(quiet)
  if (!quiet || !claimed) return null
  return (
    <PageNews
      dismiss={dismiss}
      layout={layout}
      news={{
        actionLabel: COPY['sign-in'],
        body: COPY['news-accounts.body'],
        id: 'sign-in-invite',
        opens: 'account',
        target: 'settings',
        title: COPY['sign-in-invite.title'],
      }}
      openSettings={openSettings}
    />
  )
}
