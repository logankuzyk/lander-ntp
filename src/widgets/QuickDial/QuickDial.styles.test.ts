import { describe, expect, it } from 'vitest'

import { rule } from '@/test/styles'

describe('Quick dial label layout', () => {
  it('puts the label beside the icon at 3:2 and below in squarer boxes', () => {
    expect(rule('@container (min-aspect-ratio: 3 / 2)')).toContain('flex-direction: row')
    expect(rule('.quick-dial')).toContain('flex-direction: column')
  })
})

describe('Quick dial icon editor controls', () => {
  it('keeps hover buttons round and separates the icon preview from the switch', () => {
    expect(rule('.quick-dial-icon-editor__button')).toContain('flex: none')
    expect(rule('.quick-dial-icon-editor__button')).toContain('width: 24px')
    expect(rule('.quick-dial-icon-editor__button')).toContain('height: 24px')
    expect(rule('.quick-dial-icon-editor__button')).toContain('border-radius: 50%')
    expect(rule('.settings__icon-preview')).toContain('width: 57px')
    expect(rule('.settings__row--icon')).toContain('margin-top: 8px')
  })
})
