/** Returns an unmistakable string until the owner supplies the final wording. */
export const placeholder = (key: string) => `[[WRITE ${key}]]`

export const COPY = {
  // Close control on every callout, including tour and update notes; icon button has fixed size.
  'callout.dismiss': placeholder('callout.dismiss'),
  // Update walk, inside Settings on the Background section; 16rem maximum.
  'news-background.body': placeholder('news-background.body'),
  // Update walk, inside Settings on the Background section; 16rem maximum.
  'news-background.title': placeholder('news-background.title'),
  // Update note at the Edit button, shown once to existing installs; 16rem maximum.
  'news-layout.body': placeholder('news-layout.body'),

  // Update note at the Edit button, shown once to existing installs; 16rem maximum.
  'news-layout.title': placeholder('news-layout.title'),
  // Update walk, beside Edit with photo details open; 16rem maximum.
  'news-photo-details.body': placeholder('news-photo-details.body'),
  // Update walk, beside Edit after the update note's action; 16rem maximum.
  'news-photo-details.title': placeholder('news-photo-details.title'),
  // Update walk, beside the photo-details heart; 16rem maximum.
  'news-photo-heart.body': placeholder('news-photo-heart.body'),
  // Update walk, beside the photo-details heart; 16rem maximum.
  'news-photo-heart.title': placeholder('news-photo-heart.title'),
  // Update walk, beside the first Add menu item; 16rem maximum.
  'news-widgets-add.body': placeholder('news-widgets-add.body'),
  // Update walk, beside the first Add menu item; 16rem maximum.
  'news-widgets-add.title': placeholder('news-widgets-add.title'),
  // Update note at Edit about Widgets and Background; shown once; 16rem maximum.
  'news-widgets.body': placeholder('news-widgets.body'),

  // Update note at Edit about the new Widgets; shown once; 16rem maximum.
  'news-widgets.title': placeholder('news-widgets.title'),
  // Action on a one-step update note; button-sized.
  'news.got-it': placeholder('news.got-it'),
  // Action on an update note with a walk; button-sized.
  'news.show-me': placeholder('news.show-me'),
  // New install and update walk, beside the first Add menu item; 16rem maximum.
  'tour-add.body': placeholder('tour-add.body'),
  // Appended to the Add stop when a Widget has a Need and shows its Setup button; 16rem maximum.
  'tour-add.setup': placeholder('tour-add.setup'),
  // New install tour, beside the first Add menu item while Edit mode is on; 16rem maximum.
  'tour-add.title': placeholder('tour-add.title'),
  // New install and update walk, beside Edit before Edit mode begins; 16rem maximum.
  'tour-edit.body': placeholder('tour-edit.body'),
  // New install tour only when Layout cannot be changed; beside Edit; 16rem maximum.
  'tour-edit.read-only-body': placeholder('tour-edit.read-only-body'),
  // New install tour, beside Edit before Edit mode begins; callout width is 16rem maximum.
  'tour-edit.title': placeholder('tour-edit.title'),
  // New install and update walk, inside Settings on the Background section; 16rem maximum.
  'tour-photos.body': placeholder('tour-photos.body'),
  // New install tour, inside Settings on the Background section; 16rem maximum.
  'tour-photos.title': placeholder('tour-photos.title'),
  // Final action on the Background tour stop inside Settings; button-sized.
  'tour.done': placeholder('tour.done'),

  // Action on each non-final tour stop, beside its target or inside Settings; button-sized.
  'tour.next': placeholder('tour.next'),
  // Welcome dialog on a new install; body spans the centered dialog (max-width 30rem).
  'welcome.body': placeholder('welcome.body'),
  // Visually hidden before the Wordmark in the welcome dialog; no visible width limit.
  'welcome.heading-prefix': placeholder('welcome.heading-prefix'),
  // Welcome dialog's first action; button width follows its label.
  'welcome.skip': placeholder('welcome.skip'),
  // Welcome dialog's second action; button width follows its label.
  'welcome.tour': placeholder('welcome.tour'),
} as const
