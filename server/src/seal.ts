import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'

const algorithm = 'aes-256-gcm'
const nonceBytes = 12
const tagBytes = 16

const idOf = (key: Buffer) => createHash('sha256').update(key).digest('hex').slice(0, 8)

/**
 * Encrypts what no copy of the database may give away. `label` says what it is of, and opens
 * nothing else, so that no value can be moved to another row.
 */
export class Seal {
  /** By an id that is stored with each value. The first is the one that encrypts. */
  private readonly keys: Map<string, Buffer>

  constructor(keys: Buffer[]) {
    this.keys = new Map(keys.map((key) => [idOf(key), key]))
  }

  close(value: string, label: string): string {
    const [id, key] = this.keys.entries().next().value!
    const nonce = randomBytes(nonceBytes)
    const cipher = createCipheriv(algorithm, key, nonce).setAAD(Buffer.from(label))
    const sealed = Buffer.concat([nonce, cipher.update(value, 'utf8'), cipher.final()])
    return `${id}.${Buffer.concat([sealed, cipher.getAuthTag()]).toString('base64')}`
  }

  /** Undefined for one of a key that is not here, or that was changed. */
  open(sealed: string, label: string): string | undefined {
    const [id = '', body = ''] = sealed.split('.')
    const key = this.keys.get(id)
    const bytes = Buffer.from(body, 'base64')
    if (!key || bytes.length < nonceBytes + tagBytes) return undefined
    try {
      const decipher = createDecipheriv(algorithm, key, bytes.subarray(0, nonceBytes), {
        authTagLength: tagBytes,
      })
        .setAAD(Buffer.from(label))
        .setAuthTag(bytes.subarray(-tagBytes))
      const opened = decipher.update(bytes.subarray(nonceBytes, -tagBytes))
      return Buffer.concat([opened, decipher.final()]).toString('utf8')
    } catch {
      return undefined
    }
  }
}
