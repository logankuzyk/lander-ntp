import { Pencil, X } from 'lucide-preact'
import { useRef, useState } from 'preact/hooks'

import { canvasIconEncoder, encodeIcon } from '@/quickDial/icon'
import { saveIcon } from '@/quickDial/iconStorage'
import { releaseIcon } from '@/quickDial/unusedIcons'
import { useFirstImage } from '@/quickDial/useFirstImage'
import { useIcon } from '@/quickDial/useIcon'

const saveSucceeded = (result: unknown) =>
  result === true || result === 'saved' || result === 'superseded'

/** A Quick dial icon chooser; selection stays local until the person confirms it. */
export function IconControl({
  disabled,
  letter,
  onChange,
  siteIcon,
  value,
}: {
  disabled: boolean
  /** What stands for the icon when there is none. */
  letter: string
  onChange: (id: string | null) => Promise<unknown> | void
  siteIcon: string
  value: string | null
}) {
  const input = useRef<HTMLInputElement>(null)
  const changeButton = useRef<HTMLButtonElement>(null)
  const [pending, setPending] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [isBusy, setIsBusy] = useState(false)
  const busy = useRef(false)
  const uploaded = useIcon(value)
  // The site is not asked for its icon while an uploaded one is being read.
  const isLoading = uploaded === undefined
  const { image, src } = useFirstImage([
    pending,
    uploaded,
    !isLoading && siteIcon ? siteIcon : null,
  ])
  /**
   * One change at a time: a slow save would otherwise finish after a later choice and undo it. The buttons are only
   * marked as disabled meanwhile, so the pressed one keeps the focus.
   */
  const change = async (work: () => Promise<void>, failure: string) => {
    if (busy.current) return
    busy.current = true
    setIsBusy(true)
    setError('')
    try {
      await work()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : failure)
    } finally {
      busy.current = false
      setIsBusy(false)
    }
  }
  const save = async (id: string | null) => {
    // A new icon stays when this fails: a later save may still name it. If none does, `pruneIcons` clears it away.
    if (!saveSucceeded(await onChange(id))) throw new Error("Couldn't save that Layout change.")
    // The pressed button goes with what it changed, and the focus goes to the one that stays.
    const active = document.activeElement
    const isOurs = input.current?.parentElement?.contains(active)
    if (!active || active === document.body || isOurs) changeButton.current?.focus()
    if (value) await releaseIcon(value)
  }
  const choose = (file: File) =>
    change(async () => {
      setPending(null)
      setPending(await encodeIcon(file, canvasIconEncoder))
    }, 'Could not read this image.')
  const confirm = (icon: string) =>
    change(async () => {
      await save(await saveIcon(icon))
      setPending(null)
    }, 'Could not save this icon.')
  const remove = () => change(() => save(null), 'Could not save this icon.')
  return (
    <div class="settings__row settings__row--icon">
      <span>Icon</span>
      <div class="icon-editor">
        <input
          accept="image/*"
          aria-label="Choose an icon image"
          hidden
          onChange={(event) => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            if (file) void choose(file)
          }}
          ref={input}
          type="file"
        />
        {src ? (
          <img
            alt=""
            class="icon-editor__preview"
            key={src}
            {...image}
            referrerPolicy="no-referrer"
          />
        ) : (
          <span aria-hidden="true" class="icon-editor__preview">
            {!isLoading && letter}
          </span>
        )}
        <div class="icon-editor__actions">
          <button
            aria-disabled={isBusy || undefined}
            aria-label="Change icon"
            class="icon-editor__button"
            disabled={disabled}
            onClick={() => !isBusy && input.current?.click()}
            ref={changeButton}
            title="Change icon"
            type="button"
          >
            <Pencil aria-hidden="true" size={14} />
          </button>
          {value && (
            <button
              aria-disabled={isBusy || undefined}
              aria-label="Remove uploaded icon"
              class="icon-editor__button"
              disabled={disabled}
              onClick={() => void remove()}
              title="Use the site’s favicon"
              type="button"
            >
              <X aria-hidden="true" size={14} />
            </button>
          )}
        </div>
        {pending && (
          <button
            aria-disabled={isBusy || undefined}
            class="settings__button"
            disabled={disabled}
            onClick={() => void confirm(pending)}
            type="button"
          >
            Use this icon
          </button>
        )}
        {error && (
          <p class="settings__error" role="alert">
            {error}
          </p>
        )}
      </div>
    </div>
  )
}
