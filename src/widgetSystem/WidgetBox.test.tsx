import { act, render } from '@testing-library/preact'
import { describe, expect, it, vi } from 'vitest'

import { EXAMPLE_SIZES } from '@/test/fixtures'
import { clockDefinition } from '@/widgets/Clock/definition'

import type { WidgetDefinition, WidgetViewProps } from './definition'
import type { Need } from './needs'
import type { Query, Reading, Source } from './source'
import { WidgetBox } from './WidgetBox'

const time = (container: ParentNode) => container.querySelector('.clock__time')?.textContent

/** The box a Widget sits in: the one element WidgetBox adds, which holds what the Widget draws. */
const box = (container: ParentNode) => {
  const found = container.querySelector('.widget-box')
  if (!found) throw new Error('no box was drawn')
  return found
}

describe('WidgetBox', () => {
  it('tells the View its Slot and its size', () => {
    const received: unknown[] = []
    const definition: WidgetDefinition<Record<string, never>> = {
      name: 'Example',
      options: [],
      sizes: EXAMPLE_SIZES,
      type: 'example',
      View: ({ size, slot }) => {
        received.push({ size, slot })
        return <p />
      },
    }

    render(
      <WidgetBox
        definition={definition}
        options={{}}
        page={{ hour12: false }}
        size="L"
        slot="top-right"
      />,
    )

    expect(received).toEqual([{ size: 'L', slot: 'top-right' }])
  })

  it("draws the Widget's View with its options and the page's values", () => {
    const { container } = render(
      <WidgetBox
        definition={clockDefinition}
        options={{ showDate: true, showSeconds: true }}
        page={{ hour12: true }}
        slot="middle-centre"
      />,
    )
    expect(time(container)).toMatch(/^\d{1,2}:\d{2}:\d{2}$/)
    expect(container.querySelector('.clock__date')).not.toBeNull()
  })

  it('follows the page value for 12/24-hour time', () => {
    // Local time, so the assertions don't depend on the machine's timezone.
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 8, 11, 21, 5, 9))
    try {
      const twelve = render(
        <WidgetBox
          definition={clockDefinition}
          options={{}}
          page={{ hour12: true }}
          slot="middle-centre"
        />,
      )
      expect(time(twelve.container)).toBe('9:05')
      const twentyFour = render(
        <WidgetBox
          definition={clockDefinition}
          options={{}}
          page={{ hour12: false }}
          slot="middle-centre"
        />,
      )
      expect(time(twentyFour.container)).toBe('21:05')
    } finally {
      vi.useRealTimers()
    }
  })

  it('adds one element, the box, and the Widget is its only child', () => {
    const { container } = render(
      <WidgetBox
        definition={clockDefinition}
        options={{}}
        page={{ hour12: false }}
        slot="middle-centre"
      />,
    )
    expect(container.children).toHaveLength(1)
    expect(container.firstElementChild).toBe(box(container))
    expect(box(container).children).toHaveLength(1)
    expect(box(container).firstElementChild?.classList.contains('clock')).toBe(true)
  })

  it('says its Slot and its size, Medium unless it is given one, for the styles', () => {
    const { container, rerender } = render(
      <WidgetBox
        definition={clockDefinition}
        options={{}}
        page={{ hour12: false }}
        slot="bottom-left"
      />,
    )
    const drawn = box(container) as HTMLElement
    expect(drawn.dataset).toMatchObject({ size: 'M', slot: 'bottom-left' })
    expect(drawn.style.getPropertyValue('--widget-size')).toBe('1')

    rerender(
      <WidgetBox
        definition={clockDefinition}
        options={{}}
        page={{ hour12: false }}
        size="S"
        slot="bottom-left"
      />,
    )
    expect(drawn.style.getPropertyValue('--widget-size')).toBe('0.75')
  })

  it('is named for the Widget it holds, so a page and a test can tell the boxes apart', () => {
    const { container } = render(
      <WidgetBox
        definition={clockDefinition}
        options={{}}
        page={{ hour12: false }}
        slot="middle-centre"
      />,
    )
    expect(box(container).getAttribute('data-widget')).toBe('clock')
  })

  it('stays when its needs are unmet or the source has no reading: the box is the place, empty', () => {
    const waiting: WidgetDefinition<{ on: boolean }> = {
      name: 'Example',
      needs: [{ id: 'a', met: () => false }],
      options: [{ control: 'switch', default: false, id: 'on', label: 'On' }],
      sizes: EXAMPLE_SIZES,
      type: 'example',
      View: () => <p class="example" />,
    }
    const { container } = render(
      <WidgetBox definition={waiting} options={{}} page={{ hour12: false }} slot="middle-centre" />,
    )
    expect(box(container).children).toHaveLength(0)
  })

  it('reads the options through the definition: a missing one is its default, a bad one costs the Widget its options', () => {
    const seen: unknown[] = []
    const example: WidgetDefinition<{ flag: boolean; other: boolean }> = {
      name: 'Example',
      options: [
        { control: 'switch', default: true, id: 'flag', label: 'Flag' },
        { control: 'switch', default: false, id: 'other', label: 'Other' },
      ],
      sizes: EXAMPLE_SIZES,
      type: 'example',
      View: ({ options }) => {
        seen.push(options)
        return null
      },
    }

    render(
      <WidgetBox
        definition={example}
        options={{ other: true }}
        page={{ hour12: false }}
        slot="middle-centre"
      />,
    )
    render(
      <WidgetBox
        definition={example}
        options={{ flag: false, other: 'nope' }}
        page={{ hour12: false }}
        slot="middle-centre"
      />,
    )

    expect(seen).toEqual([
      { flag: true, other: true },
      { flag: true, other: false },
    ])
  })
})

