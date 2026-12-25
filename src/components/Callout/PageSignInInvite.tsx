import { useEffect, useRef } from 'preact/hooks'

import { useAddMenuControl } from '@/components/AddMenu/useAddMenuControl'
import { useEditMode } from '@/components/EditMode/useEditMode'
import type { Layout } from '@/layout/slots'
import { COPY } from '@/onboarding/copy'
import type { SaveResult } from '@/storage/writeQueue'
import { useOptionsPopover } from '@/widgetSystem/useOptionsPopover'

import { PageNews } from './PageNews'

type PageSignInInviteProps = {
  /** Whether edit mode is the person's own, and not the tour's or a walk's. */
  counts: boolean
  dismiss: (id: string) => void
  /** The saves of the Layout changes made on this page. */
  edits: { current: readonly Promise<SaveResult>[] }
  layout: Layout
  /** Edit mode was left with something changed, and saved. */
  onEdited: () => void
  /** Where this is in the tour, when it is the last stop of it: "4 of 4". */
  progress?: string
  ready: boolean
  signIn: () => void
}

/**
 * The same note as account news: the tour's last stop, and once after the person has edited their
 * Layout and pressed Done.
 */
export function PageSignInInvite({
  counts,
  dismiss,
  edits,
  layout,
  onEdited,
  progress,
  ready,
  signIn,
}: PageSignInInviteProps) {
  const { editing } = useEditMode()
  const adding = useAddMenuControl()
  const options = useOptionsPopover()

  // How many changes there were as edit mode began; null out of it, and in one the tour had a part in.
  const before = useRef<number | null>(null)
  const latest = useRef(onEdited)
  latest.current = onEdited
  useEffect(() => {
    if (editing) {
      before.current = counts ? edits.current.length : null
      return
    }
    if (before.current !== null) {
      // Done may be pressed before the last of them is stored.
      void Promise.all(edits.current.slice(before.current)).then((results) => {
        if (results.includes('saved')) latest.current()
      })
    }
    before.current = null
    // `counts` as it was when edit mode began.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, edits])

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
      progress={progress}
      signIn={signIn}
    />
  )
}
