/**
 * A code for a Google calendar's id, for the Layout and whatever is kept: such an id can be a
 * colleague's address. It is made with the Connection's own secret, without which nobody can try
 * addresses against it. The same calendar has the same code on each of the account's devices.
 */
export async function calendarCode(calendarKey: string, calendarId: string): Promise<string> {
  const bytes = (text: string) => new TextEncoder().encode(text)
  const algorithm = { hash: 'SHA-256', name: 'HMAC' }
  const key = await crypto.subtle.importKey('raw', bytes(calendarKey), algorithm, false, ['sign'])
  const code = new Uint8Array(await crypto.subtle.sign('HMAC', key, bytes(calendarId)))
  // Half of it is far more than enough to tell a few hundred apart, and keeps the Layout small.
  return btoa(String.fromCharCode(...code.subarray(0, 16)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')
}
