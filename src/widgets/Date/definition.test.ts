import { describe, expect, it } from 'vitest'

import { defaultOptions, readOptions } from '@/widgetSystem/options'

import { dateDefinition } from './definition'

describe('Date definition', () => {
  it('has only the options that do something for the look it has', () => {
    const shown = (look: string) =>
      dateDefinition.options.filter(({ when }) => !when || when({ look })).map(({ id }) => id)
    expect(shown('line')).toEqual(['look', 'format', 'showYear', 'bold'])
    expect(shown('card')).toEqual(['look', 'format', 'showYear', 'bold'])
    expect(shown('week')).toEqual(['look', 'format', 'weekStartsOn', 'weekNumbers', 'bold'])
    expect(shown('month')).toEqual([
      'look',
      'format',
      'showYear',
      'weekStartsOn',
      'weekNumbers',
      'bold',
    ])
  })

  it('is bold unless it is told not to be, as one stored before there was a choice is', () => {
    expect(readOptions(dateDefinition, { look: 'week' })).toMatchObject({ bold: true })
    expect(readOptions(dateDefinition, { bold: false })).toMatchObject({ bold: false })
  })

  it('is a line until another look is chosen, whatever a test build stored', () => {
    expect(defaultOptions(dateDefinition)).toMatchObject({ look: 'line' })
    expect(readOptions(dateDefinition, { monthGrid: true })).toMatchObject({ look: 'line' })
  })

  it('draws defaults for invalid stored options without changing the stored bytes', () => {
    const stored = { format: 'unexpected', retained: { v: 2 }, showYear: 'yes' }
    const before = JSON.stringify(stored)
    expect(readOptions(dateDefinition, stored)).toMatchObject({
      format: 'short',
      look: 'line',
      retained: { v: 2 },
      showYear: false,
      weekNumbers: false,
    })
    expect(JSON.stringify(stored)).toBe(before)
  })
})
