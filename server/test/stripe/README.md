# Stripe fixtures

Written by hand to the types of the installed `stripe` package, not recorded from Stripe: every id,
address and amount is made up, and fields that the server does not read are mostly left out.
`event.json` is the envelope, and each other file the object that an event or an answer holds.
`src/stripeEvents.test.ts` puts them together and changes what a test is about.
