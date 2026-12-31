# Store listing refresh

Owner checklist for the 0.3.0 store refresh. Agents draft the words and make the images; the owner approves them, fills in the forms and publishes. Nothing is published by this document.

The words, the suggested form answers and the images are on the roadmap tickets LR-268 (text) and LR-269 (images).

## Name

From the accounts release the extension is called "Lander Tab" in the stores and the browser's list of extensions. The page, the listing text and "Lander Plus" keep saying "Lander".

- **Chrome and Edge** take the name from the manifest's `name` in `wxt.config.ts`, so it changes with the upload.
- **Firefox** keeps the listing's name separately: change it on the add-on's listing page too.
- **Images:** look at the promo tile and the marquee. Where the name is the product's title, use "Lander Tab".

## Text

- **Short description:** the manifest's `description` in `wxt.config.ts`. Chrome and Edge show it as the summary and it can't be edited in their dashboards. Chrome allows 132 characters. Firefox keeps its own summary (up to 250 characters), so paste the same words there.
- **Full description:** one plain text for all three stores. Chrome and Edge show Markdown marks as they are typed, so leave them out. Edge needs at least 250 characters.
- Name the Widgets as the Add menu does: Clock, Analog clock, Date, Weather, Bookmarks, Quick dial. Photo details is not a Widget.
- Widgets go in nine Slots on the page and stack in each. There is no grid.
- Remove "Lander collects no data" and "it only downloads the photo list and the photos themselves" from the live Chrome and Firefox descriptions. The Weather sends a place to Open-Meteo, and Quick dials and Bookmarks load icons from their sites.
- No claims about users, ratings, press or awards.

## Images

PNG or JPEG at exact sizes, with square corners and nothing transparent. Show the real extension, only Lander's own photos and no other company's logo.

- **Five screenshots, 1280 by 800.** Chrome takes up to five, Edge up to six, and Firefox recommends the same size. Replace every 0.2.x picture: the old settings panel had Clock and Weather tabs that are gone.
- **Small promo tile, 440 by 280**, for Chrome and Edge. It has to work at half size, so few words.
- **Marquee, 1400 by 560**, for Chrome, and Edge's large promotional tile. Edge takes PNG only.

## Forms

- **Chrome and Edge, privacy practices:** match `PRIVACY.md`, in particular what the Weather Widget sends (a place, rounded to about a kilometre, to Open-Meteo and, for the device's position, to BigDataCloud). Chrome's page for 0.2.3 lists "User activity"; the data the Weather sends is location.
- **Permissions to justify:** `storage`, and the optional `bookmarks`. There are no host permissions and no remote code.
- **Firefox, data collection:** comes from the manifest's `data_collection_permissions`: `locationInfo` is optional and nothing is required. Nothing is sent until the person agrees.
- **Privacy policy:** Chrome links to `PRIVACY.md` on `main`, so the phase has to be merged before the forms are sent. Firefox's listing has no privacy policy yet: add it.

## Release notes for 0.3.0

For Firefox's version notes, and for Edge's certification notes. Cover Widgets in nine Slots, Edit mode, options beside each Widget, the four new Widgets, favourite photos, solid colour Backgrounds and the optional Bookmarks permission.
