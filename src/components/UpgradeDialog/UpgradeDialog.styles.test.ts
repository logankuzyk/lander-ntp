import { rule } from '@/test/styles'

it('fits a narrow window and scrolls inside a short one with page ink', () => {
  const style = rule('.upgrade')
  expect(style).toContain('width: min(34rem, calc(100% - 2rem))')
  expect(style).toContain('max-height: calc(100dvh - 2rem)')
  expect(style).toContain('overflow-y: auto')
  expect(style).toContain('color: var(--page-fg)')
  expect(style).toContain('overflow-wrap: anywhere')
})

it('gives the shared account controls the page dialog spacing', () => {
  const style = rule('.upgrade')
  expect(style).toContain('--popover-control: 1.75rem')
  expect(style).toContain('--popover-gap: 0.5rem')
})
