import type { StoryContext } from '@storybook/preact-vite'
import { render, screen } from '@testing-library/preact'
import { describe, expect, it } from 'vitest'

import { withBox } from './withBox'

const Story = () => <p>The story</p>

const boxOf = (parameters: Record<string, unknown>) => {
  render(<>{withBox(Story, { parameters } as StoryContext)}</>)
  return screen.getByText('The story').parentElement as HTMLElement
}

describe('withBox', () => {
  it("draws the story in the page's box, in the story's Slot and at its size", () => {
    const box = boxOf({ box: { size: 1.33, slot: 'top-right', type: 'weather' } })

    expect(box.classList.contains('widget-box')).toBe(true)
    expect(box.dataset).toMatchObject({ size: '1.33', slot: 'top-right', widget: 'weather' })
  })

  it('puts a story that does not say in the middle, at Medium', () => {
    expect(boxOf({}).dataset).toMatchObject({ size: '1', slot: 'middle-centre' })
  })
})
