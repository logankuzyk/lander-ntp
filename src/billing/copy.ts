import { FREE, PAID, PLANS, REFUND_DAYS } from './shared/plans'
import { words } from './words'

const names: Record<string, number | string> = {
  freeDevices: FREE.devices,
  monthlyPrice: PLANS.monthly.price,
  paidDevices: PAID.devices,
  photos: PAID.photos,
  refundDays: REFUND_DAYS,
  supportEmail: 'support@logankuzyk.com',
  yearlyPrice: PLANS.yearly.price,
}

export function billingWords(key: keyof typeof words): string {
  return words[key].replace(/\{(\w+)\}/g, (_, name: string) => String(names[name]))
}
