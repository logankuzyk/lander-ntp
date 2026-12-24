import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/preact'
import { useContext, useState } from 'preact/hooks'

import { type Entitlement, NO_ENTITLEMENT } from '@/billing/shared/entitlement'
import type { UploadError } from '@/photos/own'
import { type OwnPhotos, OwnPhotosContext } from '@/photos/own/context'
import { makeOwnPhotos, OwnPhotosTestProvider } from '@/test/ownPhotos'
import { type BillingFixture, BillingTestProvider } from '@/test/renderWithBilling'

import { OwnPhotosSection } from './OwnPhotosSection'
import meta, * as stories from './OwnPhotosSection.stories'

const paid: Entitlement = { ...NO_ENTITLEMENT, plan: 'monthly', state: 'active' }
const ended: Entitlement = { ...paid, endedAt: '2027-01-03T12:00:00.000Z', state: 'ended' }

const OFFER =
  'With Lander Plus you can add up to 100 photos of your own as backgrounds. Only you can see them.'
const LAPSED =
  'Adding photos needs Lander Plus. The photos you have are kept, and you can delete them.'
const KINDS = 'JPEG, PNG, WebP or AVIF, up to 25 MB each. Only you can see them.'

const draw = (own: Partial<OwnPhotos> = {}, billing: BillingFixture = {}) =>
  render(
    <BillingTestProvider entitlement={paid} signedIn {...billing}>
      <OwnPhotosTestProvider value={own}>
        <OwnPhotosSection />
      </OwnPhotosTestProvider>
    </BillingTestProvider>,
  )
const buttons = () =>
  screen
    .queryAllByRole('button')
    .map((button) => button.getAttribute('aria-label') ?? button.textContent)
const button = (name: string) => screen.getByRole('button', { name })

describe('who sees what', () => {
  const some = makeOwnPhotos(1)
  const DELETE = 'Delete your photo 1 of 1'
  const nothing = { actions: [], line: undefined }
  const offered = { actions: ['Upgrade'], line: OFFER }
  type Seen = { actions: string[]; line: string | undefined }
  it.each<[string, BillingFixture, typeof some, Seen, Seen]>([
    ['signed out', { signedIn: false }, [], nothing, offered],
    ['free', { entitlement: NO_ENTITLEMENT }, [], nothing, offered],
    ['a plan not known yet', { entitlement: null }, some, nothing, nothing],
    ['lapsed with none', { entitlement: ended }, [], nothing, offered],
    [
      'lapsed with one',
      { entitlement: ended },
      some,
      { actions: [DELETE], line: LAPSED },
      { actions: ['Upgrade', DELETE], line: LAPSED },
    ],
    [
      'paid with none',
      { entitlement: paid },
      [],
      { actions: ['Add photos'], line: KINDS },
      { actions: ['Add photos'], line: KINDS },
    ],
    [
      'paid with one',
      { entitlement: { ...paid, plan: 'complimentary' } },
      some,
      { actions: ['Add photos', DELETE], line: KINDS },
      { actions: ['Add photos', DELETE], line: KINDS },
    ],
    [
      'a payment that failed',
      { entitlement: { ...paid, state: 'past_due' } },
      some,
      { actions: ['Add photos', DELETE], line: KINDS },
      { actions: ['Add photos', DELETE], line: KINDS },
    ],
  ])('%s', (_name, billing, photos, closed, open) => {
    for (const [offer, seen] of [
      [false, closed],
      [true, open],
    ] as const) {
      const { container, unmount } = draw({ photos }, { ...billing, offer })
      expect(buttons()).toEqual(seen.actions)
      expect(container.querySelector('.settings__note')?.textContent).toBe(seen.line)
      if (!seen.line) expect(container.innerHTML).toBe('')
      unmount()
    }
  })

  it.each([
    [NO_ENTITLEMENT, 0],
    [null, 0],
    [paid, 1],
    [ended, 1],
  ])('asks for the list only of an account that may have photos', (entitlement, times) => {
    const stop = vi.fn()
    const watch = vi.fn(() => stop)
    const { unmount } = draw({ watch }, { entitlement, offer: true })
    expect(watch).toHaveBeenCalledTimes(times)
    act(unmount)
    expect(stop).toHaveBeenCalledTimes(times)
  })

  it('opens the upgrade dialog about photos', () => {
    const open = vi.fn()
    document.addEventListener('lander:upgrade', open)
    draw({}, { offer: true, signedIn: false })
    fireEvent.click(button('Upgrade'))
    document.removeEventListener('lander:upgrade', open)
    expect((open.mock.calls[0]![0] as CustomEvent).detail).toMatchObject({ reason: 'photos' })
  })
})

