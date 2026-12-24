import { act, fireEvent, render, screen, waitFor } from '@testing-library/preact'
import { describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'

import { favouritesItem } from '@/backdrop/favourites'
import { onboardingItem } from '@/onboarding/storage'
import type { OwnPhotos } from '@/photos/own'
import { toPhoto } from '@/photos/own/toPhoto'
import type { Photo, ShownPhoto } from '@/photos/schema'
import { makePhoto } from '@/test/fixtures'
import { makeOwnPhotos, OwnPhotosTestProvider } from '@/test/ownPhotos'

import { PhotoInfo } from './PhotoInfo'

const FULL_EXIF: Photo['exif'] = {
  aperture: 'f/2.8',
  camera: 'Canon, EOS R5',
  dateTaken: '2025-06-30T12:26:01.000Z',
  focalLength: '35.0mm',
  iso: 'ISO 400',
  shutter: '1/250s',
}

const rows = (container: ParentNode) =>
  [...container.querySelectorAll('.photo-info__row')].map((row) => [
    row.querySelector('dt')?.textContent,
    row.querySelector('dd')?.textContent,
  ])

const renderInfo = (photo: Photo) => {
  const onClose = vi.fn()
  const view = render(<PhotoInfo locale="en-GB" onClose={onClose} photo={photo} />)
  return { ...view, onClose }
}

describe('PhotoInfo', () => {
  it('lets the person favourite a photo from its details', async () => {
    await fakeBrowser.storage.sync.clear()
    await favouritesItem.setValue({ ids: ['older'], v: 1 })
    renderInfo(makePhoto('heart'))

    const favourite = await screen.findByRole('button', { name: 'Favourite' })
    await waitFor(() => expect((favourite as HTMLButtonElement).disabled).toBe(false))
    expect(favourite.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(favourite)

    await waitFor(async () =>
      expect(await favouritesItem.getValue()).toEqual({ ids: ['heart', 'older'], v: 1 }),
    )
    expect(
      screen.getByRole('button', { name: 'Remove from favourites' }).getAttribute('aria-pressed'),
    ).toBe('true')
    expect(await fakeBrowser.storage.sync.get(null)).toEqual({
      favourites: { ids: ['heart', 'older'], v: 1 },
    })
  })

  it('takes the heart back and says so when the browser has no room for one more', async () => {
    await fakeBrowser.storage.sync.clear()
    await favouritesItem.setValue({ ids: ['older'], v: 1 })
    const onRejected = vi.fn()
    render(<PhotoInfo onClose={vi.fn()} photo={makePhoto('heart')} saveOutcome={{ onRejected }} />)
    const heart = await screen.findByRole('button', { name: 'Favourite' })
    await waitFor(() => expect((heart as HTMLButtonElement).disabled).toBe(false))
    vi.spyOn(fakeBrowser.storage.sync, 'set').mockRejectedValueOnce(
      new Error('QUOTA_BYTES_PER_ITEM quota exceeded'),
    )
    fireEvent.click(heart)
    await waitFor(() => expect(onRejected).toHaveBeenCalledOnce())
    await waitFor(() => expect(heart.getAttribute('aria-pressed')).toBe('false'))
    expect((await favouritesItem.getValue()).ids).toEqual(['older'])
  })

  it('does not offer a heart for the bundled fallback photo', async () => {
    await fakeBrowser.storage.sync.clear()
    renderInfo(makePhoto('fallback'))

    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy())
    expect(screen.queryByRole('button', { name: 'Favourite' })).toBeNull()
    expect(document.querySelector('[data-callout-target="photo-heart"]')).toBeNull()
  })

  it('disables the heart when favourites were written by a newer version', async () => {
    await fakeBrowser.storage.sync.clear()
    await fakeBrowser.storage.sync.set({ favourites: { ids: ['heart'], v: 2 } })
    renderInfo(makePhoto('heart'))

    const remove = await screen.findByRole('button', { name: 'Remove from favourites' })
    expect(remove.hasAttribute('disabled')).toBe(true)
  })

  it('shows the heart New mark while details are open, and records it for the next opening', async () => {
    await fakeBrowser.storage.sync.clear()
    await onboardingItem.setValue({ dismissed: [], welcomed: true })
    renderInfo(makePhoto('heart'))

    await waitFor(() => expect(screen.getByRole('dialog').querySelector('.new-mark')).toBeTruthy())
    await waitFor(async () =>
      expect((await onboardingItem.getValue())?.dismissed).toContain('photo-heart'),
    )
    expect(screen.getByRole('button', { name: 'Favourite' }).dataset.calloutTarget).toBe(
      'photo-heart',
    )
  })

  it('shows every camera setting, with the date in the viewer’s locale', () => {
    const { container } = renderInfo(
      makePhoto('a', { exif: FULL_EXIF, location: 'Victoria, British Columbia, Canada' }),
    )

    expect(rows(container)).toEqual([
      ['Camera', 'Canon, EOS R5'],
      ['Focal length', '35.0mm'],
      ['Aperture', 'f/2.8'],
      ['Shutter', '1/250s'],
      ['ISO', 'ISO 400'],
      ['Taken', '30 June 2025'],
      ['Location', 'Victoria, British Columbia, Canada'],
    ])
  })

  it('leaves out what the photo does not have', () => {
    const { container } = renderInfo(
      makePhoto('a', { exif: { camera: 'FUJIFILM X-T5', iso: 'ISO 125' } }),
    )

    expect(rows(container)).toEqual([
      ['Camera', 'FUJIFILM X-T5'],
      ['ISO', 'ISO 125'],
    ])
  })

  it('says so when there are no camera details at all', () => {
    const { container } = renderInfo(makePhoto('a'))

    expect(rows(container)).toEqual([])
    expect(container.querySelector('.photo-info__empty')?.textContent).toBe(
      'No camera details for this photo.',
    )
  })

  it('ignores a date it cannot read', () => {
    const { container } = renderInfo(makePhoto('a', { exif: { dateTaken: 'not a date' } }))

    expect(rows(container)).toEqual([])
  })

  it('links to the photo, and to prints only when there are any', () => {
    renderInfo(makePhoto('a'))

    expect(screen.getByRole('link', { name: 'View on logankuzyk.com' }).getAttribute('href')).toBe(
      'https://logankuzyk.com/photography/coast?photo=a',
    )
    expect(screen.queryByRole('link', { name: 'Buy a print' })).toBeNull()
  })

  it('shows a print link when the photo has one', () => {
    renderInfo(makePhoto('a', { printUrl: 'https://logankuzyk.com/prints/a' }))

    expect(screen.getByRole('link', { name: 'Buy a print' })).toBeTruthy()
  })

  it('opens as a labelled dialog with the close button focused', () => {
    renderInfo(makePhoto('a'))

    expect(screen.getByRole('dialog', { name: 'Photo details' })).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close photo details' }))
  })

  it('keeps the walk open and keeps its action focused when quiet details are opened', () => {
    const onClose = vi.fn()
    render(
      <>
        <aside class="callout" role="note">
          <button class="callout__action" type="button">
            Next
          </button>
        </aside>
        <PhotoInfo onClose={onClose} photo={makePhoto('a')} quiet />
      </>,
    )
    const next = screen.getByRole('button', { name: 'Next' })
    next.focus()

    fireEvent.pointerDown(next)

    expect(screen.getByRole('dialog', { name: 'Photo details' })).toBeTruthy()
    expect(document.activeElement).toBe(next)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('closes with the button, with Escape and with a click outside', () => {
    const { onClose } = renderInfo(makePhoto('a'))

    fireEvent.click(screen.getByRole('button', { name: 'Close photo details' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.pointerDown(document.body)

    expect(onClose).toHaveBeenCalledTimes(3)
  })

  it('stays open for a click inside, or on a button that toggles it', () => {
    const { onClose } = renderInfo(makePhoto('a'))
    render(
      <button data-popover-toggle type="button">
        Toggle
      </button>,
    )

    fireEvent.pointerDown(screen.getByRole('dialog').querySelector('dd, p') as Element)
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Toggle' }))

    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('the details of an own photo', () => {
  const [own] = makeOwnPhotos(1)
  const photo = toPhoto({ ...own!, focus: { x: 20, y: 60 } }, 'blob:one')
  const draw = (value: Partial<OwnPhotos> = {}, shown: ShownPhoto = photo) => {
    const onClose = vi.fn()
    const view = render(
      <OwnPhotosTestProvider value={value}>
        <PhotoInfo locale="en-GB" onClose={onClose} photo={shown} />
      </OwnPhotosTestProvider>,
    )
    return { ...view, onClose }
  }
  const button = (name: string) => screen.getByRole('button', { name })

  it('says whose it is, with the heart and nothing of the site', async () => {
    const { container } = draw()
    expect(screen.getByText('Your photo')).toBeTruthy()
    expect(screen.queryByText('No camera details for this photo.')).toBeNull()
    expect(container.querySelector('a')).toBeNull()
    const heart = button('Favourite') as HTMLButtonElement
    await waitFor(() => expect(heart.disabled).toBe(false))
    fireEvent.click(heart)
    await waitFor(async () => expect((await favouritesItem.getValue()).ids).toEqual(['own-0']))
  })

  it('shows the details that a photo has, as of any other', () => {
    const { container } = draw({}, { ...photo, exif: FULL_EXIF, location: 'Tofino' })
    expect(rows(container)).toContainEqual(['Camera', 'Canon, EOS R5'])
    expect(rows(container)).toContainEqual(['Location', 'Tofino'])
  })

  it('has none of it for one of Lander’s', () => {
    draw({}, makePhoto('a'))
    for (const name of ['Delete', 'Choose what stays in view']) {
      expect(screen.queryByRole('button', { name })).toBeNull()
    }
    expect(screen.queryByText('Your photo')).toBeNull()
  })

  it('deletes it, and closes', () => {
    const remove = vi.fn(async () => {})
    const { onClose } = draw({ remove })
    fireEvent.click(button('Delete'))
    expect(remove).toHaveBeenCalledExactlyOnceWith('own-0')
    expect(onClose).toHaveBeenCalledOnce()
  })

  describe('choosing what stays in view', () => {
    const open = (setFocus: OwnPhotos['setFocus']) => {
      draw({ setFocus })
      fireEvent.click(button('Choose what stays in view'))
      const target = button('Point to keep in view')
      target.getBoundingClientRect = () =>
        ({ height: 100, left: 50, top: 10, width: 200 }) as DOMRect
      return target
    }

    it('takes the point that is clicked, in percent of the photo', () => {
      const setFocus = vi.fn(async () => true)
      const target = open(setFocus)
      expect(screen.getByRole('status').textContent).toBe('20% from the left, 60% from the top')
      fireEvent.click(target, { clientX: 100, clientY: 85, detail: 1 })
      expect(setFocus).toHaveBeenLastCalledWith('own-0', { x: 25, y: 75 })
      // Just outside, as a rounded edge allows.
      fireEvent.click(target, { clientX: 49, clientY: 111, detail: 1 })
      expect(setFocus).toHaveBeenLastCalledWith('own-0', { x: 0, y: 100 })
    })

    it('moves it with the arrow keys, and not with Enter', () => {
      const setFocus = vi.fn(async () => true)
      const target = open(setFocus)
      fireEvent.click(target, { clientX: 0, clientY: 0, detail: 0 })
      fireEvent.keyDown(target, { key: 'a' })
      expect(setFocus).not.toHaveBeenCalled()
      fireEvent.keyDown(target, { key: 'ArrowRight' })
      expect(setFocus).toHaveBeenLastCalledWith('own-0', { x: 25, y: 60 })
      fireEvent.keyDown(target, { key: 'ArrowUp' })
      expect(setFocus).toHaveBeenLastCalledWith('own-0', { x: 20, y: 55 })
    })

    it('says when it could not be saved, until the next that is', async () => {
      const setFocus = vi.fn(async () => true).mockResolvedValueOnce(false)
      const target = open(setFocus)
      await act(async () => void fireEvent.keyDown(target, { key: 'ArrowUp' }))
      expect(screen.getByRole('alert').textContent).toMatch(/^Couldn’t save that/)
      await act(async () => void fireEvent.keyDown(target, { key: 'ArrowUp' }))
      expect(screen.queryByRole('alert')).toBeNull()
    })
  })
})
