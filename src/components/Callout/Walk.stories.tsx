import type { Meta, StoryObj } from '@storybook/preact-vite'
import { useState } from 'preact/hooks'
import { expect, userEvent, within } from 'storybook/test'

import { AddMenuControlProvider, useAddMenuControl } from '@/components/AddMenu/useAddMenuControl'
import { EditModeProvider } from '@/components/EditMode/useEditMode'
import { PhotoInfo } from '@/components/PhotoInfo/PhotoInfo'
import type { Layout } from '@/layout/slots'
import { type PageCallout, type TourStop } from '@/onboarding/callouts'
import { COPY } from '@/onboarding/copy'
import { onboardingItem } from '@/onboarding/storage'
import { makePhoto } from '@/test/fixtures'

import { PageNews } from './PageNews'

const layout: Layout = { extra: {}, readOnly: false, widgets: [] }
const walk: readonly TourStop[] = [
  {
    body: COPY['tour-edit.body'],
    id: 'one',
    show: { adding: false, editing: false },
    target: 'edit',
    title: COPY['tour-edit.title'],
  },
  {
    body: COPY['tour-add.body'],
    id: 'two',
    show: { adding: true, editing: true },
    target: 'menu-item',
    title: COPY['tour-add.title'],
  },
  {
    body: COPY['news-photo-details.body'],
    id: 'three',
    show: { adding: false, editing: true, info: true },
    target: 'edit',
    title: COPY['news-photo-details.title'],
  },
]
const news: PageCallout = {
  actionLabel: COPY['news.show-me'],
  body: COPY['news-layout.body'],
  id: 'story-walk',
  target: 'edit',
  title: COPY['news-layout.title'],
  walk,
}

function WalkContent() {
  const menu = useAddMenuControl()
  const [details, setDetails] = useState(false)
  return (
    <EditModeProvider>
      <button data-callout-target="edit" data-edit-toggle type="button">
        Edit
      </button>
      {menu?.open && (
        <button data-callout-target="menu:clock" type="button">
          Clock
        </button>
      )}
      <PageNews
        closeInfo={() => setDetails(false)}
        dismiss={() => {}}
        layout={layout}
        news={news}
        openInfo={() => setDetails(true)}
      />
      {details && <PhotoInfo onClose={() => setDetails(false)} photo={makePhoto('walk')} quiet />}
    </EditModeProvider>
  )
}

function WalkPage() {
  return (
    <AddMenuControlProvider>
      <WalkContent />
    </AddMenuControlProvider>
  )
}

const meta = {
  component: WalkPage,
  title: 'Onboarding copy/Walk examples',
} satisfies Meta<typeof WalkPage>
export default meta
type Story = StoryObj<typeof meta>

const seed = async () => {
  await onboardingItem.setValue({ dismissed: [], welcomed: true })
}

export const FirstStop: Story = {
  beforeEach: seed,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: COPY['news.show-me'] }))
    await expect(await canvas.findByText(COPY['tour-edit.title'])).toBeInTheDocument()
  },
}

export const WithMenuOpen: Story = {
  beforeEach: seed,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: COPY['news.show-me'] }))
    await canvas.findByText(COPY['tour-edit.title'])
    await userEvent.click(canvas.getByRole('button', { name: COPY['tour.next'] }))
    await expect(await canvas.findByRole('button', { name: 'Clock' })).toBeInTheDocument()
  },
}

export const WithDetailsOpen: Story = {
  beforeEach: seed,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: COPY['news.show-me'] }))
    await canvas.findByText(COPY['tour-edit.title'])
    await userEvent.click(canvas.getByRole('button', { name: COPY['tour.next'] }))
    await canvas.findByText(COPY['tour-add.title'])
    await userEvent.click(canvas.getByRole('button', { name: COPY['tour.next'] }))
    await expect(await canvas.findByRole('dialog', { name: 'Photo details' })).toBeInTheDocument()
  },
}