describe('adding', () => {
  const pick = (container: Element, names: string[]) => {
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: names.map((name) => new File(['a'], name)),
    })
    fireEvent.change(input)
  }

  it('opens the browser’s picker for several files, and hands them all on', () => {
    const add = vi.fn()
    const { container } = draw({ add, photos: [] })
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!
    const click = vi.spyOn(input, 'click')
    fireEvent.click(button('Add photos'))
    expect(click).toHaveBeenCalledOnce()
    expect(input.multiple).toBe(true)
    pick(container, ['one.jpg', 'two.heic'])
    expect(add.mock.calls[0]![0].map(({ name }: File) => name)).toEqual(['one.jpg', 'two.heic'])
  })

  it('counts them, and takes no more at the limit', () => {
    const { unmount } = draw({ photos: makeOwnPhotos(12) })
    expect(screen.getByText('12 of 100')).toBeTruthy()
    expect(button('Add photos').getAttribute('aria-disabled')).toBe('false')
    unmount()
    const { container } = draw({ photos: makeOwnPhotos(100) })
    expect(screen.getByText('100 of 100')).toBeTruthy()
    expect(
      screen.getByText('You have 100 photos, which is the limit. Delete some to add more.'),
    ).toBeTruthy()
    const click = vi.spyOn(container.querySelector('input')!, 'click')
    fireEvent.click(button('Add photos'))
    expect(click).not.toHaveBeenCalled()
  })

  it('gives no count before the list is known, and a way to try again', () => {
    const refresh = vi.fn(async () => true)
    const { unmount } = draw({ photos: null })
    expect(screen.getByText('Loading your photos…')).toBeTruthy()
    expect(screen.queryByText(/ of 100/)).toBeNull()
    unmount()
    draw({ photos: null, refresh, unread: true })
    fireEvent.click(button('Try again'))
    expect(refresh).toHaveBeenCalledOnce()
  })

  it('announces an upload in a region that is there before it, and how many were added', () => {
    let show!: (own: Partial<OwnPhotos>) => void
    function Live() {
      const [own, setOwn] = useState<Partial<OwnPhotos>>({})
      show = (next) => act(() => setOwn(next))
      return (
        <OwnPhotosContext.Provider value={{ ...useContext(OwnPhotosContext)!, ...own }}>
          <OwnPhotosSection />
        </OwnPhotosContext.Provider>
      )
    }
    render(
      <BillingTestProvider entitlement={paid} signedIn>
        <OwnPhotosTestProvider value={{ photos: [] }}>
          <Live />
        </OwnPhotosTestProvider>
      </BillingTestProvider>,
    )
    const region = screen.getByRole('status')
    // Those were added before the settings were opened.
    show({ added: 3 })
    expect(region.textContent).toBe('')
    show({ uploading: { name: 'one.jpg', number: 1, total: 2 } })
    expect(region.textContent).toBe('Adding one.jpg (1 of 2)…')
    show({ added: 2, uploading: null })
    expect(region.textContent).toBe('Photos added: 2.')
    expect(screen.getByRole('status')).toBe(region)
  })

  const said: Record<UploadError, string> = {
    blocked: 'This account can’t add photos. Write to support@logankuzyk.com.',
    broken: 'This file is damaged and can’t be read.',
    busy: 'The server is busy. Try again in a minute.',
    heic: 'HEIC photos can’t be added. Export it as JPEG and add that.',
    network: 'The connection was lost. Check it and add the photo again.',
    'not-paid': 'Adding photos needs Lander Plus.',
    'storage-full': 'Lander has no room for more photos right now. Try again another day.',
    'too-heavy': 'This photo takes too much memory to process. Export a smaller JPEG and add that.',
    'too-large': 'This file is larger than 25 MB.',
    'too-many-photos': 'You already have 100 photos. Delete some first.',
    'too-many-pixels': 'This photo has too many pixels. Export it at a smaller size and add that.',
    'too-many-tries': 'Too many photos at once. Try again in an hour.',
    unavailable: 'Photos can’t be added right now. Try again later.',
    'unsupported-format': 'This isn’t a JPEG, PNG, WebP or AVIF photo.',
  }

  it('gives each reason in words of its own, with the file’s name, and clears them', () => {
    expect(new Set(Object.values(said)).size).toBe(Object.keys(said).length)
    draw({
      failed: Object.keys(said).map((reason, id) => ({
        id,
        name: `${reason}.jpg`,
        reason: reason as UploadError,
      })),
      photos: makeOwnPhotos(1),
    })
    const items = within(within(screen.getByRole('status')).getByRole('list')).getAllByRole(
      'listitem',
    )
    expect(items.map(({ textContent }) => textContent)).toEqual(
      Object.entries(said).map(([reason, words]) => `${reason}.jpg ${words}`),
    )
    fireEvent.click(button('Clear this list'))
    expect(screen.getByRole('status').textContent).toBe('')
    expect(document.activeElement).toBe(button('Add photos'))
    expect(screen.getByRole('img', { name: 'Your photo 1 of 1' })).toBeTruthy()
  })

  it('asks for the plan when the server says that it has ended', () => {
    const refresh = vi.fn(async () => ({ ok: true }) as const)
    const failed = [{ id: 1, name: 'one.jpg', reason: 'not-paid' as const }]
    draw({ failed, photos: [] }, { overrides: { refresh } })
    expect(refresh).toHaveBeenCalledOnce()
  })
})

