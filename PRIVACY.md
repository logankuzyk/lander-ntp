# Privacy Policy

_Last updated: [[DATE OF THE RELEASE]]_

Lander is a browser extension that replaces your new tab page with photography from [logankuzyk.com](https://logankuzyk.com). This policy covers the extension on the Chrome Web Store, Firefox Add-ons and Microsoft Edge Add-ons.

## In short

An account is optional. This policy has three parts:

- **[Without an account](#without-an-account)**, Lander has no copy of your page and stores nothing about you. Your settings and Layout are kept in your browser, and in its own sync if you use it. Lander loads its photos from logankuzyk.com, and the icons of the sites on your Quick dials and Bookmarks from those sites. If you add the Weather Widget, it sends the place you choose to Open-Meteo to get a forecast and, if it follows your location, sends your rounded position to Open-Meteo and to BigDataCloud (for the name of the town).
- **[If you sign in](#if-you-sign-in)**, Lander's server stores your email address, your settings and your Layout, to keep them the same in the browsers you sign in on. You can delete them at any time.
- **[If your account has Lander Plus](#if-your-account-has-lander-plus)**, the server also stores the state of your plan, the photos you add as backgrounds, and what it needs to show your Google calendars. Your calendar's events never reach it, and neither do your card details.

With or without an account, Lander has no analytics, advertising or tracking, and never sells your information.

## Without an account

This part is true for everyone. What changes when you sign in is in the next part.

### What Lander stores in your browser

Lander uses the browser's extension storage (the `storage` permission) to keep:

- **Your settings**: how photos rotate, which tags or photo you picked, font, dimming and page-wide values such as 12- or 24-hour time. They also still hold a clock block and a weather block: if you set up the clock or the weather in an earlier version, the choices you made then, including the place you picked and whether the weather followed your location, and otherwise the defaults. This version changes those blocks only for the choice of a 12- or 24-hour clock.
- **Your Layout**: which Widgets you put on the page, their positions and sizes, and their options, including Weather options such as place, units and display choices. Your settings and Layout are kept in the browser's synced storage, so if you are signed in to your browser with sync turned on, your browser carries them between your devices. That sync is run by your browser vendor (for example Google, Mozilla or Microsoft) under their privacy policy. Lander does not receive this data unless you sign in to a Lander account.
- **Your favourite photos**: the ids of photos you mark as favourites are kept in browser sync storage, like your settings, so they are available on your other devices.
- **Your Background choice**: the colour you choose is kept in browser sync storage, like your settings.
- **Quick dial icons you upload**: small copies of the images you choose, kept in synced storage with your Quick dial so they are available on your other devices. Lander's server gets them only if you sign in.
- **Which welcome and update notes you have seen**, so each is shown once. This is kept in synced storage too, with a copy on your device for a new install until you have answered the welcome.
- **A cached copy of the photo list**, so the new tab loads quickly and works offline.
- **The weather for each place you use**, cached on your device so it does not need to be fetched in every new tab. These are not synced.
- **Your device's last position, rounded to about a kilometre, with the name of the town**, once a Weather has followed your location. This is not synced. It stays until a newer position replaces it or you uninstall the extension, even if you remove that Weather.
- **Which photo is showing** and which are up next, so the rotation continues where it left off.

All of this stays on your device (and in your browser's sync, if you use it). Uninstalling the extension deletes it from your device.

### Network requests

Without an account, Lander makes only these requests:

- It **downloads the photo list** from `https://logankuzyk.com/new-tab/photos.json`, at most about every six hours. The list also says which features are switched on, and whether Lander Plus is on offer.
- It **loads photo images** from the addresses in that list, which are hosted by logankuzyk.com.
- When a **Quick dial Widget** is on the page, it may load its site's icon from `https://<site-host>/favicon.ico`, directly and without a referrer. It does not if you upload an icon or turn the icon off.
- When the **Bookmarks Widget** is on the page, it may load each bookmark site's icon from `https://<site-host>/favicon.ico`, directly and without a referrer. Lander reads bookmarks on this device only after you grant the optional `bookmarks` permission, and uses them to show the links and to load their icons. Asking a site for its icon tells that site that your browser asked for it. Your list of bookmarks is not sent anywhere. No host permission or third-party icon service is used. If no icon is available, Lander draws a letter instead.

If you add the Weather Widget, it also makes these requests to [Open-Meteo](https://open-meteo.com/), a free weather service:

- It **searches for a place** as you type in the Weather Widget's place box: once the typing pauses for about a third of a second and there are at least two characters, one request for each pause. The request carries the text you have typed and your browser's language.
- It **downloads the forecast** for the place the Weather is set to, about every half hour, and sooner if a request failed. The request carries that place's coordinates, rounded to about a kilometre, and your choice of Celsius or Fahrenheit.

How the place is chosen:

- **A place you search for**: the place you pick from the results is the one whose forecast is shown.
- **"Current location"**: choosing it in the place box asks the browser for permission to read your device's location (the browser's own prompt). A Weather that follows your location also shows a Setup button, "Allow location", when this device has not allowed it (the setting is synced and the permission is not); the button asks the browser, and Lander never asks on its own.
- **Following your location**: Lander then reads your device's location when a new tab opens and about every half hour while it stays open, so the weather follows you. Coordinates are rounded to about a kilometre before they are sent to Open-Meteo as the place to forecast and, to look up the name of the town you are in, to [BigDataCloud](https://www.bigdatacloud.com/) (`api-bdc.io`) along with your browser's language. The town lookup is made when you choose "Current location", and after that when you have moved about 5 kilometres or the town's name is missing. The last position and the town's name are kept on your device only, are not synced, and are replaced as you move.
- Lander reads your device's location only for a Weather that is set to use it, or once when you press **Grant** beside Location in Settings, under Permissions. That time the position is not kept or sent.

Other things about the weather requests:

- **Firefox** asks you to agree to Lander sending location information. That is a separate agreement from the device's location permission, and it is the first thing a Weather needs, whether it uses a place you picked or follows your location. A Setup button, "Allow sending your place", on the Weather (and the same button in its options) asks for it. Until you agree, Lander sends nothing for that Weather: no place search, no forecast and no town lookup, and it does not read your position. The same agreement is part of what Firefox asks when you sign in to an account, so agreeing there also lets your Weather send its place.
- You can grant or revoke the Bookmarks permission and Firefox's agreement to send your Weather place, and review your Location permission, in Settings under Permissions. Taking back the agreement to send your Weather place also signs that browser out of your Lander account; nothing on the server is deleted.
- **Other devices**: Chrome and Edge have no such prompt, so the agreement is met at once there. A Weather you add on one device with a place chosen is part of your synced Layout, so on every other device signed in with sync it starts fetching its forecast for that place from Open-Meteo, with nothing to do on that device. Only a Firefox where you have not agreed yet, and a Weather that follows your location (each device must allow it), wait for something on the device itself.
- **Cache**: forecasts are cached on your device for each place the Layout uses, and readings for places no longer used are removed. A single reading saved by version 0.2.x is no longer used; it stays in your browser's local storage until you uninstall the extension.
- **No Weather, no requests**: when Weather is not in your Layout, no weather requests are made.
- **Other services**: the photo list, which is published by logankuzyk.com, can switch Weather off or point the forecast, place search and town name requests at a different service, if Open-Meteo or BigDataCloud stops being available. Those requests would then carry the same information to that service instead, always over an encrypted (https) connection; this policy will be updated if that happens. Open-Meteo's handling of the requests is covered by [its own terms and privacy policy](https://open-meteo.com/en/terms).

Apart from what is listed above, Lander adds nothing about you, your settings or your browsing to these requests. As with any website visit, the servers that answer them can see standard request information such as your IP address and browser user agent, and your browser may send a site its own cookies when it loads that site's icon. The photo list and photos come from logankuzyk.com, whose web server keeps ordinary logs of these requests; they are not used to identify or track you. The other servers follow their own privacy policies.

Apart from your bookmarks, if you allow it, Lander does not read your browsing history, the pages you visit, your tabs or any other data in your browser.

## If you sign in

Nothing in this part happens until you choose to sign in, enter your email address and press **Send code**. Firefox then also asks you to agree to Lander sending personally identifying information, authentication information and location; if you refuse, nothing is sent.

### What Lander's server stores

- **Your email address**, to send you a sign-in code and to know your account by. It receives sign-in codes and nothing else from Lander.
- **Your page**: the settings, Layout, Background choice, favourite photos, uploaded Quick dial icons and the notes you have seen, all as described above. The Layout includes the options of your Widgets, such as the place you picked for the Weather (its name and coordinates), the web addresses and names of your Quick dials, and the name of the bookmark folder you chose. The bookmarks themselves are never sent, and neither is your device's position. If you set up the weather in an earlier version, the place you picked then is part of your settings and is sent too, even with no Weather on your page.
- **Each browser you are signed in on**: its user agent (a line your browser sends that names the browser, its version and your operating system), when it signed in and when it was last used, and the token that keeps it signed in. No IP address is stored. A browser over the limit that waits for a place is stored in the same way for up to 15 minutes.
- **The sign-in code**, scrambled with a key only the server has, beside your email address. It works once, for five minutes. If you do not use it, it is cleared the next night.
- **Fingerprints of earlier versions of your page**: one-way hashes and random ids of recent changes, kept so that an old copy does not replace a newer one. Your page cannot be read back from them.

It does not store passwords (there are none), your name or your browsing, and nothing about how you use the extension beyond what is listed here. For each request, the server's log has the kind of request, the result and how long it took, and nothing that identifies you. What it can have for an account with Lander Plus is [below](#the-servers-log).

### What your browser keeps

A signed-in browser keeps your email address, its sign-in token, a copy of your page as the server last had it, and any changes it has not sent yet. Signing out removes the token. The email address and the copy stay in that browser until you delete the account there, sign in as someone else or uninstall the extension.

Your other signed-in browsers show the same page, so they also ask for the forecast of your places and the icons of your sites.

### What it is used for

Only to sign you in, to keep your page the same in your browsers, to show and remove the browsers you are signed in on, and to keep to the limit on how many (three, or ten with Lander Plus). It is not used for advertising, is not sold, and is shared only with the services below and, with Lander Plus, with those in [its own part](#if-your-account-has-lander-plus).

### Who receives it

With Lander Plus, Stripe and Google too, as [its own part](#if-your-account-has-lander-plus) says.

- **[OVH](https://www.ovhcloud.com/)** hosts the server, in Canada.
- **[Cloudflare](https://www.cloudflare.com/)** stands in front of the server and so handles every request to it, including your IP address, and stores the nightly backups in [[R2 LOCATION]].
- **[Resend](https://resend.com/)** sends the sign-in email, so it receives your email address and the code. It keeps sent email for 30 days, in [[RESEND REGION]].
- **Your browser vendor**, if your browser's own sync is on, which carries the same settings as it does without an account.

### How long it is kept

- Your account and page, until you delete the account. An account that no browser has used for 12 months is deleted, without a warning, unless it has Lander Plus.
- A browser you are signed in on, until you sign out there, remove it from another browser, or do not open a new tab in it for 60 days.
- **If you uninstall the extension while signed in**, that browser stays on your list, and keeps its place, for up to 60 days. Your account is not deleted. To remove your data, delete the account first.
- An uploaded icon, for 7 days after your Layout stops using it.
- Nightly backups, for 30 days, and the hosting provider's own backup of the server, for a day. After you delete your account it can remain in a backup until then. A random id of the deleted account is kept for 30 days, so that restoring a backup does not bring the account back.
- The server keeps no log of IP or email addresses. It holds both in memory for a short time when a code is asked for, to limit how many can be sent.

### Your choices

- **See and correct** your page by using it, and see the browsers you are signed in on in Settings, under Account. To see everything that is stored, ask for a copy.
- **Delete it**: press **Delete account** in Settings, under Account, and type your email address to confirm, or write to [privacy@logankuzyk.com](mailto:privacy@logankuzyk.com) from the account's address. This deletes the server's copy; every browser keeps its own page.
- **Get a copy**, or ask anything else about your information, by writing to the same address. You get an answer within 30 days.
- **Stop syncing**: sign out in Settings, under Account. In Firefox you can also withdraw the agreement in `about:addons`, which signs that browser out. Neither deletes anything from the server: for that, delete the account.
- You can complain to the data protection authority where you live.

### Security

Every request to the server is encrypted (https). There is no password to steal: a code works once, for five minutes. The token that keeps a browser signed in is kept in the extension's own storage on that device, is not synced, and stops working when you sign out, or if you are offline then, once your browser can tell the server. Backups are private. No system is perfectly secure.

### Chrome Web Store

The use of information received from Google APIs will adhere to the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq), including the Limited Use requirements.

## If your account has Lander Plus

[[THIS PART WAITS FOR LOGAN'S APPROVAL]]

Lander Plus is the paid plan of Lander. This part is about an account that has it or had it, and comes on top of the part above. For any other account nothing in it happens, except that Stripe is told who you are as soon as you press **Continue to Stripe**.

### Paying

You pay on Stripe's own page, and [Link](https://link.com/), which is part of [Stripe](https://stripe.com/), is the seller. **Your card details go to Stripe. Lander never receives them.**

- **What Stripe gets from Lander**, when you press **Continue to Stripe**: your email address, the plan you chose and the random id of your Lander account. What you enter on Stripe's page goes to Stripe alone, under [its own privacy policy](https://stripe.com/privacy).
- **What Lander's server stores**: which plan it is, whether it is paid, late or ended, the dates it renews, ends or was refunded, and the ids that Stripe has for you and your subscription. If you were given Lander Plus without paying, it stores that and why. If an account pays for two subscriptions, the owner of Lander gets an email with the ids of both, to refund one, and the server stores that it was sent. All of this is deleted with your account. An account with a subscription is deleted only once Stripe has cancelled it.
- **What your browser keeps**: which plan it is and its dates, until you sign out.
- **What the owner of Lander can see at Stripe**: your payments and the details that Stripe shows to sellers, to answer you and to give refunds.
- **What stays at Stripe**: deleting your Lander account ends the subscription, and Stripe keeps its own records of your payments.

### Your own photos

- **What is stored**: two smaller copies of each photo you add, one for the page and one for the list. Everything a camera writes into the file, such as where and when the photo was taken, is left out of them. The file you uploaded is not kept. Beside them are the photo's size, the day you added it and the point of it to keep in view.
- **Where**: at Cloudflare, in private storage in [[PHOTOS R2 LOCATION]]. A photo has no public address.
- **Who sees them**: only you, in the browsers you are signed in on. Nobody looks at them and nothing scans them. The owner of Lander opens one only to handle a report about it, or when the law requires it, and can then delete it and stop the account from adding more.
- **How long**: until you delete the photo or your account. If your plan ends, your photos stay, until you delete them or the account is deleted because no browser has used it for 12 months. A photo you delete is gone from the server within a minute, or if you close the tab before that, soon after you next open one. There is no backup of the pictures. Its size and date can remain in the nightly backups of the server for 30 days.
- **In your browser**: the list of your photos, their small copies and some of the photos themselves, so that they show at once and offline. Signing out removes them.

### Google Calendar

When you add the Google Calendar Widget and connect a Google account, Google asks you to let Lander see your list of calendars and see the events in them. Lander only reads them. It cannot change anything in your calendar.

- **Your events go straight from Google to your browser.** They never pass through Lander's server, which never asks Google for them. Google sees the request, with your IP address, as it does when you open Google Calendar.
- **What the server stores**: the address of each Google account you connect, when you connected it, whether it has to be connected again, and the token from Google that lets Lander read your calendars, which is encrypted. Your browser gets a pass from the server that lasts an hour.
- **Which calendars you ticked** are part of your Layout, and so are kept in your browser's sync and on the server. Your own main calendar is stored as the word "primary". The id of another calendar can be someone's email address, so a scrambled code is stored in its place. Neither your browser's sync nor anyone with a copy of the server's database can turn the code back into the address without a key. The server has that key, encrypted, so the code is not anonymous.
- **In your browser**: the addresses of the Google accounts, the key to those codes, and the events last read, so that they show at once and offline. They are not synced. Signing out removes them, and so does the end of the connection. The events also go when you disconnect that Google account or remove the Widget.
- **While you connect**, Lander's server sets one cookie in your browser, to make sure that the person who agrees at Google is the one who started. It lasts ten minutes.
- **How long**: until you disconnect the Google account, in Settings under Account or in the Widget's options, or delete your Lander account. If your plan ends, the Widget stops reading at once, and the connection is deleted after 30 days. Lander then asks Google to end its access, unless another Lander account still uses the same Google account. If Google does not answer, the encrypted token and the address stay until it does, for about 180 days at most. Both can also remain in the nightly backups for 30 days. You can also end the access yourself in [your Google account](https://myaccount.google.com/connections).

What Lander gets from Google is used only to show you your events. It is not sold, not used for advertising, not used to train any AI, and not given to anyone. Lander's use and transfer of information received from Google APIs to any other app will adhere to the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the Limited Use requirements.

### The server's log

When something goes wrong with a payment, a photo or a Google account, the server's log can have its random id beside what went wrong. It never has your email address, a card, an event or a token. The log is small, and new lines push out the oldest.

For help with a payment or to report a photo, write to [support@logankuzyk.com](mailto:support@logankuzyk.com).

## Links

The photo details include a link to the photo's page on logankuzyk.com. Some photos also have a link, there and under the photo, to a page where you can buy a print. The Weather Widget's options show a "Weather data by Open-Meteo.com" link to the Open-Meteo website. The Google Calendar Widget's events link to Google Calendar, and its Join button opens the address of the meeting. Nothing is sent until you click one of these links. Once you do, you are on that website and its own privacy policy applies.

## Children

Lander is not directed at children under 13. If an account turns out to belong to a child under 13, it is deleted.

## Changes

If this policy changes, the new version will be published here with a new "Last updated" date. The history of every change is available in this repository.

## Contact

Write to [privacy@logankuzyk.com](mailto:privacy@logankuzyk.com) about this policy or your information. Other questions can be asked by [opening an issue](https://github.com/logankuzyk/lander-ntp/issues) on GitHub, which is public.
