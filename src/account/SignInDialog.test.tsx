import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { browser } from 'wxt/browser'

import { account } from './account'
import { ACCOUNT_DATA_DISCLOSURE } from './copy'
import { SignInDialog } from './SignInDialog'

const EMAIL = 'person@example.com'

const answer = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' }, status })

/** Answers each path in turn; the last answer to a path repeats. */
let answers: Record<string, (() => Promise<Response> | Response)[]>
let requests: { body: unknown; path: string; token: string | null }[]
const bodies = (path: string) => requests.filter((r) => r.path === path).map(({ body }) => body)
const tokens = (path: string) => requests.filter((r) => r.path === path).map(({ token }) => token)
const SEND = '/api/auth/email-otp/send-verification-otp'
const VERIFY = '/api/auth/sign-in/email-otp'
const SIGN_OUT = '/api/auth/sign-out'

beforeEach(async () => {
  vi.spyOn(browser.permissions, 'contains').mockResolvedValue(true as never)
  vi.spyOn(browser.permissions, 'request').mockResolvedValue(true as never)
  await browser.storage.local.clear()
  requests = []
  answers = {
    '/v1/me': [() => answer({ email: EMAIL, pending: false })],
    [SEND]: [() => answer({ success: true })],
    [SIGN_OUT]: [() => answer({ success: true })],
    [VERIFY]: [() => answer({ token: 'token', user: { email: EMAIL } })],
  }
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const path = new URL(url).pathname
    requests.push({
      body: init.body && JSON.parse(String(init.body)),
      path,
      token: new Headers(init.headers).get('authorization'),
    })
    const queue = answers[path]
    if (!queue) throw new Error(`No answer for ${path}`)
    return (queue.length > 1 ? queue.shift()! : queue[0]!)()
  })
  await account.refresh()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

const open = () => {
  const onClose = vi.fn()
  render(<SignInDialog onClose={onClose} />)
  return onClose
}
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const type = (label: string, value: string) =>
  fireEvent.input(screen.getByLabelText(label), { target: { value } })
const sendCode = async (email = EMAIL) => {
  type('Email', email)
  fireEvent.submit(screen.getByRole('button', { name: 'Send code' }).closest('form')!)
  return screen.findByLabelText<HTMLInputElement>('Code')
}

