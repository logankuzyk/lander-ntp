/** Returns an unmistakable string until the owner supplies the final wording. */
export const placeholder = (key: string) => `[[WRITE ${key}]]`

export const COPY = {
  // Close control on every callout, including tour and update notes; icon button has fixed size.
  'callout.dismiss': 'Dismiss',
  // Update walk, inside Settings on the Background section; 16rem maximum.
  'news-background.body': 'Photos is now Background. Pick a solid colour instead of a photo.',
  // Update walk, inside Settings on the Background section; 16rem maximum.
  'news-background.title': 'Solid colour backgrounds',
  // Update note at the Edit button, shown once to existing installs; 16rem maximum.
  'news-layout.body':
    'Move, resize and add widgets in edit mode. Clock and Weather options are on the widgets now.',

  // Update note at the Edit button, shown once to existing installs; 16rem maximum.
  'news-layout.title': 'Your page’s layout is now fully customizable',
  // Update walk, beside Edit with photo details open; 16rem maximum.
  'news-photo-details.body':
    'Open photo details to see the camera settings and location of each photo.',
  // Update walk, beside Edit after the update note's action; 16rem maximum.
  'news-photo-details.title': 'Photo details',
  // Update walk, beside the photo-details heart; 16rem maximum.
  'news-photo-heart.body':
    'Tap the heart to favourite a photo. Turn on Favourites only in Background to cycle just those.',
  // Update walk, beside the photo-details heart; 16rem maximum.
  'news-photo-heart.title': 'Favourite photos',
  // Update walk, beside the first Add menu item; 16rem maximum.
  'news-widgets-add.body': 'Date, Analog clock and Bookmarks. Add one wherever it fits.',
  // Update walk, beside the first Add menu item; 16rem maximum.
  'news-widgets-add.title': 'Three new widgets',
  // Update note at Edit about Widgets and Background; shown once; 16rem maximum.
  'news-widgets.body':
    'Added Date, Analog clock and Bookmarks widgets, and solid colour backgrounds. Save favourite photos with the heart.',

  // Update note at Edit about the new Widgets; shown once; 16rem maximum.
  'news-widgets.title': 'New widgets and backgrounds',
  // Action on a one-step update note; button-sized.
  'news.got-it': 'Got it',
  // Action on an update note with a walk; button-sized.
  'news.show-me': 'Show me',
  // New install and update walk, beside the first Add menu item; 16rem maximum.
  'tour-add.body': 'Here you can choose a widget to add.',
  // Appended to the Add stop when a Widget has a Need and shows its Setup button; 16rem maximum.
  'tour-add.setup': 'A widget will indicate if it requires additional setup.',
  // New install tour, beside the first Add menu item while Edit mode is on; 16rem maximum.
  'tour-add.title': 'Add a widget',
  // New install and update walk, beside Edit before Edit mode begins; 16rem maximum.
  'tour-edit.body': 'Press Edit to move, resize, add and remove widgets.',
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
  // Final action on the Background tour stop inside Settings; button-sized.
  'tour.done': 'Done',
  // Action on each non-final tour stop, beside its target or inside Settings; button-sized.
  'tour.next': 'Next',
  // Welcome dialog on a new install; body spans the centered dialog (max-width 30rem).
  'welcome.body': 'Want help setting up your page?',
  // Its own line above the Wordmark in the welcome dialog; 30rem maximum.
  'welcome.heading-prefix': 'Welcome to ',
  // Welcome dialog's first action; button width follows its label.
  'welcome.skip': 'No thanks',
  // Welcome dialog's second action; button width follows its label.
  'welcome.tour': 'Show me around',
} as const
