import { buffer } from 'node:stream/consumers'

import { createSharpProcessor } from './sharpImages.js'

// Converts the picture on stdin as an upload would be, stores nothing, and says what came of it and
// what the most memory was that it took. It shows that sharp works where it runs.
const picture = await buffer(process.stdin)
const images = await createSharpProcessor()
const startedAt = performance.now()
const result = await images.convert(picture)
if (typeof result === 'string') {
  console.error(`Refused: ${result}`)
  process.exitCode = 1
} else {
  const { height, photo, thumbnail, width } = result
  console.info(
    JSON.stringify({
      durationMs: Math.round(performance.now() - startedAt),
      height,
      maximumMemoryMb: Math.round(process.resourceUsage().maxRSS / 1024),
      photoBytes: photo.length,
      thumbnailBytes: thumbnail.length,
      width,
    }),
  )
}
