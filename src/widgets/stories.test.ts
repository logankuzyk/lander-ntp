import { act, render } from '@testing-library/preact'
import { h } from 'preact'
import { describe, expect, it } from 'vitest'

import { WIDGETS } from '@/widgetSystem/registry'
import { hasSetup } from '@/widgetSystem/SetupButton'

import matrix, * as matrixStories from './Matrix.stories'

// Every Widget is drawn in Storybook in each state it can be in, at each size it can be: this
// fails for a Widget added later (in phase 3) until it has its stories, as Chromatic's review is
// only as good as what is on it. Stories are for looking, so the test reads their names and
// titles and nothing else.

type StoryModule = Record<string, unknown> & { default: { title: string } }

const modules = Object.values(import.meta.glob<StoryModule>('./*/*.stories.tsx', { eager: true }))

/** The names of the stories under a title, from every module that has it. */
const storiesTitled = (title: string) =>
  modules
    .filter((module) => module.default.title === title)
    .flatMap((module) => Object.keys(module).filter((name) => name !== 'default'))

/** The titles under a prefix, such as every kind of setup a Widget has. */
const titlesStarting = (prefix: string) => [
  ...new Set(
    modules.map((module) => module.default.title).filter((title) => title.startsWith(prefix)),
  ),
]

const SIZES = ['Smallest', 'Starting', 'Largest']

const drawn = Object.fromEntries(
  Object.entries(matrixStories).filter(([name]) => name !== 'default'),
)
type Drawn = { args: Parameters<typeof matrix.component>[0] }

describe('the Widget matrix', () => {
  const boxesOf = (story: unknown) => {
    const { container, unmount } = render(h(matrix.component, (story as Drawn).args))
    const boxes = [...container.querySelectorAll<HTMLElement>('.widget-box')].map(
      ({ dataset }) => ({ ...dataset }),
    )
    act(() => unmount())
    return boxes
  }

  it('has every Widget there is', () => {
    const types = new Set(Object.values(drawn).map((story) => boxesOf(story)[0]?.widget))
    expect([...types].sort()).toEqual(WIDGETS.map(({ type }) => type).sort())
  })

  it.each(Object.entries(drawn))('has %s at each size in each kind of Slot', (_name, story) => {
    const boxes = boxesOf(story)
    const cells = boxes.map(({ size, slot }) => `${size} ${slot}`)
    expect(cells).toEqual(
      ['top-left', 'top-centre', 'middle-centre', 'middle-right'].flatMap((slot) =>
        ['S', 'M', 'L'].map((size) => `${size} ${slot}`),
      ),
    )
  })
})

describe('the Widget stories', () => {
  it('cover every Widget there is', () => {
    expect(WIDGETS.length).toBeGreaterThan(0)
    expect(modules.length).toBeGreaterThan(0)
  })

  describe.each(
    // The Calendar's are under its own name, as its full one is only for where it could be confused.
    WIDGETS.map(
      (definition) =>
        [definition.name, definition.name.replace('Google ', ''), definition] as const,
    ),
  )('the %s', (name, group, definition) => {
    it('is ready at its smallest, its starting and its largest size', () => {
      expect(storiesTitled(`${group}/Ready`)).toEqual(expect.arrayContaining(SIZES))
    })

    // A Widget with nothing to load and nothing to set up has no other state to draw.
    const sourced = definition.source !== undefined
    const setups = (definition.needs ?? []).filter(hasSetup)

    it.runIf(sourced)('is loading, and failed, at each size', () => {
      expect(storiesTitled(`${group}/Loading`)).toEqual(expect.arrayContaining(SIZES))
      expect(storiesTitled(`${group}/Failed`)).toEqual(expect.arrayContaining(SIZES))
    })

    it.runIf(setups.length > 0)('is set up, at each size, for each need the button meets', () => {
      const titles = titlesStarting(`${group}/Setup/`)
      // One for each need with words and an action; the Weather also has its options open.
      expect(titles.length).toBeGreaterThanOrEqual(setups.length)
      const sized = titles.filter((title) =>
        SIZES.every((size) => storiesTitled(title).includes(size)),
      )
      expect(sized.length).toBeGreaterThanOrEqual(setups.length)
    })
  })

  it('has the Weather asked for each of its three needs, by name', () => {
    expect(titlesStarting('Weather/Setup/')).toEqual(
      expect.arrayContaining([
        'Weather/Setup/AllowLocation',
        'Weather/Setup/AllowSendingPlace',
        'Weather/Setup/ChoosePlace',
      ]),
    )
  })
})
