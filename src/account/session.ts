import type { Session } from './account'

export const sameSession = (one: Session | null, other: Session) =>
  one?.token === other.token && one.email === other.email
