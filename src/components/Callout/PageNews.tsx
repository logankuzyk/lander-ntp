import { useState } from 'preact/hooks'

import { useEditMode } from '@/components/EditMode/useEditMode'
import { openUpgrade } from '@/components/UpgradeDialog/UpgradeDialog'
import type { Layout } from '@/layout/slots'
import type { PageCallout, SettingsStop } from '@/onboarding/callouts'
import { COPY } from '@/onboarding/copy'
import { findTarget } from '@/onboarding/target'

import { Callout } from './Callout'
import { PageTour } from './PageTour'

type PageNewsProps = {
  closeInfo?: () => void
  /** Records that this one has been seen (it only ever gains the id). */
  dismiss: (id: string) => void
  layout: Layout
  news: PageCallout
  onWalkChange?: (walking: boolean) => void
  openInfo?: () => void
  openSettings?: (
    section: SettingsStop['section'],
    tour: { before: number; stops: readonly SettingsStop[]; total: number },
  ) => void
  /** Where it is in a run of notes, for one that ends a tour. */
  progress?: string
  signIn?: () => void
}

/**
 * News about a thing on the page, drawn beside it. "Show me" starts its walk or, for a one-step
 * note, enters edit mode (`showMe`) or opens signing in (`opens`) as it dismisses the
 * note. It is drawn inside the edit mode provider, which is why `App` itself cannot draw it.
 */
export function PageNews({
  closeInfo,
  dismiss,
  layout,
  news,
  onWalkChange,
  openInfo,
  openSettings,
  progress,
  signIn,
}: PageNewsProps) {
  const { enter } = useEditMode()
  const [walking, setWalking] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const finish = () => {
    if (dismissed) return
    setDismissed(true)
    onWalkChange?.(false)
    dismiss(news.id)
  }
  // The note is about to go, with focus on one of its buttons: the keyboard carries on from what
  // it pointed at.
  const focusTarget = () => findTarget(news.target)?.focus()
  if (walking && news.walk) {
    return (
      <PageTour
        asks={false}
        closeInfo={closeInfo}
        layout={layout}
        onEnd={finish}
        onFinish={(plan) => {
          finish()
          const section = plan.settings[0]?.section
          if (section)
            openSettings?.(section, {
              before: plan.page.length,
              stops: plan.settings,
              total: plan.total,
            })
        }}
        openInfo={openInfo}
        stops={news.walk}
      />
    )
  }
  const action = news.walk
    ? {
        label: news.actionLabel ?? COPY['news.show-me'],
        onClick: () => {
          setWalking(true)
          onWalkChange?.(true)
        },
      }
    : news.showMe === 'edit'
      ? {
          label: COPY['news.show-me'],
          onClick: () => {
            dismiss(news.id)
            enter()
            // The note is about to go, with focus on its button; the page's own button reads Done
            // now, and is where the keyboard carries on.
            document.querySelector<HTMLElement>('[data-edit-toggle]')?.focus()
          },
        }
      : news.opens !== undefined
        ? {
            label: news.actionLabel ?? COPY['news.show-me'],
            onClick: () => {
              focusTarget()
              finish()
              if (news.opens === 'upgrade') openUpgrade('account')
              else signIn?.()
            },
          }
        : { label: COPY['news.got-it'], onClick: () => finish() }

  return (
    <Callout
      action={action}
      body={news.body}
      layout={layout}
      onDismiss={() => {
        focusTarget()
        finish()
      }}
      progress={progress}
      takesFocus={progress !== undefined}
      target={news.target}
      title={news.title}
    />
  )
}
