import type { Meta, StoryObj } from '@storybook/preact-vite'
import { expect, userEvent, within } from 'storybook/test'

import { iconItem } from '@/quickDial/iconStorage'
import { ICONS } from '@/test/seed'
import { OptionsForm } from '@/widgetSystem/OptionsForm'

import { withPage } from '../../../.storybook/withPage'
import { withPanel } from '../../../.storybook/withPanel'
import { quickDialDefinition } from './definition'

function Form({ icon = null, showIcon = true }: { icon?: string | null; showIcon?: boolean }) {
  return (
    <OptionsForm
      definition={quickDialDefinition}
      iconUrl={() => ICONS.iconblue}
      onChange={() => {}}
      onPageValueChange={() => {}}
      options={{
        colour: '#f2e8cf',
        icon,
        label: 'Example',
        newTab: false,
        showIcon,
        url: 'example.com',
      }}
      page={{ hour12: false }}
    />
  )
}

const meta = {
  component: Form,
  decorators: [withPanel, withPage],
  title: 'OptionsPopover/QuickDial',
} satisfies Meta<typeof Form>
export default meta

type Story = StoryObj<typeof meta>

/** The site's own icon, with the pencil that is over it for a pointer or a key. */
export const SiteIcon: Story = {
  play: async ({ canvasElement }) => {
    const pencil = within(canvasElement).getByRole('button', { name: 'Change icon' })
    pencil.focus()
    await expect(pencil).toHaveFocus()
  },
}

/** An uploaded icon, which can be changed or taken away again. */
export const Uploaded: Story = {
  args: { icon: 'abcdefgh' },
  beforeEach: async () => {
    await iconItem('abcdefgh').setValue({ data: ICONS.iconpink, v: 1 })
  },
}

/** A picture just chosen, made small: it is only kept once "Use this icon" is pressed. */
export const Chosen: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const picture = await (await fetch(ICONS.icongold)).blob()
    await userEvent.upload(
      canvas.getByLabelText('Choose an icon image'),
      new File([picture], 'icon.png', { type: 'image/png' }),
    )
    await expect(await canvas.findByRole('button', { name: 'Use this icon' })).toBeTruthy()
  },
}

/** With the icon off there is nothing to choose about it. */
export const IconOff: Story = { args: { showIcon: false } }
