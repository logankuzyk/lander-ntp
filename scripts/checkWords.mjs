// Fails while the owner has not reviewed the words that customers read: npm run words:check
// It checks the files listed here, or those it is given.
import { readFileSync } from 'node:fs'
import process from 'node:process'

const wordsFiles = ['server/src/pages/words.ts', 'src/billing/words.ts', 'src/google/words.ts']

/** Whether the file says that it is reviewed, on a line of its own, and nowhere says otherwise. */
function isReviewed(path) {
  let source
  try {
    source = readFileSync(path, 'utf8')
  } catch {
    return false
  }
  const marks = source.match(/^export const reviewed\b.*$/gm) ?? []
  return marks.length === 1 && marks[0] === 'export const reviewed = true'
}

const given = process.argv.slice(2)
const unreviewed = (given.length > 0 ? given : wordsFiles).filter((path) => !isReviewed(path))
for (const path of unreviewed) console.error(`Not reviewed by the owner: ${path}`)
if (unreviewed.length > 0) process.exitCode = 1
else console.log('The owner has reviewed all the words')
