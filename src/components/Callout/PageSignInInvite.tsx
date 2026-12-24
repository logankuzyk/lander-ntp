import { useAddMenuControl } from '@/components/AddMenu/useAddMenuControl'
import { useEditMode } from '@/components/EditMode/useEditMode'
import type { Layout } from '@/layout/slots'
import { COPY } from '@/onboarding/copy'
import { useOptionsPopover } from '@/widgetSystem/useOptionsPopover'

import { PageNews } from './PageNews'

type PageSignInInviteProps = {
  dismiss: (id: string) => void
  layout: Layout
  ready: boolean
  signIn: () => void
}

/** The same note as account news, once the person's own change is finished. */
export function PageSignInInvite({ dismiss, layout, ready, signIn }: PageSignInInviteProps) {
  const { editing } = useEditMode()
  const adding = useAddMenuControl()
  const options = useOptionsPopover()
  const quiet = ready && !editing && !adding?.open && options.openId === null
  if (!quiet) return null
  return (
    <PageNews
      dismiss={dismiss}
      layout={layout}
      news={{
        actionLabel: COPY['sign-in'],
        body: COPY['news-accounts.body'],
        id: 'sign-in-invite',
        opens: 'sign-in',
        target: 'settings',
        title: COPY['sign-in-invite.title'],
      }}
      signIn={signIn}
    />
  )
}
