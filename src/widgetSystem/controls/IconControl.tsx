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
  const [pending, setPending] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const uploaded = useIcon(value)
  // The site is not asked for its icon while an uploaded one is being read.
  const isLoading = uploaded === undefined
  const { image, src } = useFirstImage([
    pending,
    uploaded,
    !isLoading && siteIcon ? siteIcon : null,
  ])
  const confirm = async () => {
    if (!pending || saving) return
    setSaving(true)
    setError('')
    try {
      const id = await saveIcon(pending)
      const outcome = await onChange(id)
      if (!saveSucceeded(outcome)) {
        // The icon stays: a later save may still name it. If none does, `pruneIcons` clears it away.
        throw new Error("Couldn't save that Layout change.")
      }
      if (value) await releaseIcon(value)
      setPending(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save this icon.')
    } finally {
      setSaving(false)
    }
  }
  return (
    <div class="settings__row settings__row--icon">
      <span>Icon</span>
      <div class="icon-editor">
        <input
          accept="image/*"
          aria-label="Choose an icon image"
          hidden
          onChange={async (event) => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            setError('')
            setPending(null)
            if (!file) return
            try {
              setPending(await encodeIcon(file, canvasIconEncoder))
            } catch (cause) {
              setError(cause instanceof Error ? cause.message : 'Could not read this image.')
            }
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
            aria-label="Change icon"
            class="icon-editor__button"
            disabled={disabled}
            onClick={() => input.current?.click()}
            title="Change icon"
            type="button"
          >
            <Pencil aria-hidden="true" size={14} />
          </button>
          {value && (
            <button
              aria-label="Remove uploaded icon"
              class="icon-editor__button"
              disabled={disabled}
              onClick={async () => {
                setError('')
                try {
                  const outcome = await onChange(null)
                  if (saveSucceeded(outcome)) await releaseIcon(value)
                  else setError("Couldn't save that Layout change.")
                } catch (cause) {
                  setError(cause instanceof Error ? cause.message : 'Could not save this icon.')
                }
              }}
              title="Use the site’s favicon"
              type="button"
            >
              <X aria-hidden="true" size={14} />
            </button>
          )}
        </div>
        {pending && (
          <button
            class="settings__button"
            disabled={disabled || saving}
            onClick={() => void confirm()}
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
