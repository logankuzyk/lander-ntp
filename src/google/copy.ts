import { DAYS_AHEAD } from '@/widgets/Calendar/events'
import { MAX_CALENDARS, MAX_CONNECTIONS } from '@/widgets/Calendar/googleCalendar'

import { words } from './words'

const names: Record<string, number> = {
  accounts: MAX_CONNECTIONS,
  calendars: MAX_CALENDARS,
  days: DAYS_AHEAD,
}

export function googleWords(key: keyof typeof words, more: Record<string, string> = {}): string {
  return words[key].replace(/\{(\w+)\}/g, (_, name: string) => String(more[name] ?? names[name]))
}
