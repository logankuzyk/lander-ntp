import * as v from 'valibot'

// Links end up as hrefs and image sources, so only allow http(s) (not `javascript:` etc.).
const HttpUrlSchema = v.pipe(
  v.string(),
  v.regex(/^https?:\/\//i, 'Expected an http(s) URL'),
  v.url(),
)

// A place is sent to these, so they must be encrypted.
const HttpsUrlSchema = v.pipe(v.string(), v.regex(/^https:\/\//i, 'Expected an https URL'), v.url())

/** Overrides for where the weather comes from; see weather/endpoints. All optional. */
const WeatherSchema = v.object({
  enabled: v.optional(v.boolean()),
  forecastUrl: v.optional(HttpsUrlSchema),
  placeNameUrl: v.optional(HttpsUrlSchema),
  searchUrl: v.optional(HttpsUrlSchema),
})

/** Which stores' builds may show the Offer; see billing/offer. */
const PaidSchema = v.object({
  chrome: v.optional(v.boolean()),
  edge: v.optional(v.boolean()),
  firefox: v.optional(v.boolean()),
})

const Percentage = v.pipe(v.number(), v.minValue(0), v.maxValue(100))

const SizeSchema = v.object({
  url: HttpUrlSchema,
  width: v.pipe(v.number(), v.integer(), v.minValue(1)),
})

const TagSchema = v.object({
  name: v.pipe(v.string(), v.minLength(1)),
  optIn: v.optional(v.boolean(), false),
  slug: v.pipe(v.string(), v.minLength(1)),
})

const PhotoSchema = v.object({
  alt: v.nullable(v.string()),
  exif: v.object({
    aperture: v.optional(v.string()),
    camera: v.optional(v.string()),
    dateTaken: v.optional(v.string()),
    focalLength: v.optional(v.string()),
    iso: v.optional(v.string()),
    shutter: v.optional(v.string()),
  }),
  // Percentages: they go straight into `object-position`, so keep them in range.
  focalX: v.nullable(Percentage),
  focalY: v.nullable(Percentage),
  height: v.pipe(v.number(), v.minValue(1)),
  id: v.pipe(v.string(), v.minLength(1)),
  location: v.nullable(v.string()),
  pageUrl: HttpUrlSchema,
  printUrl: v.nullable(HttpUrlSchema),
  sizes: v.pipe(
    v.array(SizeSchema),
    v.minLength(1),
    v.transform((sizes) => [...sizes].sort((a, b) => a.width - b.width)),
  ),
  // Added to v1 after it shipped, so manifests (and caches) from before it have none.
  tags: v.optional(v.array(TagSchema), []),
  width: v.pipe(v.number(), v.minValue(1)),
})

/** Manifest v1 served by logankuzyk.com at /new-tab/photos.json. */
export const ManifestSchema = v.object({
  generatedAt: v.string(),
  // Added to v1 after it shipped, and dropped when it doesn't parse, like `weather`.
  paid: v.fallback(v.optional(PaidSchema), undefined),
  photos: v.array(PhotoSchema),
  version: v.literal(1),
  // Added to v1 after it shipped. A block that doesn't parse is dropped rather than taking the
  // photos down with it.
  weather: v.fallback(v.optional(WeatherSchema), undefined),
})

export type Manifest = v.InferOutput<typeof ManifestSchema>
export type Photo = Manifest['photos'][number]
/** A photo as the page shows it: one of Lander's, or an own photo, which has no page on the site. */
export type ShownPhoto = Omit<Photo, 'pageUrl'> & { own?: true; pageUrl: string | null }
export type Tag = Photo['tags'][number]
