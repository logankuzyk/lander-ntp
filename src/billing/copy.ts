import { FREE, PAID, PHOTO_MAX_BYTES, PLANS, REFUND_DAYS } from './shared/plans'
import { words } from './words'

const names: Record<string, number | string> = {
  freeDevices: FREE.devices,
  freeWidgets: FREE.widgets,
  monthlyPrice: PLANS.monthly.price,
  paidDevices: PAID.devices,
  photoMegabytes: PHOTO_MAX_BYTES / 1024 / 1024,
  photos: PAID.photos,
  refundDays: REFUND_DAYS,
  supportEmail: 'support@logankuzyk.com',
  yearlyPrice: PLANS.yearly.price,
}

export function billingWords(key: keyof typeof words, more: Record<string, string> = {}): string {
  return words[key].replace(/\{(\w+)\}/g, (_, name: string) => String(more[name] ?? names[name]))
}
