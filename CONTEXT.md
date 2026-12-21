# Lander NTP

A new tab page that shows a full-screen photo or solid colour Background with Widgets on a Grid.

## Language

**Widget**:
Something the user places on the Grid and configures, such as a Clock or Weather.
_Avoid_: Component, tile, card

**Grid**:
The 12 by 8 area of the page where Widgets are placed and aligned. It excludes the Bottom bar.
_Avoid_: Canvas, board

**Layout**:
The Widgets a user has placed on the Grid, with their places, sizes and options. It is one synced item and is the same on every device.
_Avoid_: Arrangement, dashboard

**Bottom bar**:
The fixed strip along the bottom of the page holding the photo credit and the page's buttons. It belongs to the page, not to the user's Layout.
_Avoid_: Footer, controls, toolbar

**Edit mode**:
How the page is while the user arranges it: the Grid shows a dot at every cell corner and each Widget sits in a frame with its name. Entered with the Edit button in the Bottom bar or the E key, and left with Done, E or Escape. It belongs to the open tab and is never stored, so every new tab starts out of it.
_Avoid_: Design mode, layout mode

**Add menu**:
The menu opened by Add in the Bottom bar while in Edit mode. It lists Widgets that can be added to the Grid and explains when an item is unavailable.
_Avoid_: Widget picker

**Options popover**:
A Widget's options shown in a popover beside it. It opens from the Widget's options button in Edit mode or from its Setup button while a Need is unmet. Changes save as they are made. Its Size option selects Small, Medium or Large.
_Avoid_: Settings panel

**Size**:
One of a Widget's three declared sizes, Small, Medium or Large. A new Widget starts at Medium. In Edit mode, `-` and `+` choose the next available smaller or larger size.

**Need**:
Something that must be true before a Widget can show its content, such as a granted permission or chosen place. A Widget lists its Needs in order.
_Avoid_: Requirement, prerequisite

**Setup button**:
The button a Widget shows in place of its content while a Need is unmet. Pressing it meets the next Need: it asks for a permission or opens the Widget's options at what is missing.
_Avoid_: Call to action, CTA, onboarding button

**Source**:
Where a Widget's data comes from, such as a weather service. One shared loader fetches, caches and refreshes Sources.
_Avoid_: Provider, feed, data fetcher

**Page-wide value**:
A setting shared by the whole page that Widgets can show as one of their options, such as 12- or 24-hour time. Changing it on one Widget changes it everywhere.
_Avoid_: Global option, shared option

**Waiting options**:
Options carried over from the settings (or the defaults) for a Widget type that was off, used for the first one added. That Widget gets them, then they are removed from the waiting options.
_Avoid_: Pending options

**Widget limit**:
The number of Widgets the user may place on the Grid at once (8). Each Widget the page draws counts as one, at any size; one that is kept but never drawn (malformed, or with no free place) does not, since it has no × to remove it by. A Layout already over it loads whole; only adding stops.
_Avoid_: Cap, quota

**Background**:
The page behind the Widgets: either the photo currently shown or a colour chosen in Background settings.
_Avoid_: Wallpaper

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
