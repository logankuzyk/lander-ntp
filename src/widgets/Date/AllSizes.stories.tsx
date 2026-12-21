import type { Meta, StoryObj } from '@storybook/preact-vite'

import { withPage } from '../../../.storybook/withPage'
import { Date } from './Date'

const layouts = [
  {
    cells: [
      { h: 2, w: 2 },
      { h: 2, w: 4 },
      { h: 4, w: 4 },
    ],
    label: 'One line',
    options: { format: 'long' as const, monthGrid: true, showYear: true },
  },
  {
    cells: [
      { h: 2, w: 2 },
      { h: 2, w: 4 },
      { h: 4, w: 4 },
    ],
    label: 'Week strip',
    options: { format: 'long' as const, monthGrid: true, showYear: false },
  },
  {
    cells: [
      { h: 2, w: 2 },
      { h: 2, w: 4 },
      { h: 4, w: 4 },
    ],
    label: 'Month grid',
    options: { format: 'long' as const, monthGrid: true, showYear: true },
  },
  {
    cells: [
      { h: 2, w: 2 },
      { h: 2, w: 4 },
      { h: 4, w: 4 },
    ],
    label: 'Day card',
    options: { format: 'long' as const, monthGrid: false, showYear: true },
  },
]

function SizesStack() {
  return (
    <div style={{ alignSelf: 'start', display: 'grid', gap: '1rem', padding: '1rem' }}>
      {layouts.map(({ cells, label, options }) => (
        <section key={label}>
          <p style={{ fontSize: '0.75rem', margin: '0 0 0.5rem', opacity: 0.7 }}>{label}</p>
          <div style={{ alignItems: 'center', display: 'flex', gap: '1rem' }}>
            {cells.map(({ h, w }, index) => (
              <div key={`${w}x${h}`}>
                <p style={{ fontSize: '0.65rem', margin: '0 0 0.25rem', opacity: 0.7 }}>
                  {['S', 'M', 'L'][index]} · {w} by {h}
                </p>
                <div
                  class="widget-box"
                  style={{
                    height: `calc(${h} * (100vh - 88px) / 8)`,
                    outline: '1px dashed rgb(255 255 255 / 50%)',
                    width: `calc(${w} * (100vw - 40px) / 12)`,
                  }}
                >
                  <Date cells={{ h, w }} {...options} weekNumbers={false} weekStartsOn="monday" />
                </div>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}

const meta = {
  component: SizesStack,
  decorators: [withPage],
  title: 'Date',
} satisfies Meta<typeof SizesStack>
export default meta
type Story = StoryObj<typeof meta>
export const AllSizes: Story = {}
