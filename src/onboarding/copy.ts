/** Returns an unmistakable string until the owner supplies the final wording. */
export const placeholder = (key: string) => `[[WRITE ${key}]]`

export const COPY = {
  // Close control on every callout, including tour and update notes; icon button has fixed size.
  'callout.dismiss': 'Dismiss',
  // Update note at the Settings button, shown once to people who are signed out; 16rem maximum.
  'news-accounts.body':
    "Sign in or create an account to sync your layout across browsers. It's optional, and Lander stores your email address, settings, and layout.",
  // Update note at the Settings button, shown once to people who are signed out; 16rem maximum.
  'news-accounts.title': 'New: accounts',
  // Update walk, inside Settings on the Background section; 16rem maximum.
  'news-background.body': 'Photos is now Background. Pick a solid colour instead of a photo.',
  // Update walk, inside Settings on the Background section; 16rem maximum.
  'news-background.title': 'Solid colour backgrounds',
  // Update note at the Edit button, shown once to existing installs; 16rem maximum.
  'news-layout.body':
    'Add, remove and drag widgets in edit mode, with four new ones to choose from.',

  // Update note at the Edit button, shown once to existing installs; 16rem maximum.
  'news-layout.title': 'Your layout is now fully customizable',
  // Update walk, beside the open photo details; 16rem maximum.
  'news-photo-details.body':
    'Open photo details to see the camera settings and location of each photo.',
  // Update walk, beside the open photo details; 16rem maximum.
  'news-photo-details.title': 'Photo details',
  // Update walk, beside the photo-details heart; 16rem maximum.
  'news-photo-heart.body':
    'Tap the heart to favourite a photo. Turn on Favourites only in Background to cycle just those.',
  // Update walk, beside the photo-details heart; 16rem maximum.
  'news-photo-heart.title': 'Favourite photos',
  // Update walk, beside the first Add menu item; 16rem maximum.
  'news-widgets-add.body':
    'Date, Analog clock, Bookmarks, and Quick dial. Add one wherever it fits.',
  // Update walk, beside the first Add menu item; 16rem maximum.
  'news-widgets-add.title': 'Four new widgets',
  // Action on a one-step update note; button-sized.
  'news.got-it': 'Got it',
  // Action on an update note with a walk, or one that opens the settings; button-sized.
  'news.show-me': 'Show me',
  // Action on the invite and on the update note about accounts; button-sized.
  'sign-in': 'Sign in',
  // At Settings: the last stop of the new install tour, and once after the first Done; 16rem maximum.
  'sign-in-invite.title': 'Sync your layout',
  // New install and update walk, beside the first Add menu item; 16rem maximum.
  'tour-add.body': 'Here you can choose a widget to add.',
  // Appended to the Add stop when a Widget has a Need and shows its Setup button; 16rem maximum.
  'tour-add.setup': 'A widget will indicate if it requires additional setup.',
  // New install tour, beside the first Add menu item while Edit mode is on; 16rem maximum.
  'tour-add.title': 'Add a widget',
  // New install tour, beside Done once a widget has been added: set it up, then press Done; 16rem maximum.
  'tour-done.body': "Set it up now if you like. Press Done when you're finished.",
  // New install tour, beside Done once a widget has been added; 16rem maximum.
  'tour-done.title': 'Widget added',
  // New install and update walk, beside Edit before Edit mode begins; 16rem maximum.
  'tour-edit.body': 'Press Edit to add, remove, or drag widgets.',
  // New install tour in Chrome, at the end of the Edit stop, which is just over the bar Chrome can
  // draw under the page; 16rem maximum.
  'tour-edit.chrome-bar':
    'If Chrome shows a bar below the page, right-click it and choose “Hide footer on new tab page”.',
  // New install tour only when Layout cannot be changed; beside Edit; 16rem maximum.
  'tour-edit.read-only-body':
    'Your layout was saved by a newer version of Lander, maybe on another device. Update Lander to edit it here.',
  // New install tour, beside Edit before Edit mode begins; callout width is 16rem maximum.
  'tour-edit.title': 'Edit your page',
  // Ask before a stray press during the new-install tour ends it; centered modal.
  'tour-leave.body': "Leave the tour? It won't be shown again.",
  // End the new-install tour after a stray press; second button.
  'tour-leave.leave': 'Leave tour',
  // Keep the new-install tour open after a stray press; first, default-focused button.
  'tour-leave.stay': 'Keep going',
  // New install and update walk, inside Settings on the Background section; 16rem maximum.
  'tour-photos.body':
    'Pick a photo or a solid colour, or choose tags to cycle through and how often the photo changes.',
  // New install tour, inside Settings on the Background section; 16rem maximum.
  'tour-photos.title': 'Background',
  // Final action of a tour or walk that ends inside Settings; button-sized.
  'tour.done': 'Done',
  // Action on each non-final tour stop, beside its target or inside Settings; button-sized.
  'tour.next': 'Next',
  // Welcome dialog on a new install; body spans the centered dialog (max-width 30rem).
  'welcome.body': 'Want help setting up your page?',
  // Close control in the welcome's corner, the one way past it; icon button has fixed size.
  'welcome.close': 'Close',
  // Its own line above the Wordmark in the welcome dialog; 30rem maximum.
  'welcome.heading-prefix': 'Welcome to ',
  // Under the welcome's button, and the heading of the dialog it opens.
  'welcome.sign-in': 'Sign in/sign up',
  // Welcome dialog's one button; its width follows its label.
  'welcome.tour': 'Show me around',
} as const
