# Privacy Policy

_Last updated: [[DATE OF THE RELEASE]]_

Lander is a browser extension that replaces your new tab page with photography from [logankuzyk.com](https://logankuzyk.com). This policy covers the extension on the Chrome Web Store, Firefox Add-ons and Microsoft Edge Add-ons.

## In short

An account is optional. This policy has two parts:

- **[Without an account](#without-an-account)**, Lander stores nothing about you. Your settings and Layout stay in your browser. If you add the Weather Widget, it sends the place you choose to Open-Meteo to get a forecast and, if it follows your location, sends your rounded position to Open-Meteo and to BigDataCloud (for the name of the town).
- **[If you sign in](#if-you-sign-in)**, Lander's server stores your email address, your settings and your Layout, to keep them the same in the browsers you sign in on. You can delete them at any time.

With or without an account, Lander has no analytics, advertising or tracking, and never sells your information.

## Without an account

This part is true for everyone. What changes when you sign in is in the next part.

### What Lander stores in your browser

Lander uses the browser's extension storage (the `storage` permission) to keep:

- **Your settings**: how photos rotate, which tags or photo you picked, font, dimming and page-wide values such as 12- or 24-hour time. They also still hold a clock block and a weather block: if you set up the clock or the weather in an earlier version, the choices you made then, including the place you picked and whether the weather followed your location, and otherwise the defaults. This version does not rewrite those blocks.
- **Your Layout**: which Widgets you put on the page, their positions and sizes, and their options, including Weather options such as place, units and display choices. Your settings and Layout are kept in the browser's synced storage, so if you are signed in to your browser with sync turned on, your browser carries them between your devices. That sync is run by your browser vendor (for example Google, Mozilla or Microsoft) under their privacy policy. Lander does not receive this data unless you sign in to a Lander account.
- **Your favourite photos**: the ids of photos you mark as favourites are kept in browser sync storage, like your settings, so they are available on your other devices.
- **Your Background choice**: the colour you choose is kept in browser sync storage, like your settings.
- **Quick dial icons you upload**: small copies of the images you choose, kept in synced storage with your Quick dial so they are available on your other devices. They are not sent to Lander unless you sign in, and never to another service.
- **Which welcome and update notes you have seen**, so each is shown once. This is kept in synced storage too, with a copy on your device for a new install until you have answered the welcome.
- **A cached copy of the photo list**, so the new tab loads quickly and works offline.
- **The weather for each place you use**, cached on your device so it does not need to be fetched in every new tab. These are not synced.
- **Your device's last position, rounded to about a kilometre, with the name of the town**, only if a Weather follows your location. This is not synced.
- **Which photo is showing** and which are up next, so the rotation continues where it left off.

All of this stays on your device (and in your browser's sync, if you use it). Uninstalling the extension deletes it from your device.

### Network requests

Without an account, Lander makes only these requests:

- It **downloads the photo list** from `https://logankuzyk.com/new-tab/photos.json`, at most about every six hours.
- It **loads photo images** from the addresses in that list, which are hosted by logankuzyk.com.
- When a **Quick dial Widget** is on the page, it may load its site's icon from `https://<site-host>/favicon.ico`, directly and without a referrer. It does not if you upload an icon or turn the icon off.
- When the **Bookmarks Widget** is on the page, it may load each bookmark site's icon from `https://<site-host>/favicon.ico`, directly and without a referrer. Lander reads bookmarks on this device only after you grant the optional `bookmarks` permission, uses each bookmark's address only to load its site's icon, and does not send bookmark data anywhere. No host permission or third-party icon service is used. If no icon is available, Lander draws a letter instead.

If you add the Weather Widget, it also makes these requests to [Open-Meteo](https://open-meteo.com/), a free weather service:

- It **searches for a place** as you type in the Weather Widget's place box: once the typing pauses for about a third of a second and there are at least two characters, one request for each pause. The request carries the text you have typed and your browser's language.
- It **downloads the forecast** for the place the Weather is set to, at most about every half hour. The request carries that place's coordinates, rounded to about a kilometre, and your choice of Celsius or Fahrenheit.

How the place is chosen:

- **A place you search for**: the place you pick from the results is the one whose forecast is shown.
- **"Current location"**: choosing it in the place box asks the browser for permission to read your device's location (the browser's own prompt). A Weather that follows your location also shows a Setup button, "Allow location", when this device has not allowed it (the setting is synced and the permission is not); the button asks the browser, and Lander never asks on its own.
- **Following your location**: Lander then reads your device's location when a new tab opens and about every half hour while it stays open, so the weather follows you. Coordinates are rounded to about a kilometre before they are sent to Open-Meteo as the place to forecast and, to look up the name of the town you are in, to [BigDataCloud](https://www.bigdatacloud.com/) (`api-bdc.io`) along with your browser's language. The town lookup is made only when the position is new (about 5 kilometres from the last one) or the town's name is missing. The last position and the town's name are kept on your device only, are not synced, and are replaced as you move.
- Lander never reads your device's location unless a Weather is set to use it.

Other things about the weather requests:

- **Firefox** asks you to agree to Lander sending location information. That is a separate agreement from the device's location permission, and it is the first thing a Weather needs, whether it uses a place you picked or follows your location. A Setup button, "Allow sending your place", on the Weather (and the same button in its options) asks for it. Until you agree, Lander sends nothing for that Weather: no place search, no forecast and no town lookup, and it does not read your position.
- You can grant or revoke the Bookmarks permission and Firefox's agreement to send your Weather place, and review your Location permission, in Settings under Permissions.
- **Other devices**: Chrome and Edge have no such prompt, so the agreement is met at once there. A Weather you add on one device with a place chosen is part of your synced Layout, so on every other device signed in with sync it starts fetching its forecast for that place from Open-Meteo, with nothing to do on that device. Only Firefox, and a Weather that follows your location (each device must allow it), wait for something on the device itself.
- **Cache**: forecasts are cached on your device for each place the Layout uses, and readings for places no longer used are removed. A single reading saved by version 0.2.x is no longer used; it stays in your browser's local storage until you uninstall the extension.
- **No Weather, no requests**: when Weather is not in your Layout, no weather requests are made.
- **Other services**: the photo list, which is published by logankuzyk.com, can switch Weather off or point the forecast, place search and town name requests at a different service, if Open-Meteo or BigDataCloud stops being available. Those requests would then carry the same information to that service instead, always over an encrypted (https) connection; this policy will be updated if that happens. Open-Meteo's handling of the requests is covered by [its own terms and privacy policy](https://open-meteo.com/en/terms).

Apart from the place you pick for the weather, and the site whose icon a Quick dial or Bookmarks Widget loads, these requests carry nothing about you, your settings or your browsing. As with any website visit, the servers that answer them can see standard request information such as your IP address and browser user agent. It is used only to serve the files, and is not used to identify or track you. The photo list and photos come from logankuzyk.com, whose web server keeps ordinary logs of these requests.

Lander does not read your browsing history, the pages you visit, your tabs or any other data in your browser.

## If you sign in

Nothing in this part happens until you enter your email address in Settings, under Account, and press **Send code**. Firefox then also asks you to agree to Lander sending personally identifying information, authentication information and location; if you refuse, nothing is sent.

### What Lander's server stores

- **Your email address**, to send you a sign-in code and to know your account by. It receives sign-in codes and nothing else.
- **Your page**: the settings, Layout, Background choice, favourite photos, uploaded Quick dial icons and the notes you have seen, all as described above. The Layout includes the options of your Widgets, such as the place you picked for the Weather (its name and coordinates), the web addresses and names of your Quick dials, and the name of the bookmark folder you chose. The bookmarks themselves are never sent, and neither is your device's position.
- **Each browser you are signed in on**: the browser and operating system, from the user agent your browser sends, when it signed in and when it was last used, and the token that keeps it signed in. It has no IP address.
- **The one-time code**, in a form it cannot be read back from, for five minutes or until you use it.
- **Fingerprints of earlier versions of your page**: one-way hashes and random ids of recent changes, kept so that an old copy does not replace a newer one. Your page cannot be read back from them.

It does not store passwords (there are none), your name, your browsing, or anything about how you use the extension.

### What it is used for

Only to sign you in, to keep your page the same in your browsers, to show and remove the browsers you are signed in on, and to keep to the limit of three. It is not used for advertising, is not sold, and is shared only with the services below.

### Who receives it

- **[OVH](https://www.ovhcloud.com/)** hosts the server, in Canada.
- **[Cloudflare](https://www.cloudflare.com/)** stands in front of the server and so handles every request to it, including your IP address, and stores the nightly backups in [[R2 LOCATION]].
- **[Resend](https://resend.com/)** sends the sign-in email, so it receives your email address and the code. It keeps sent email for 30 days, in [[RESEND REGION]].
- **Your browser vendor**, if your browser's own sync is on, which carries the same settings as it does without an account.

### How long it is kept

- Your account and page, until you delete the account. An account that no browser has used for 12 months is deleted, without a warning.
- A browser you are signed in on, until you sign out there, remove it from another browser, or do not open a new tab in it for 60 days.
- An uploaded icon, for 7 days after your Layout stops using it.
- Nightly backups, for 30 days, and the hosting provider's own backup of the server, for a day. After you delete your account it can remain in a backup until then. A random id of the deleted account is kept for 30 days, so that restoring a backup does not bring the account back.
- The server keeps no log of IP addresses. It uses your address in memory for about a minute, to limit how many codes can be asked for.

### Your choices

- **See and correct** what is stored: it is your page and the list of browsers in Settings, under Account.
- **Delete it**: press **Delete account** in Settings, under Account, or write to [privacy@logankuzyk.com](mailto:privacy@logankuzyk.com) from the account's address. This deletes the server's copy; every browser keeps its own page.
- **Get a copy**, or ask anything else about your information, by writing to the same address. You get an answer within 30 days.
- **Stop**: sign out in Settings, under Account. In Firefox you can also withdraw the agreement in `about:addons`, after which that browser stops syncing.
- You can complain to the data protection authority where you live.

### Security

Every request to the server is encrypted (https). There is no password to steal: a code works once, for five minutes. The token that keeps a browser signed in is kept in the extension's own storage on that device, is not synced, and stops working when you sign out. Backups are private. No system is perfectly secure.

### Chrome Web Store

The use of information received from Google APIs will adhere to the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq), including the Limited Use requirements.

## Links

The photo details include links to the photo's page on logankuzyk.com and, for some photos, to a page where you can buy a print. The Weather Widget's options show a "Weather data by Open-Meteo.com" link to the Open-Meteo website. Nothing is sent until you click one of these links. Once you do, you are on that website and its own privacy policy applies.

## Children

Lander is not directed at children under 13. If an account turns out to belong to a child under 13, it is deleted.

## Changes

If this policy changes, the new version will be published here with a new "Last updated" date. The history of every change is available in this repository.

## Contact

Write to [privacy@logankuzyk.com](mailto:privacy@logankuzyk.com) about this policy or your information. Other questions can be asked by [opening an issue](https://github.com/logankuzyk/lander-ntp/issues) on GitHub, which is public.
