import { act, fireEvent, render, screen } from '@testing-library/preact'

import { GoogleContext } from '@/google'
import type { GoogleState } from '@/google/client'
import { createFakeGoogle, makeConnection } from '@/google/fake'

import { GoogleAccounts } from './GoogleAccounts'

const draw = async (state: Partial<GoogleState>) => {
  const made = createFakeGoogle({ state })
  const refresh = vi.spyOn(made.google, 'refresh')
  const view = render(
    <GoogleContext.Provider value={made.google}>
      <GoogleAccounts />
    </GoogleContext.Provider>,
  )
  await act(async () => {})
  return { ...made, ...view, refresh }
}

it('lists the accounts that are connected, and disconnects one', async () => {
  const work = makeConnection({ account: 'person@work.example', id: 'work' })
  const { calls, container } = await draw({ connections: [makeConnection(), work] })
  expect(screen.getAllByRole('listitem')).toHaveLength(2)
  for (const account of ['person@work.example', 'person@example.com'])
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: `Disconnect ${account}` }))
    })
  expect(calls.disconnect).toEqual(['work', 'home'])
  expect(container.innerHTML).toBe('')
})

it('says when it could not', async () => {
  const { google } = await draw({})
  vi.spyOn(google, 'disconnect').mockResolvedValue({ error: 'network', ok: false })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect person@example.com' }))
  })
  expect(screen.getByRole('alert').textContent).toContain('Couldn’t connect')
  expect(screen.getAllByRole('listitem')).toHaveLength(1)
})

it.each<[string, Partial<GoogleState>, boolean]>([
  ['none are connected', { connections: [] }, true],
  ['none are known', { connections: null }, true],
  ['the account is free', { connections: [], plan: 'off' }, false],
  ['nobody is signed in', { connections: null, email: null, plan: null }, false],
])('is nothing at all while %s', async (_name, state, asks) => {
  const { container, refresh } = await draw(state)
  expect(container.innerHTML).toBe('')
  expect(refresh).toHaveBeenCalledTimes(asks ? 1 : 0)
})

it('still lists them after a Lapse', async () => {
  await draw({ plan: 'paused' })
  expect(screen.getByRole('button', { name: 'Disconnect person@example.com' })).toBeTruthy()
})
