# lander-ntp

A minimal new tab page showing photography from [logankuzyk.com](https://logankuzyk.com), with Widgets you choose, photo details, and a gallery. Choose a photo or solid colour in Background, and mark photos as favourites for cycling or to view in the gallery.

Widgets sit in nine Slots: the corners, the sides, the top and bottom, and the centre of the page. In Edit mode, drag them between Slots, add new ones, and remove them. The Widgets section of Settings does the same from a list. Widgets in one Slot stack; when a window is too small for them they shrink together, and then the page scrolls. You can have up to eight. In Settings → Widgets, choose Small, Medium or Large to resize all Widgets together. Medium is the default.

| Widget       | What it shows                                                                          |
| ------------ | -------------------------------------------------------------------------------------- |
| Clock        | The time, with seconds and the date if you like. Biggest in the centre.                |
| Analog clock | A dial with one of three faces.                                                        |
| Date         | A line, a day card, this week or this month.                                           |
| Weather      | The temperature now, and as many other lines as you turn on.                           |
| Bookmarks    | A folder of bookmarks as a list: 8, 16 or all of them.                                 |
| Quick dial   | One site, with its icon or one you upload. Neighbours in the middle column form a row. |

Bookmarks shows a folder from this device's browser bookmarks. Choosing a folder requests the optional bookmarks permission; the selected folder is part of the synced Layout, but permission is per device.

An optional account keeps your Layout, background, favourites and settings the same in up to three browsers. It is signed in to with a code sent by email.

Built with [WXT](https://wxt.dev) and Preact for Chrome, Firefox and Edge.

## Keyboard editing

In Edit mode, Tab moves between Widgets. Enter picks up the focused Widget and the arrow keys move it: up and down through every place in its column, left and right to the next column. Enter puts it down, and Escape puts it back. O opens a Widget's options, and Delete removes it.

## Install

- [Chrome Web Store](https://chromewebstore.google.com/detail/lander/ocglhjclnhfbgbccffinhioaangigioa)
- [Firefox Add-ons](https://addons.mozilla.org/en-US/firefox/addon/lander-ntp/)

## Development

```bash
npm install
npm run dev          # Chrome (same as dev:chrome)
npm run dev:firefox  # Firefox
npm run dev:edge     # Edge
```

`npm run dev` opens a separate Chrome window with the extension loaded; open a new tab to see it. Changes reload as you save. That window keeps its own profile in `.wxt/chrome-profile`, so your settings carry over between runs. `npm run clean` deletes it (and the build output) to start again from a fresh install. That is also how to see the welcome again: it is shown once, to a new install. To see it (or a feature callout) without starting over, run `chrome.storage.sync.remove('onboarding')` in the new tab's console and reload the extension from `chrome://extensions`, which counts as an update; set `{ onboarding: { dismissed: [], welcomed: false } }` instead for the welcome.

To use a different browser binary or other [web-ext options](https://wxt.dev/guide/essentials/config/browser-startup.html), create a `web-ext.config.ts`. It's gitignored, and overrides the defaults in `wxt.config.ts`:

```ts
import { defineWebExtConfig } from 'wxt'

export default defineWebExtConfig({
  binaries: {
    chrome: '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary',
  },
})
```

To look at one part of the page on its own, run Storybook:

```bash
npm run storybook        # http://localhost:6006
npm run storybook:build  # static build, into storybook-static/
```

Stories sit beside their component as `*.stories.tsx`. They run without the extension: storage is WXT's in-memory fake, cleared before each story, and photos are three small ones from logankuzyk.com committed in `.storybook/public/story-photos/`, so nothing is fetched. The **Font** menu in the toolbar switches the display font.

`npm run build:chrome` and `npm run zip:chrome` (and the `firefox`/`edge` versions) build for one browser, into `.output/`. To try a build in your everyday Chrome, open `chrome://extensions`, turn on **Developer mode**, then **Load unpacked** and pick `.output/chrome-mv3`.

Photos come from `https://logankuzyk.com/new-tab/photos.json` (photos with **Show in new tab** ticked in the website admin). To use a local copy of the website instead, create `.env.local`:

```bash
WXT_PHOTO_MANIFEST_URL=http://localhost:3000/new-tab/photos.json
WXT_SERVER_URL=http://localhost:3000
```

`WXT_SERVER_URL` overrides the account server address. For local account development, run the
server on port 3000 and set this value in `.env.local`; the extension uses the production HTTPS
address otherwise.

The Weather Widget asks [Open-Meteo](https://open-meteo.com/) directly. If that ever has to change, the same manifest can carry an optional `weather` block, which installed versions pick up with their next manifest refresh:

```json
"weather": {
  "enabled": true,
  "forecastUrl": "https://example.com/v1/forecast",
  "placeNameUrl": "https://example.com/data/reverse-geocode-client",
  "searchUrl": "https://example.com/v1/search"
}
```

Each key is optional. A replacement address must be https, answer the same query parameters in Open-Meteo's response shape, and send `Access-Control-Allow-Origin: *`. `placeNameUrl` is where the name of the town at the device's position is looked up (it defaults to BigDataCloud's). `"enabled": false` stops the weather's requests; a Weather already on the page stays, and its box says "Switched off for now".

## Privacy

Without an account, Lander stores nothing about you. An optional account stores your email address, settings and Layout to sync them. The Weather Widget asks [Open-Meteo](https://open-meteo.com/) for your chosen place's forecast, and shows its data (CC BY 4.0); icons are from [Lucide](https://lucide.dev) (ISC). See [PRIVACY.md](PRIVACY.md) for more information.