/** Runs `give`, then lets every promise it set going finish, inside `act`. */
const settle = (give: () => void) =>
  act(async () => {
    give()
    await new Promise((resolve) => setTimeout(resolve, 0))
  })

describe('WidgetBox with needs', () => {
  type Options = { on: boolean }

  /** A Widget made up here: it draws its name, and needs whatever the test gives it. */
  const example = (needs?: readonly Need<Options>[]): WidgetDefinition<Options> => ({
    name: 'Example',
    needs,
    options: [{ control: 'switch', default: false, id: 'on', label: 'On' }],
    sizes: EXAMPLE_SIZES,
    type: 'example',
    View: ({ options }) => <p class="example">{options.on ? 'on' : 'off'}</p>,
  })
  const page = { hour12: false }

  it('draws the View in its first render when every need is met at once', () => {
    const { container } = render(
      <WidgetBox
        definition={example([{ id: 'a', met: () => true }])}
        options={{ on: true }}
        page={page}
        slot="middle-centre"
      />,
    )
    expect(container.querySelector('.example')?.textContent).toBe('on')
  })

  it('draws nothing while a need is unmet', () => {
    const { container } = render(
      <WidgetBox
        definition={example([
          { id: 'a', met: () => true },
          { id: 'b', met: () => false },
        ])}
        options={{ on: true }}
        page={page}
        slot="middle-centre"
      />,
    )
    expect(box(container).children).toHaveLength(0)
  })

  it('draws nothing while checking, then the View once every need is met', async () => {
    let answer!: (met: boolean) => void
    const definition = example([
      { id: 'a', met: () => new Promise<boolean>((resolve) => (answer = resolve)) },
    ])
    const { container } = render(
      <WidgetBox definition={definition} options={{ on: true }} page={page} slot="middle-centre" />,
    )
    expect(box(container).children).toHaveLength(0)

    await settle(() => answer(true))

    expect(container.querySelector('.example')?.textContent).toBe('on')
  })

  it('draws nothing when a late answer says a need is unmet', async () => {
    let answer!: (met: boolean) => void
    const definition = example([
      { id: 'a', met: () => new Promise<boolean>((resolve) => (answer = resolve)) },
    ])
    const { container } = render(
      <WidgetBox definition={definition} options={{ on: true }} page={page} slot="middle-centre" />,
    )

    await settle(() => answer(false))

    expect(box(container).children).toHaveLength(0)
  })

  it('asks the needs with the options as the definition reads them', () => {
    const met = vi.fn(() => true)
    render(
      <WidgetBox
        definition={example([{ id: 'a', met }])}
        options={{}}
        page={page}
        slot="middle-centre"
      />,
    )
    expect(met).toHaveBeenCalledWith({ on: false })
  })

  it('checks again when the stored options change, and draws once they meet the need', () => {
    const definition = example([{ id: 'on', met: (options) => options.on }])
    const view = render(
      <WidgetBox definition={definition} options={{}} page={page} slot="middle-centre" />,
    )
    expect(box(view.container).children).toHaveLength(0)

    view.rerender(
      <WidgetBox definition={definition} options={{ on: true }} page={page} slot="middle-centre" />,
    )

    expect(view.container.querySelector('.example')?.textContent).toBe('on')
  })

  it('does not check again when it is drawn again with the same options', () => {
    const met = vi.fn(() => true)
    const definition = example([{ id: 'a', met }])
    const view = render(
      <WidgetBox definition={definition} options={{}} page={page} slot="middle-centre" />,
    )
    view.rerender(
      <WidgetBox
        definition={definition}
        options={{}}
        page={{ hour12: true }}
        slot="middle-centre"
      />,
    )
    expect(met).toHaveBeenCalledTimes(1)
  })

  it('keeps a drawn Widget drawn while its needs are checked again for new options, and hides it if one is then unmet', async () => {
    const answers: ((met: boolean) => void)[] = []
    const definition = example([
      { id: 'a', met: () => new Promise<boolean>((resolve) => answers.push(resolve)) },
    ])
    const view = render(
      <WidgetBox definition={definition} options={{}} page={page} slot="middle-centre" />,
    )
    await settle(() => answers[0]!(true))
    expect(view.container.querySelector('.example')?.textContent).toBe('off')

    view.rerender(
      <WidgetBox definition={definition} options={{ on: true }} page={page} slot="middle-centre" />,
    )
    expect(view.container.querySelector('.example')?.textContent).toBe('on')

    await settle(() => answers[1]!(false))
    expect(box(view.container).children).toHaveLength(0)
  })

  it('hides a Widget whose need became unmet, also while its needs are checked again', async () => {
    const answers: ((met: boolean) => void)[] = []
    const definition = example([
      {
        id: 'a',
        met: (options) =>
          options.on ? new Promise<boolean>((resolve) => answers.push(resolve)) : false,
      },
    ])
    const view = render(
      <WidgetBox definition={definition} options={{ on: true }} page={page} slot="middle-centre" />,
    )
    await settle(() => answers[0]!(true))
    expect(box(view.container).children).toHaveLength(1)

    view.rerender(
      <WidgetBox
        definition={definition}
        options={{ on: false }}
        page={page}
        slot="middle-centre"
      />,
    )
    expect(box(view.container).children).toHaveLength(0)

    view.rerender(
      <WidgetBox definition={definition} options={{ on: true }} page={page} slot="middle-centre" />,
    )
    expect(box(view.container).children).toHaveLength(0)

    await settle(() => answers[1]!(true))
    expect(box(view.container).children).toHaveLength(1)
  })

  it('adds only its box once its needs are met', () => {
    const { container } = render(
      <WidgetBox
        definition={example([{ id: 'a', met: () => true }])}
        options={{ on: true }}
        page={page}
        slot="middle-centre"
      />,
    )
    expect(box(container).children).toHaveLength(1)
    expect(box(container).firstElementChild?.classList.contains('example')).toBe(true)
  })
})

