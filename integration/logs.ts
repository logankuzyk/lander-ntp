import { expect, vi } from 'vitest'

// What the server and the pages write to the console, over every test of this folder.

/** Addresses, customers at Stripe, and the tokens and codes of the fake Google. */
const PRIVATE = /[^\s"@]+(@|%40)[\w-]+\.\w+|\bcus_|\b(access|code|refresh)-\w/i

type Line = { isError: boolean; text: string }

let lines: Line[] = []
const secrets = new Set<string>()

const write =
  (isError: boolean) =>
  (...values: unknown[]) => {
    const text = values.map((value) => (typeof value === 'string' ? value : inspect(value)))
    lines.push({ isError, text: text.join(' ') })
  }

const inspect = (value: unknown) =>
  value instanceof Error ? `${value.stack} ${JSON.stringify(value)}` : JSON.stringify(value)

/** Takes what is written from here on. Nothing of it is printed. */
export function keepLogs() {
  lines = []
  secrets.clear()
  for (const level of ['debug', 'info', 'log'] as const) {
    vi.spyOn(console, level).mockImplementation(write(false))
  }
  for (const level of ['error', 'warn'] as const) {
    vi.spyOn(console, level).mockImplementation(write(true))
  }
}

/** Codes, tokens and titles that no line may have. */
export function keepOutOfLogs(...values: (string | null | undefined)[]) {
  for (const value of values) if (value) secrets.add(value)
}

/** The errors and warnings so far, which the test expects. Those it does not take fail it. */
export function takeErrors(): string[] {
  const errors = lines.filter(({ isError }) => isError)
  for (const line of errors) line.isError = false
  return errors.map(({ text }) => {
    try {
      return (JSON.parse(text) as { message?: string }).message ?? text
    } catch {
      return text
    }
  })
}

/** At the end of each test. */
export function checkLogs() {
  const isPrivate = ({ text }: Line) =>
    PRIVATE.test(text) || [...secrets].some((secret) => text.includes(secret))
  expect(lines.filter(isPrivate), 'lines with something private').toEqual([])
  expect(takeErrors(), 'errors that the test does not expect').toEqual([])
}
