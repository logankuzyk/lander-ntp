# Lander NTP

A new tab page that shows a full-screen photo or solid colour Background with Widgets stacked in Slots.

## Language

**Widget**:
Something the user places in a Slot and configures, such as a Clock or Weather.
_Avoid_: Component, tile, card

**Slot**:
One of the nine places on the page where Widgets are put and stacked. While dragging, each Slot's outline lights up. It excludes the Bottom bar.
_Avoid_: spot, zone, region

**Layout**:
The Widgets a user has placed in Slots, with each Widget's Slot and order, size and options. It is one synced item and is the same on every device.
_Avoid_: Arrangement, dashboard

**Bottom bar**:
The fixed strip along the bottom of the page holding the photo credit and the page's buttons. It belongs to the page, not to the user's Layout.
_Avoid_: Footer, controls, toolbar

**Edit mode**:
How the page is while the user arranges it: each Widget sits in a frame with its name, and Slots light up while dragging. Entered with the Edit button in the Bottom bar or the E key, and left with Done, E or Escape. It belongs to the open tab and is never stored, so every new tab starts out of it.
_Avoid_: Design mode, layout mode

**Add menu**:
The menu opened by Add in the Bottom bar while in Edit mode. It lists Widgets that can be added to the Layout and explains when an item is unavailable because the Widget limit is reached or no Slot has room.
_Avoid_: Widget picker

**Options popover**:
A Widget's options shown in a popover beside it. It opens from the Widget's options button in Edit mode or from its Setup button while a Need is unmet. Changes save as they are made. Its Size option selects Small, Medium or Large.
_Avoid_: Settings panel

**Size**:
One of a Widget's three declared scales, Small, Medium or Large. Each scale sets the Widget's type and icons. A new Widget starts at Medium.

**Need**:
Something that must be true before a Widget can show its content, such as a granted permission or chosen place. A Widget lists its Needs in order.
_Avoid_: Requirement, prerequisite

**Setup button**:
The button a Widget shows in place of its content while a Need is unmet. Pressing it meets the next Need: it asks for a permission or opens the Widget's options at what is missing.
_Avoid_: Call to action, CTA, onboarding button

**Source**:
Where a Widget's data comes from, such as a weather service. One shared loader fetches, caches and refreshes Sources.
_Avoid_: Provider, feed, data fetcher

**Connection**:
The link between a Lander account and one Google account, held by Lander's server. An account can have several.
_Avoid_: Integration, linked account

**Google calendar**:
A calendar in a person's Google account, read through a Connection. The Widget that shows events from them is the Calendar.
_Avoid_: Integration, linked account

**Page-wide value**:
A setting shared by the whole page that Widgets can show as one of their options, such as 12- or 24-hour time. Changing it on one Widget changes it everywhere.
_Avoid_: Global option, shared option

**Waiting options**:
Options carried over from the settings (or the defaults) for a Widget type that was off, used for the first one added. That Widget gets them, then they are removed from the waiting options.
_Avoid_: Pending options

**Widget limit**:
The number of Widgets a free user may place in Slots at once (8). A paying user has no Widget limit; they may add while a Slot has room and the Layout can still be stored. Each drawable Widget counts as one, at any size. A malformed Widget that is kept but not drawn does not count. A Layout already over the limit loads whole; only adding stops.
_Avoid_: Cap, quota

**Background**:
The page behind the Widgets: either the photo currently shown or a colour chosen in Background settings.
_Avoid_: Wallpaper

**Lander photo**:
One from the photo list on logankuzyk.com.
_Avoid_: Site photo, stock photo

**Own photo**:
A photo the person uploaded to their account, shown only to them.
_Avoid_: Custom photo, upload, wallpaper

**Favourite**:
A photo marked to be included in the Favourites photo pool. Its id is kept even when the photo is temporarily absent from the current photo list.
_Avoid_: Saved photo

**Pattern tag**:
A photo tag marked `optIn` by the website. Photos with a Pattern tag are left out of All and can be included by choosing one of their tags.
_Avoid_: Pattern category

**Walk**:
The guided tour through actions on the page and in the settings panel.
_Avoid_: Tutorial mode

**New mark**:
The small indicator beside a new feature until it has been shown once.
_Avoid_: Badge

**Run**:
One active Walk or update callout flow, made up of ordered stops.
_Avoid_: Session

**Lander Plus**:
The paid plan, billed monthly or yearly.
_Avoid_: Pro, premium, paid tier (on the page)

**Entitlement**:
What the server says an account has paid for: its state, its plan and the dates that go with them. It belongs to the account, not to the email or customer Stripe holds.
_Avoid_: Licence, subscription (which is Stripe's record)

**Lapse**:
When a paid plan has ended. What the user made is kept and adding stops. It begins when Stripe stops retrying a failed payment, when a cancelled plan's paid period ends, or at a full refund or a lost card dispute.
_Avoid_: Expiry, downgrade

**Offer**:
Whether the page may show Lander Plus for sale. Closing it hides every way to buy and takes nothing from accounts that have paid.
_Avoid_: Paid flag

**Preview account**:
An account the server marks to see the Offer while it is closed for everyone else.
_Avoid_: Test account, beta user

**Complimentary plan**:
Lander Plus given to an account without payment.
_Avoid_: Free plan