describe('SignInDialog', () => {
  it('says what Lander stores, with the policy, directly above Send code', () => {
    open()
    // The owner's words.
    expect(ACCOUNT_DATA_DISCLOSURE).toBe('Lander stores your email address, settings, and layout.')
    const sentence = screen.getByText(ACCOUNT_DATA_DISCLOSURE, { exact: false })
    expect(sentence.textContent).toBe(`${ACCOUNT_DATA_DISCLOSURE} Privacy policy`)
    expect(sentence.nextElementSibling).toBe(screen.getByRole('button', { name: 'Send code' }))
    expect(screen.getByRole('link', { name: 'Privacy policy' }).getAttribute('href')).toBe(
      'https://lander.logankuzyk.com/privacy',
    )
  })

  it('goes from the address to the code to signed in, with focus on each field', async () => {
    const onClose = open()
    expect(document.activeElement).toBe(screen.getByLabelText('Email'))
    const code = await sendCode(` ${EMAIL} `)
    expect(bodies(SEND)).toEqual([{ email: EMAIL, type: 'sign-in' }])
    await waitFor(() => expect(document.activeElement).toBe(code))

    type('Code', '12345')
    expect(bodies(VERIFY)).toEqual([])
    type('Code', '123456')
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
    expect(bodies(VERIFY)).toEqual([{ email: EMAIL, otp: '123456' }])
  })

  it('takes a code pasted with spaces, and sends it once', async () => {
    const onClose = open()
    await sendCode()
    type('Code', ' 123 456 ')
    fireEvent.submit(screen.getByLabelText('Code').closest('form')!)
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
    expect(bodies(VERIFY)).toEqual([{ email: EMAIL, otp: '123456' }])
  })

  it('empties a wrong code and says so, and takes the next', async () => {
    answers[VERIFY]!.unshift(() => answer({ message: 'invalid otp' }, 400))
    const onClose = open()
    const code = await sendCode()
    type('Code', '000000')

    expect((await screen.findByRole('alert')).textContent).toContain('wrong or has expired')
    expect(code.value).toBe('')
    type('Code', '123456')
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
  })

  it('can send a fresh code, or change the address', async () => {
    open()
    await sendCode()
    press('Send a new code')
    await waitFor(() => expect(bodies(SEND)).toHaveLength(2))
    await waitFor(() =>
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Change email' }).disabled).toBe(
        false,
      ),
    )

    press('Change email')
    expect(screen.getByLabelText<HTMLInputElement>('Email').value).toBe(EMAIL)
    await sendCode('other@example.com')
    expect(bodies(SEND).at(-1)).toEqual({ email: 'other@example.com', type: 'sign-in' })
    expect(screen.getByText(/other@example.com/)).toBeTruthy()
  })

  it.each([
    ['too many tries', () => answer({}, 429), 'Too many tries'],
    [
      'no connection',
      () => {
        throw new TypeError('offline')
      },
      'Check your connection',
    ],
  ])('says in plain words when there is %s', async (_name, fail, words) => {
    answers[SEND] = [fail]
    open()
    type('Email', EMAIL)
    press('Send code')
    expect((await screen.findByRole('alert')).textContent).toContain(words)
    expect(screen.getByLabelText('Email')).toBeTruthy()
  })

  it('sends nothing when Firefox is refused consent', async () => {
    vi.stubEnv('BROWSER', 'firefox')
    vi.mocked(browser.permissions.contains).mockResolvedValue(false as never)
    vi.mocked(browser.permissions.request).mockResolvedValue(false as never)
    open()
    type('Email', EMAIL)
    press('Send code')
    expect((await screen.findByRole('alert')).textContent).toContain('Lander needs your OK')
    expect(requests).toEqual([])
  })

  describe('leaving it', () => {
    const ways: [string, () => void][] = [
      ['Close', () => press('Close')],
      [
        'Escape',
        () => fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true })),
      ],
      [
        'a press outside',
        () => {
          const dialog = screen.getByRole('dialog')
          vi.spyOn(dialog, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 100, 200, 200))
          fireEvent.pointerDown(dialog, { button: 0, clientX: 50, clientY: 150 })
        },
      ],
    ]

    it.each(ways)('asks first after %s, and Keep going loses nothing', async (_name, leave) => {
      const onClose = open()
      await sendCode()
      type('Code', '123')
      leave()

      expect(screen.getByRole('dialog', { name: 'Cancel signing in?' })).toBeTruthy()
      expect(document.activeElement?.textContent).toBe('Keep going')
      press('Keep going')
      expect(screen.getByLabelText<HTMLInputElement>('Code').value).toBe('123')
      expect(onClose).not.toHaveBeenCalled()

      leave()
      press('Cancel sign-in')
      expect(onClose).toHaveBeenCalledOnce()
    })

    it('is not asked about by a press inside', () => {
      open()
      const dialog = screen.getByRole('dialog')
      vi.spyOn(dialog, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 100, 200, 200))
      fireEvent.pointerDown(dialog, { button: 0, clientX: 150, clientY: 150 })
      expect(screen.getByLabelText('Email')).toBeTruthy()
    })

    it('signs out again when the server says yes after it was given up', async () => {
      let say = (_response: Response) => {}
      answers[VERIFY] = [() => new Promise((resolve) => (say = resolve))]
      open()
      await sendCode()
      type('Code', '123456')
      await waitFor(() => expect(bodies(VERIFY)).toHaveLength(1))
      press('Close')
      press('Cancel sign-in')
      await act(async () => say(answer({ token: 'token', user: { email: EMAIL } })))

      await waitFor(() => expect(bodies(SIGN_OUT)).toHaveLength(1))
      await waitFor(() => expect(account.state.status).toBe('signed-out'))
      expect(await account.session()).toBeNull()
    })

    it('leaves a later sign-in alone when the one given up is answered after it', async () => {
      let say = (_response: Response) => {}
      answers[VERIFY] = [
        () => new Promise((resolve) => (say = resolve)),
        () => answer({ token: 'second', user: { email: EMAIL } }),
      ]
      const { unmount } = render(<SignInDialog onClose={() => {}} />)
      await sendCode()
      type('Code', '123456')
      await waitFor(() => expect(bodies(VERIFY)).toHaveLength(1))
      press('Close')
      press('Cancel sign-in')
      unmount()

      const onClose = open()
      await sendCode()
      type('Code', '654321')
      await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
      await act(async () => say(answer({ token: 'first', user: { email: EMAIL } })))

      await waitFor(() => expect(tokens(SIGN_OUT)).toEqual(['Bearer first']))
      expect(await account.session()).toEqual({ email: EMAIL, token: 'second' })
      await waitFor(async () =>
        expect(await browser.storage.local.get('account')).toEqual({
          account: { email: EMAIL, token: 'second' },
        }),
      )
    })
  })

  describe('with no place left on the account', () => {
    const device = { browser: 'Firefox', current: false, id: 'old', os: 'Windows' }
    beforeEach(() => {
      answers['/v1/me'] = [
        () => answer({ email: EMAIL, pending: true }),
        () => answer({ email: EMAIL, pending: false }),
      ]
      answers['/v1/devices'] = [
        () => answer({ devices: [{ ...device, lastUsedAt: new Date().toISOString() }] }),
      ]
      answers['/v1/devices/old'] = [() => new Response(null, { status: 204 })]
    })

    it('asks which browser to sign out, and is done once one is', async () => {
      const onClose = open()
      await sendCode()
      type('Code', '123456')
      const list = await screen.findByRole('list')
      expect(onClose).not.toHaveBeenCalled()

      fireEvent.click(within(list).getByRole('button', { name: 'Sign out' }))
      await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
      expect(account.state.status).toBe('signed-in')
    })

    it('leaves no session behind when it is given up', async () => {
      const onClose = open()
      await sendCode()
      type('Code', '123456')
      await screen.findByRole('list')
      press('Close')
      press('Cancel sign-in')

      expect(onClose).toHaveBeenCalledOnce()
      await waitFor(() => expect(bodies(SIGN_OUT)).toHaveLength(1))
      expect(account.state.status).toBe('signed-out')
    })
  })
})
