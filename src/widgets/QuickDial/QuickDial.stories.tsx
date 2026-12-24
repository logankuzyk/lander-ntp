import type { Meta, StoryObj } from '@storybook/preact-vite'

import { LARGE_SIZE, SMALL_SIZE } from '@/settings/widgetSize'
import { ICONS } from '@/test/seed'

import { withBox } from '../../../.storybook/withBox'
import { withPage } from '../../../.storybook/withPage'
import { QuickDial } from './QuickDial'

/** The page's box for a Quick dial, in the middle column. */
const BOX = { slot: 'bottom-centre', type: 'quick-dial' }
const SIDE = { ...BOX, slot: 'top-left' }

// In the middle column a tile with its label under it, and at the sides its icon with the label
// beside it. A row of them, and one that wraps, are in Slots. No story asks a site for its icon.
const meta = {
  args: {
    iconUrl: () => ICONS.iconblue,
    label: 'Example site',
    newTab: false,
    url: 'https://example.com',
  },
  component: QuickDial,
  decorators: [withBox, withPage],
  parameters: { box: BOX },
  title: 'Quick dial/Ready',
} satisfies Meta<typeof QuickDial>
export default meta

type Story = StoryObj<typeof meta>

export const Smallest: Story = { parameters: { box: { ...BOX, size: SMALL_SIZE } } }
export const Starting: Story = {}
export const Largest: Story = { parameters: { box: { ...BOX, size: LARGE_SIZE } } }

export const AtTheLeft: Story = { parameters: { box: SIDE } }
/** The icon is on the outside, so that those of a column line up. */
export const AtTheRight: Story = { parameters: { box: { ...SIDE, slot: 'top-right' } } }

/** The uploaded icon instead of the site's. */
export const Uploaded: Story = { args: { uploadedIcon: ICONS.iconpink } }

/** The label alone, its icon turned off. */
export const IconOff: Story = { args: { showIcon: false } }

/** Neither icon can be drawn: the site's first letter, on the chosen colour. */
export const Letter: Story = {
  args: { colour: '#e63946', iconUrl: () => 'data:image/gif;base64,not-base64' },
}
export const LetterAtTheLeft: Story = { args: Letter.args, parameters: { box: SIDE } }

/** A long label is cut short, in both looks. */
export const LongLabel: Story = { args: { label: 'A longer label, which is cut short' } }
export const LongLabelAtTheLeft: Story = { args: LongLabel.args, parameters: { box: SIDE } }

/** Without a label, the site's address. */
export const NoLabel: Story = { args: { label: '' } }