describe('WidgetBox with a source', () => {
  type Options = { name: string }

  /** A source that keeps nothing, so every check fetches. */
  const source: Source<number> = {
    cache: {
      get: () => Promise.resolve(null),
      set: () => Promise.resolve(),
    },
    maxAgeMs: 60_000,
    maxStaleMs: 600_000,
    retryMs: 10_000,
  }

  /** A Widget made up here that draws what it is given: the reading and the context. */
  const example = (
    query: (options: Options) => Query<number> | null,
    needs?: readonly Need<Options>[],
    seen: string[] = [],
    from: Source<number> = source,
  ): WidgetDefinition<Options, number, string> => ({
    name: 'Example',
    needs,
    options: [
      {
        choices: [{ label: 'A', value: 'a' }],
        control: 'choice',
        default: 'a',
        id: 'name',
        label: 'Name',
      },
    ],
    sizes: EXAMPLE_SIZES,
    source: {
      source: from,
      useQuery: (options) => {
        seen.push(options.name)
        return { context: `context ${options.name}`, query: query(options) }
      },
    },
    type: 'example',
    View: ({ context, reading }) => (
      <p class="example">
        {reading} {context}
      </p>
    ),
  })
  const page = { hour12: false }

  /** Lets the source's cache check and fetch finish. */
  const settleSource = () =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

  it('draws the View with the reading and what the source carried once it has one', async () => {
    const fetch = vi.fn(() => Promise.resolve(7))
    const received: unknown[] = []
    const base = example(() => ({ fetch, key: 'k' }))
    const definition = {
      ...base,
      View: (props: WidgetViewProps<Options, number, string>) => {
        received.push({ size: props.size, slot: props.slot })
        return (
          <p class="example">
            {props.reading} {props.context}
          </p>
        )
      },
    }
    const { container } = render(
      <WidgetBox definition={definition} options={{}} page={page} slot="middle-centre" />,
    )
    expect(box(container).children).toHaveLength(0)

    await settleSource()

    expect(container.querySelector('.example')?.textContent).toBe('7 context a')
    expect(received).toEqual([{ size: 'M', slot: 'middle-centre' }])
    expect(box(container).children).toHaveLength(1)
  })

  it('draws nothing while there is no query to load', async () => {
    const { container } = render(
      <WidgetBox definition={example(() => null)} options={{}} page={page} slot="middle-centre" />,
    )
    await settleSource()
    expect(box(container).children).toHaveLength(0)
  })

  it('draws no View, but the failed state, when the source has no reading because the fetch failed', async () => {
    const fetch = vi.fn(() => Promise.resolve(null))
    const { container } = render(
      <WidgetBox
        definition={example(() => ({ fetch, key: 'k' }))}
        options={{}}
        page={page}
        slot="middle-centre"
      />,
    )
    await settleSource()
    expect(fetch).toHaveBeenCalled()
    expect(container.querySelector('.example')).toBeNull()
    expect(box(container).children).toHaveLength(1)
    expect(container.querySelector('.widget-state[data-state=failed]')).not.toBeNull()
  })

  it('builds the query from the options as the definition reads them', async () => {
    const seen: string[] = []
    render(
      <WidgetBox
        definition={example(() => null, undefined, seen)}
        options={{ name: 'not a choice' }}
        page={page}
        slot="middle-centre"
      />,
    )
    await settleSource()
    expect(seen).toEqual(['a'])
  })

  it('does not run the source until every need is met', async () => {
    let answer!: (met: boolean) => void
    const fetch = vi.fn(() => Promise.resolve(7))
    const seen: string[] = []
    const definition = example(
      () => ({ fetch, key: 'k' }),
      [
        { id: 'a', met: () => true },
        { id: 'b', met: () => new Promise<boolean>((resolve) => (answer = resolve)) },
      ],
      seen,
    )
    const { container } = render(
      <WidgetBox definition={definition} options={{}} page={page} slot="middle-centre" />,
    )
    await settleSource()
    expect(seen).toEqual([])
    expect(fetch).not.toHaveBeenCalled()

    await settle(() => answer(true))
    await settleSource()

    expect(fetch).toHaveBeenCalledTimes(1)
    expect(container.querySelector('.example')?.textContent).toBe('7 context a')
  })

  it('never runs the source while a need is unmet', async () => {
    const fetch = vi.fn(() => Promise.resolve(7))
    const seen: string[] = []
    const { container } = render(
      <WidgetBox
        definition={example(() => ({ fetch, key: 'k' }), [{ id: 'a', met: () => false }], seen)}
        options={{}}
        page={page}
        slot="middle-centre"
      />,
    )
    await settleSource()
    expect(seen).toEqual([])
    expect(fetch).not.toHaveBeenCalled()
    expect(box(container).children).toHaveLength(0)
  })

  it('shows a reading the source has cached without fetching', async () => {
    const cached: Reading<number> = { data: 3, fetchedAt: Date.now() }
    const fetch = vi.fn(() => Promise.resolve(7))
    const cachedSource: Source<number> = {
      ...source,
      cache: { get: () => Promise.resolve(cached), set: () => Promise.resolve() },
    }
    const { container } = render(
      <WidgetBox
        definition={example(() => ({ fetch, key: 'k' }), undefined, [], cachedSource)}
        options={{}}
        page={page}
        slot="middle-centre"
      />,
    )
    await settleSource()
    expect(container.querySelector('.example')?.textContent).toBe('3 context a')
    expect(fetch).not.toHaveBeenCalled()
  })
})
