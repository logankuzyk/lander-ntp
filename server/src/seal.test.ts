import { describe, expect, it } from 'vitest'

import { Seal } from './seal.js'

const one = Buffer.alloc(32, 1)
const two = Buffer.alloc(32, 2)

describe('Seal', () => {
  it('opens what it closed, which does not show the value and is never the same twice', () => {
    const seal = new Seal([one])
    const sealed = seal.close('a secret é', 'row 1')
    expect(seal.open(sealed, 'row 1')).toBe('a secret é')
    expect(Buffer.from(sealed.split('.')[1]!, 'base64').toString('latin1')).not.toContain('secret')
    expect(seal.close('a secret é', 'row 1')).not.toBe(sealed)
  })

  it('opens it for no other row', () => {
    const seal = new Seal([one])
    expect(seal.open(seal.close('a secret', 'row 1'), 'row 2')).toBeUndefined()
  })

  it('opens what an older key closed, and closes with the newest', () => {
    const older = new Seal([one]).close('a secret', 'row 1')
    const both = new Seal([two, one])
    expect(both.open(older, 'row 1')).toBe('a secret')
    const newer = both.close('a secret', 'row 1')
    expect(new Seal([one]).open(newer, 'row 1')).toBeUndefined()
    expect(new Seal([two]).open(newer, 'row 1')).toBe('a secret')
  })

  it('opens nothing that was changed, cut short or is not one', () => {
    const seal = new Seal([one])
    const [id, body] = seal.close('a secret', 'row 1').split('.') as [string, string]
    const bytes = Buffer.from(body, 'base64')
    for (let index = 0; index < bytes.length; index += 1) {
      const changed = Buffer.from(bytes)
      changed[index]! ^= 1
      expect(seal.open(`${id}.${changed.toString('base64')}`, 'row 1')).toBeUndefined()
      const cut = bytes.subarray(0, index).toString('base64')
      expect(seal.open(`${id}.${cut}`, 'row 1')).toBeUndefined()
    }
    for (const value of ['', '.', 'x', `x.${body}`]) {
      expect(seal.open(value, 'row 1')).toBeUndefined()
    }
  })
})