describe('the photos', () => {
  it('have a name, their picture and the point to keep in view', async () => {
    const photos = makeOwnPhotos(12)
    photos[2]!.focus = { x: 10, y: 90 }
    draw({ photos })
    const third = screen.getByRole('img', { name: 'Your photo 3 of 12' })
    await waitFor(() => expect(third.querySelector('img')).toBeTruthy())
    expect(third.querySelector('img')?.style.objectPosition).toBe('10% 90%')
  })

  it('release their pictures as they go, one that comes late too', async () => {
    const release = vi.fn()
    const answers: (() => void)[] = []
    const openThumbnail = () =>
      new Promise<{ release: () => void; url: string }>((resolve) =>
        answers.push(() => resolve({ release, url: 'blob:one' })),
      )
    const { unmount } = draw({ openThumbnail, photos: makeOwnPhotos(2) })
    await act(async () => answers[0]!())
    act(unmount)
    expect(release).toHaveBeenCalledTimes(1)
    await act(async () => answers[1]!())
    expect(release).toHaveBeenCalledTimes(2)
  })

  const deleteAt = async (at: number, of: number) => {
    const target = button(`Delete your photo ${at} of ${of}`)
    target.focus()
    await act(async () => {
      fireEvent.click(target)
    })
  }

  it('give focus to the next photo when one is deleted, or else the Add button', async () => {
    draw({ photos: makeOwnPhotos(3) })
    await deleteAt(2, 3)
    // The third is the second now.
    expect(document.activeElement).toBe(button('Delete your photo 2 of 2'))
    expect((document.activeElement as HTMLElement).dataset.ownPhoto).toBe('own-2')
    await deleteAt(2, 2)
    expect(document.activeElement).toBe(button('Add photos'))
  })

  it('give focus to what is left after a Lapse', async () => {
    draw({ photos: makeOwnPhotos(2) }, { entitlement: ended })
    await deleteAt(2, 2)
    expect(document.activeElement).toBe(button('Delete your photo 1 of 1'))
  })
})

it.each([
  ['OwnPhotosEmpty', '0 of 100'],
  ['Uploading', 'Adding evening-at-the-lake.jpg (2 of 5)…'],
  ['List', '12 of 100'],
  ['Full', '100 of 100'],
  ['Lapsed', LAPSED],
  ['OfferOpen', OFFER],
  ['Failed', 'Not added:'],
] as const)('the story %s shows it with no request', async (name, words) => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  const Scene = meta.component
  render(<Scene {...meta.args} {...stories[name].args} />)
  expect(await screen.findByText(words)).toBeTruthy()
  expect(fetch).not.toHaveBeenCalled()
  vi.unstubAllGlobals()
})
