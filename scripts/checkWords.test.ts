// @vitest-environment node
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const root = resolve(import.meta.dirname, '..')
const words = readFileSync(join(root, 'server/src/pages/words.ts'), 'utf8')
const mark = /^export const reviewed = (?:false|true)$/m
let directory: string

/** Runs the check as npm does. With no paths it checks the files it lists. */
function check(...paths: string[]) {
  const { status, stderr, stdout } = spawnSync(
    process.execPath,
    [join(root, 'scripts/checkWords.mjs'), ...paths],
    { cwd: root, encoding: 'utf8' },
  )
  return { output: stdout + stderr, status }
}

/** The pages' words, with the line that marks them replaced. */
function write(name: string, line: string) {
  const path = join(directory, name)
  writeFileSync(path, words.replace(mark, line))
  return path
}

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'lander-words-'))
})

afterEach(() => {
  rmSync(directory, { force: true, recursive: true })
})

describe('words:check', () => {
  it('fails while the words are not reviewed, and names each such file', () => {
    const [first, second, third] = [
      write('first.ts', 'export const reviewed = false'),
      write('second.ts', 'export const reviewed = true'),
      write('third.ts', 'export const reviewed = false'),
    ]
    const { output, status } = check(first, second, third)
    expect(status).toBe(1)
    expect(output).toContain(first)
    expect(output).not.toContain(second)
    expect(output).toContain(third)
  })

  it('passes once they are', () => {
    expect(check(write('words.ts', 'export const reviewed = true')).status).toBe(0)
  })

  it.each([
    ['does not say', ''],
    ['says so in a comment only', '// export const reviewed = true'],
    ['says both', 'export const reviewed = true\nexport const reviewed = false'],
  ])('fails for a file that %s', (_name, line) => {
    expect(check(write('words.ts', line)).status).toBe(1)
  })

  it('fails for a file that is not there', () => {
    const { output, status } = check(join(directory, 'gone.ts'))
    expect(status).toBe(1)
    expect(output).toContain('gone.ts')
  })

  it('checks every words file there is', () => {
    const files = ['server/src', 'src']
      .flatMap((folder) =>
        readdirSync(join(root, folder), { encoding: 'utf8', recursive: true }).map(
          (path) => `${folder}/${path.replaceAll('\\', '/')}`,
        ),
      )
      .filter((path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path))
    const marked = files.filter((path) => mark.test(readFileSync(join(root, path), 'utf8')))
    expect(marked).toContain('server/src/pages/words.ts')

    const { output, status } = check()
    const unreviewed = marked.filter((path) =>
      readFileSync(join(root, path), 'utf8').includes('\nexport const reviewed = false\n'),
    )
    expect(status).toBe(unreviewed.length > 0 ? 1 : 0)
    for (const path of unreviewed) expect(output).toContain(path)
    const listed = readFileSync(join(root, 'scripts/checkWords.mjs'), 'utf8')
    for (const path of marked) expect(listed).toContain(`'${path}'`)
  })
})
