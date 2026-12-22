import { h } from 'preact'

import { tidyUrl } from '@/quickDial/tidyUrl'
import { releaseIcon } from '@/quickDial/unusedIcons'
import { useIcon } from '@/quickDial/useIcon'
import type { WidgetDefinition, WidgetViewProps } from '@/widgetSystem/definition'
import type { Need } from '@/widgetSystem/needs'

import { QuickDial } from './QuickDial'

export type QuickDialOptions = {
  colour: string
  icon: string | null
  label: string
  newTab: boolean
  showIcon: boolean
  url: string
}

function QuickDialView({ options }: WidgetViewProps<QuickDialOptions>) {
  const uploadedIcon = useIcon(options.showIcon ? options.icon : null)
  return h(QuickDial, {
    colour: options.colour,
    isIconLoading: uploadedIcon === undefined,
    label: options.label,
    newTab: options.newTab,
    showIcon: options.showIcon,
    uploadedIcon,
    url: options.url,
  })
}

const site: Need<QuickDialOptions> = {
  action: { kind: 'option', option: 'url' },
  id: 'site',
  label: 'Choose a site',
  met: ({ url }) => tidyUrl(url) !== null,
}

const showsIcon = ({ showIcon }: Record<string, unknown>) => showIcon === true

export const quickDialDefinition: WidgetDefinition<QuickDialOptions> = {
  name: 'Quick dial',
  needs: [site],
  onDiscard: (options) => {
    if (typeof options.icon === 'string') void releaseIcon(options.icon).catch(() => {})
  },
  options: [
    { control: 'text', default: '', id: 'url', label: 'Site', placeholder: 'example.com' },
    { control: 'text', default: '', id: 'label', label: 'Label' },
    { control: 'switch', default: true, id: 'showIcon', label: 'Show icon' },
    { control: 'icon', default: null, id: 'icon', label: 'Icon', when: showsIcon },
    { control: 'colour', default: '#ffffff', id: 'colour', label: 'Icon colour', when: showsIcon },
    { control: 'switch', default: false, id: 'newTab', label: 'Open in a new tab' },
  ],
  sizes: { L: { h: 1, w: 1 }, M: { h: 1, w: 1 }, S: { h: 1, w: 1 } },
  summary: ({ label, url }) => {
    const address = tidyUrl(url)
    return label.trim() || (address ? new URL(address).hostname : undefined)
  },
  type: 'quick-dial',
  View: QuickDialView,
}
