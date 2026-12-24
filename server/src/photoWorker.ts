import { writeFileSync } from 'node:fs'

import { encodeAnswer, unframed } from './imageProcess.js'
import { createSharpProcessor } from './sharpImages.js'

// The process that converts one picture, from stdin to stdout. `createProcessProcessor` starts it.

if (process.platform === 'linux') {
  // Before anything else: when the container's memory is full, the kernel ends this and not the server.
  try {
    writeFileSync('/proc/self/oom_score_adj', '1000')
  } catch {
    // It then goes by how much memory each has, which is most often this one too.
  }
}

async function convert(picture: Uint8Array): Promise<void> {
  const images = await createSharpProcessor()
  const result = await images.convert(picture)
  const maximumMemoryMb = Math.round(process.resourceUsage().maxRSS / 1024)
  const answer = encodeAnswer(typeof result === 'string' ? result : { ...result, maximumMemoryMb })
  process.stdout.write(answer, () => process.exit())
}

let received: Buffer[] | undefined = []
let length = 0
let expected = Infinity
process.stdin.on('data', (chunk: Buffer) => {
  if (!received) return
  received.push(chunk)
  length += chunk.length
  if (expected === Infinity && length >= 4) {
    expected = 4 + Buffer.concat(received).readUInt32BE()
  }
  if (length < expected) return
  const frame = unframed(Buffer.concat(received))
  received = undefined
  if (frame) void convert(frame.part)
})
// The server is gone. An exit would wait for the conversion.
process.stdin.on('close', () => process.kill(process.pid, 'SIGKILL'))
