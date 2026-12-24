import { billingWords } from '@/billing/copy'
import { READ_ONLY_UPDATE_NOTE } from '@/components/EditMode/copy'
import { canAdd, drawnCount, FREE_LIMIT } from '@/layout/limit'
import { add, type Editable } from '@/layout/slots'
import type { HasRoom } from '@/layout/slots/ops'
import { WIDGETS } from '@/widgetSystem/registry'

/**
 * What the Add menu says beside its title, if anything: why nothing in it can be added. It is
 * the one place the reasons that apply to the whole menu are decided, so that each is added
 * here and nowhere else:
 *
 * - a Layout written by a newer version ("Update Lander to change this.") is the next change;
 * - the Widget limit, once the Layout holds as many as are allowed (LR-17). Nothing is said
 *   before then, no count is shown, and no paid tier is mentioned. Someone whose plan ended may have
 *   far more, and hears why;
 * - with no Widget limit, a Layout too long to be stored with even the shortest Widget added.
 *
 * Nothing else stops adding in this version except room, and that is per item (see `itemState`).
 */
export function menuNote(editable: Editable, { hasLapsed = false } = {}): string | null {
  const { layout, limit = FREE_LIMIT, readOnly } = editable
  if (readOnly) return READ_ONLY_UPDATE_NOTE
  if (limit.kind === 'fit') {
    const isFull = WIDGETS.every(({ type }) => {
      const attempt = add(editable, type, () => true)
      return !attempt.ok && attempt.reason === 'layout full'
    })
    return isFull ? billingWords('limit.full', { count: String(drawnCount(layout)) }) : null
  }
  if (canAdd(layout, limit)) return null
  if (hasLapsed && drawnCount(layout) > limit.max) return billingWords('limit.lapsed')
  return `That's all ${limit.max} widgets. Remove one to add another.`
}

/** The Widgets the menu has. One that needs Lander Plus is nowhere for someone who is not offered it. */
export const listed = ({ hasPlus, isOffered }: { hasPlus: boolean; isOffered: boolean }) =>
  WIDGETS.filter(({ plus }) => !plus || hasPlus || isOffered)

/** Whether paying would let more be added, for an account that is offered it. */
export const isAtFreeLimit = ({ layout, limit = FREE_LIMIT, readOnly }: Editable): boolean =>
  !readOnly && !canAdd(layout, limit)

/**
 * Whether an item of the menu can be picked, and if not, the words beside it. `reason` is null
 * where the menu's own note (or the stored Layout not having arrived yet) explains it.
 */
export type ItemState = { available: false; reason: string | null } | { available: true }

/** Beside an item no Slot has room for. */
const NO_ROOM = 'There is no room on the page.'

/**
 * The state of the item for a type of Widget: unavailable under the menu's note, when the
 * Layout cannot be changed, and when no Slot has room for the Widget. That is `add`'s own answer, so
 * what the menu says and what a pick does cannot disagree.
 */
export function itemState(
  editable: Editable,
  type: string,
  note: string | null,
  unavailable: string | null = null,
  hasRoom: HasRoom = () => true,
): ItemState {
  if (unavailable !== null) return { available: false, reason: unavailable }
  if (note !== null) return { available: false, reason: null }
  const attempt = add(editable, type, hasRoom)
  if (attempt.ok) return { available: true }
  return {
    available: false,
    // The Layout has room for a shorter one, or the menu's note would say it.
    reason: ['layout full', 'no room anywhere'].includes(attempt.reason) ? NO_ROOM : null,
  }
}
