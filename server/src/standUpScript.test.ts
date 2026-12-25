import { execFileSync, spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

const serverDirectory = resolve(import.meta.dirname, '..')
const scriptPath = join(serverDirectory, 'ops/stand-up.sh')
const script = readFileSync(scriptPath, 'utf8')
const stages = script.slice(script.indexOf('# STAGES: author this section.'))
const temporaryDirectories: string[] = []

const today = new Date().toISOString().slice(0, 10).replaceAll('-', '')
const dumpKey = `dumps/lander-${today}T031700Z.db.gz`

// What the owner types at each stage when everything is right. An empty line is Enter.
const answers: Record<number, string[]> = {
  1: ['', '203.0.113.10'],
  2: ['y'],
  3: ['n', '', 'y'],
  4: ['', 'y'],
  5: ['', 'y', 'eu-west-1', 'y'],
  6: ['Eastern North America', 'y'],
  7: ['y'],
  8: ['y'],
  9: ['', 'y'],
  10: ['y'],
  11: ['y', 'y'],
  12: [],
  13: ['y', '', 'y', dumpKey, 'y', 'y', 'y', 'y', ''],
  14: ['tester@example.com', '', '', '', 'y'],
}

const savedAnswers = [
  "MAIL_DOMAIN='mail.logankuzyk.com'",
  "SERVER_IPV4='203.0.113.10'",
  "IMAGE_TAG='phase-4'",
  "R2_LOCATION='Eastern North America'",
  "RESEND_REGION='eu-west-1'",
  `DUMP_KEY='${dumpKey}'`,
  '',
].join('\n')

// Each stands in for a tool: it notes its arguments, then answers for the thing it was asked.
// A `bad` name in FAKE_BAD answers wrongly the first time, and in FAKE_ALWAYS_BAD every time.
const fakeTools: Record<string, string> = {
  curl: `case "$*" in
  *ghcr.io/token*) printf '{"token":"anonymous"}' ;;
  *ghcr.io/v2*) if bad image; then printf 401; else printf 200; fi ;;
  *OPTIONS*) if bad preflight; then printf 'HTTP/2 403 \\r\\n'; elif bad put; then printf 'HTTP/2 204 \\r\\naccess-control-allow-origin: *\\r\\naccess-control-allow-methods: GET,POST\\r\\naccess-control-allow-headers: authorization\\r\\n'; else printf 'HTTP/2 204 \\r\\naccess-control-allow-origin: *\\r\\naccess-control-allow-methods: GET,POST,PUT,DELETE,OPTIONS\\r\\naccess-control-allow-headers: authorization,content-type,if-none-match\\r\\n'; fi ;;
  *send-verification-otp*)
    echo >> "$FAKE_LOG_DIR/codes"
    if [ $(($(wc -l < "$FAKE_LOG_DIR/codes") % 4)) -ne 0 ]; then if bad sent; then printf 200; else printf 403; fi; elif bad limit; then printf 403; else printf 429; fi ;;
  *--resolve*) printf "\${FAKE_ORIGIN:-000}"; [ -n "$FAKE_ORIGIN" ] || exit 7 ;;
  */health*) if bad health; then printf 'not-healthy'; else printf '{"ok":true}'; fi ;;
esac`,
  dig: `case "$*" in
  *'MX logankuzyk.com') if ! bad mx; then echo '10 route1.mx.cloudflare.net.'; fi ;;
  *'TXT logankuzyk.com')
    echo '"v=spf1 include:_spf.mx.cloudflare.net ~all"'
    if bad spf; then echo '"v=spf1 include:other.example ~all"'; fi ;;
  *resend._domainkey.*) if ! bad dkim; then echo '"p=MIGf"'; fi ;;
  *'TXT send.'*) if ! bad sending-spf; then echo '"v=spf1 include:amazonses.com ~all"'; fi ;;
  *_dmarc.*) if ! bad dmarc; then echo '"v=DMARC1; p=none;"'; fi ;;
  *'A lander.logankuzyk.com') if bad dns; then echo 203.0.113.10; else echo 198.51.100.1; fi ;;
esac`,
  docker: '',
  openssl: `if bad tls; then echo 'Verify return code: 62 (hostname mismatch)'; else echo 'Verify return code: 0 (ok)'; fi`,
  scp: '',
  sqlite3: `case "$*" in
  *before.sqlite*) printf 'ok\\n1\\n' ;;
  *) if bad integrity; then printf 'row 3 missing from index\\n0\\n'; elif bad deletion; then printf 'ok\\n1\\n'; else printf 'ok\\n0\\n'; fi ;;
esac`,
  ssh: '',
  wslview: '',
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { force: true, recursive: true })
  }
})

function runWizard(
  options: {
    alwaysBad?: string
    args?: string[]
    bad?: string
    input?: string[]
    origin?: string
    saved?: string
  } = {},
) {
  const home = mkdtempSync(join(tmpdir(), 'lander-stand-up-'))
  temporaryDirectories.push(home)
  const binDirectory = join(home, 'bin')
  mkdirSync(binDirectory)
  for (const [tool, body] of Object.entries(fakeTools)) {
    const path = join(binDirectory, tool)
    writeFileSync(
      path,
      `#!/bin/sh
printf '%s\\n' "$*" >> "$FAKE_LOG_DIR/${tool}.log"
bad() {
  [ "$FAKE_ALWAYS_BAD" = "$1" ] && return 0
  [ "$FAKE_BAD" = "$1" ] && [ ! -e "$FAKE_LOG_DIR/was-bad" ] && touch "$FAKE_LOG_DIR/was-bad"
}
${body}
`,
    )
    chmodSync(path, 0o755)
  }
  mkdirSync(join(home, 'lander-restore-test'))
  for (const name of ['before', 'after']) {
    writeFileSync(join(home, `lander-restore-test/${name}.sqlite`), '')
  }
  const answersPath = join(home, '.lander-stand-up')
  if (options.saved !== undefined) writeFileSync(answersPath, options.saved)
  const result = spawnSync('bash', [scriptPath, ...(options.args ?? [])], {
    encoding: 'utf8',
    env: {
      FAKE_ALWAYS_BAD: options.alwaysBad ?? '',
      FAKE_BAD: options.bad ?? '',
      FAKE_LOG_DIR: home,
      FAKE_ORIGIN: options.origin ?? '',
      HOME: home,
      PATH: `${binDirectory}:${process.env.PATH}`,
    },
    input: (options.input ?? ['', ...Object.values(answers).flat()]).join('\n') + '\n',
    timeout: 10_000,
  })
  const log = (tool: string) => {
    const path = join(home, `${tool}.log`)
    return existsSync(path) ? readFileSync(path, 'utf8') : ''
  }
  return {
    log,
    output: result.stdout,
    savedAnswers: existsSync(answersPath) ? readFileSync(answersPath, 'utf8') : undefined,
    status: result.status,
  }
}

// Runs one stage. The next one then stops, as it has no answers.
function runStage(stage: number, options: Parameters<typeof runWizard>[0] = {}) {
  return runWizard({
    args: ['--from', String(stage)],
    input: ['', ...(answers[stage] ?? [])],
    saved: savedAnswers,
    ...options,
  })
}

describe('server stand-up guide', () => {
  it('parses', () => {
    expect(() => execFileSync('bash', ['-n', scriptPath])).not.toThrow()
  })

  it('goes through all fourteen stages and runs nothing on the VPS', () => {
    const { log, output, savedAnswers: left, status } = runWizard()

    expect(status).toBe(0)
    expect(output).toContain('Stage 14/14')
    expect(output).toContain('Setup complete')
    for (const tool of ['docker', 'scp', 'ssh']) expect(log(tool)).toBe('')
    expect(left).toBeUndefined()
  })

  it('never asks for a secret', () => {
    expect(stages).not.toMatch(/\bask_secret\b|\bset_secret\b/)
    const asked = [...stages.matchAll(/^\s*(?:ask|recall) (\w+)/gm)].map(([, name]) => name)
    expect([...new Set(asked)].sort()).toEqual([
      'DUMP_KEY',
      'IMAGE_TAG',
      'MAIL_DOMAIN',
      'R2_LOCATION',
      'RESEND_REGION',
      'SERVER_IPV4',
      'TEST_EMAIL',
      'VHOST_OUT',
    ])
    const { output } = runStage(10)
    expect(output).toContain('Write .env on the VPS')
    expect(output).toContain('AUTH_SECRET=%s\\n\' "$(openssl rand -base64 48)" > .env')
  })

  it.each<[number, string, number, string[]]>([
    [1, 'names', 1, ['https://lander.logankuzyk.com', 'privacy@logankuzyk.com']],
    [
      2,
      'the VPS',
      2,
      [
        'uname -m',
        'x86_64',
        'df -h / && docker system df',
        'docker compose version',
        'cd /home/debian/infra && openssl x509 -in certs/logankuzyk.com.pem -noout -enddate -ext subjectAltName',
        'crontab -l; sudo crontab -l; systemctl list-timers --all',
        'access_log',
        'OVH keeps one day of backups',
      ],
    ],
    [
      3,
      'Cloudflare DNS',
      9,
      ['203.0.113.10, proxied', 'Full (strict)', 'bypass the cache', 'Bot Fight Mode'],
    ],
    [4, 'the certificate', 2, ['*.logankuzyk.com until August 2040', 'no new certificate']],
    [
      5,
      'the vhost',
      11,
      [
        'nginx/conf.d/lander.logankuzyk.com.conf',
        'nginx -t && docker compose exec nginx nginx -s reload',
        'https://www.cloudflare.com/ips/',
      ],
    ],
    [6, 'GitHub', 3, ['visibility to public', 'checks Server and Integration', 'phase/*']],
    [
      7,
      'Resend',
      5,
      ['mail.logankuzyk.com', 'DKIM', 'SPF', '_dmarc.mail.logankuzyk.com', 'sending access only'],
    ],
    [8, 'Email Routing', 4, ['Email Routing for logankuzyk.com', 'Create privacy@logankuzyk.com']],
    [
      9,
      'R2',
      6,
      ['required before launch', 'private bucket', 'after 30 days', 'for this bucket only'],
    ],
    [
      10,
      'the outside checks',
      7,
      ['https://lander.logankuzyk.com/health', '5 minutes', 'heartbeat monitor'],
    ],
    [
      11,
      'the policy facts',
      8,
      [
        'OVH, Beauharnois, Canada',
        'for one day',
        'Cloudflare R2, Eastern North America, for 30 days',
        'sent from eu-west-1',
        'Nginx logs: none',
      ],
    ],
    [
      12,
      'the first deploy',
      10,
      [
        `scp '${serverDirectory}/compose.example.yaml' debian@203.0.113.10:/home/debian/lander/compose.yaml`,
        's|lander-ntp-server$|lander-ntp-server:phase-4|',
        'docker compose pull && docker compose up -d',
        'docker compose ps',
      ],
    ],
    [
      13,
      'the live checks',
      13,
      [
        'In Chrome, sign in',
        'In Firefox, sign in',
        'Four requests answered: 403 403 403 429',
        'from the other network',
        'R2 bucket',
        'heartbeat monitor show a ping',
        'docker compose stop server',
        'uptime check go red',
        'docker compose up -d',
      ],
    ],
    [
      14,
      'the restore test',
      14,
      [
        `npm run restore -- ${dumpKey} --to`,
        'before.sqlite',
        'delete the account tester@example.com',
        'deleted-ids.json',
        'after.sqlite',
        'Record the result',
      ],
    ],
  ])('covers checklist item %i, %s, at stage %i', (_item, _name, stage, expected) => {
    const { output } = runStage(stage)

    for (const text of expected) expect(output).toContain(text)
    expect(output).toContain(stage === 14 ? 'Setup complete' : `Stage ${stage + 1}/14`)
  })

  it('starts the container before the vhost that points at it, and the monitors before .env', () => {
    const list = execFileSync('bash', [scriptPath, '--list'], { encoding: 'utf8' })
    const names = list
      .trim()
      .split('\n')
      .map((line) => line.trim().split(/\s+/)[1])

    expect(names).toHaveLength(14)
    for (const earlier of ['image', 'resend', 'r2', 'monitors']) {
      expect(names.indexOf(earlier)).toBeLessThan(names.indexOf('deploy'))
    }
    expect(names.indexOf('deploy')).toBeLessThan(names.indexOf('vhost'))
    expect(names.slice(-2)).toEqual(['live_checks', 'restore_test'])
  })

  it('prints a vhost that keeps no logs, limits the body and passes the client address on', () => {
    const vhost = execFileSync('bash', [scriptPath, '--print-vhost'], { encoding: 'utf8' })

    for (const line of [
      'server_name lander.logankuzyk.com;',
      'access_log off;',
      'error_log /dev/null;',
      'client_max_body_size 16k;',
      'set $lander http://lander-server:3000;',
      'proxy_set_header Host $host;',
      'proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;',
      'proxy_set_header X-Forwarded-Proto $scheme;',
      'proxy_cache off;',
      'https://www.cloudflare.com/ips/',
    ]) {
      expect(vhost).toContain(line)
    }
    // Nginx takes none of these from the location beside it.
    const lines = (from: string) => {
      const [body = ''] = vhost.slice(vhost.indexOf(from)).split('\n    }')
      return body.split('\n').filter((line) => /^ +(proxy|resolver|set)/.test(line))
    }
    expect(lines('location / {').length).toBeGreaterThan(5)
    expect(lines('location = /v1/photos {')).toEqual(expect.arrayContaining(lines('location / {')))
    expect(lines('location = /v1/stripe/webhook {')).toEqual(lines('location / {'))
    expect(lines('location = /v1/photos {').join()).toContain('proxy_request_buffering off;')
    expect(vhost.match(/client_max_body_size \w+;/g)).toEqual([
      'client_max_body_size 16k;',
      'client_max_body_size 256k;',
      'client_max_body_size 25m;',
    ])
    expect(vhost).not.toMatch(/proxy_set_header CF-Connecting-IP/i)
    // A link to Cloudflare's ranges, not a copy that goes out of date.
    expect(vhost).not.toMatch(/\d+\.\d+\.\d+\.\d+\/\d+/)
  })

  it('prints the compose file as it is, and every name in .env.example with no secret', () => {
    const output = execFileSync('bash', [scriptPath, '--print-snippets'], { encoding: 'utf8' })
    const example = readFileSync(join(serverDirectory, '.env.example'), 'utf8')
    const names = [...example.matchAll(/^# ([A-Z0-9_]+)=/gm)].map(([, name]) => name)

    expect(output).toContain(readFileSync(join(serverDirectory, 'compose.example.yaml'), 'utf8'))
    expect(names).toContain('SERVER_URL')
    for (const name of names) expect(output).toContain(name)
    expect(output).not.toMatch(/(SECRET|KEY|CODE)=/)
  })

  it('uses latest, with no tag to add, once phase 4 is on main', () => {
    const { log, savedAnswers: kept } = runStage(3, { input: ['', 'y', '', 'y'] })
    expect(log('curl')).toContain('/manifests/latest')
    expect(kept).toContain("IMAGE_TAG='latest'")

    const deploy = runStage(10, { saved: savedAnswers.replace('phase-4', 'latest') })
    expect(deploy.output).not.toContain('s|lander-ntp-server')
  })

  it('takes another sending subdomain, but not the root or the server itself', () => {
    const input = (domain: string) => ['', domain, '203.0.113.10']
    const other = runStage(1, { input: input('post.logankuzyk.com'), saved: '' })
    expect(other.savedAnswers).toContain("MAIL_DOMAIN='post.logankuzyk.com'")

    for (const domain of ['logankuzyk.com', 'lander.logankuzyk.com', 'mail.example.com']) {
      const refused = runStage(1, { input: input(domain), saved: '' })
      expect(refused.status).toBe(1)
      expect(refused.output).not.toContain('Stage 2/14')
    }
  })

  it('says how to sign in on the VPS when the image is private', () => {
    const { output } = runStage(3, { alwaysBad: 'image', input: ['', 'n', '', 'y', 'y'] })

    expect(output).toContain('docker login ghcr.io')
    expect(output).toContain('read:packages')
    expect(output).toContain('Stage 4/14')
  })

  it.each([
    ['a missing MX record', 'mx', 4, ['', 'y', 'y']],
    ['a second SPF record at the root', 'spf', 4, ['', 'y', 'y']],
    ['a missing SPF record for sending', 'sending-spf', 5, ['', 'y', 'y', 'eu-west-1', 'y']],
    ['a missing DKIM record', 'dkim', 5, ['', 'y', 'y', 'eu-west-1', 'y']],
    ['an A record that shows the VPS', 'dns', 9, ['', 'y', 'y']],
    ['a TLS failure', 'tls', 12, ['y']],
    ['a wrong health answer', 'health', 12, ['y']],
    ['a refused preflight', 'preflight', 12, ['y']],
    ['a preflight that does not allow PUT', 'put', 12, ['y']],
    ['a request that sends an email', 'sent', 13, ['y', '', 'y', 'y', dumpKey]],
    ['a fourth request that is let through', 'limit', 13, ['y', '', 'y', 'y', dumpKey]],
  ])('does not pass %s until it is put right', (_name, bad, stage, input) => {
    const again = runStage(stage, { bad, input: ['', ...input] })
    expect(again.output).toContain('Check again?')
    expect(again.output).toContain(stage === 13 ? 'Open the bucket' : `Stage ${stage + 1}/14`)

    const never = runStage(stage, { alwaysBad: bad })
    expect(never.status).toBe(1)
    expect(never.output).not.toContain(`Stage ${stage + 1}/14`)
  })

  // A record for the sending subdomain or for the whole domain will do, so both have to be missing.
  it('does not pass a domain with no DMARC record', () => {
    const { output, status } = runStage(5, { alwaysBad: 'dmarc' })

    expect(status).toBe(1)
    expect(output).toContain('DMARC: not found')
    expect(output).not.toContain('Stage 6/14')
  })

  it.each([
    [undefined, true],
    ['403', true],
    ['200', false],
    ['301', false],
    ['400', false],
    ['502', false],
  ])('takes the answer %s from the VPS itself for closed: %s', (origin, closed) => {
    // At the vhost, and again once /health has passed.
    for (const [stage, input] of [
      [11, ['', 'y', 'y', '']],
      [12, ['', '']],
    ] as const) {
      const { output } = runStage(stage, { input: [...input], origin })
      expect(output.includes('closed to callers')).toBe(closed)
      expect(output.includes('It answers without Cloudflare')).toBe(!closed)
      expect(output).toContain(`Stage ${stage + 1}/14`)
    }
    expect(runStage(12).output).toMatch(/Health response[^]*The VPS itself answered/)
  })

  it('tests the vhost against a copy before anything of it is live', () => {
    const { output } = runStage(11)
    const trial = output.indexOf('nginx -T -c /tmp/trial/nginx.conf')

    expect(trial).toBeGreaterThan(0)
    expect(trial).toBeLessThan(output.indexOf('git pull'))
    const refused = runStage(11, { input: ['', 'n'] })
    expect(refused.status).toBe(1)
    expect(refused.output).toContain('nothing is live yet')
    expect(refused.output).not.toContain('git pull')
  })

  it('does not leave a failed vhost in place', () => {
    const left = runStage(11, { input: ['', 'y', 'n', '', 'failed'] })
    expect(left.status).toBe(1)
    expect(left.output).toContain(
      'mv /home/debian/infra/nginx/conf.d/lander.logankuzyk.com.conf /tmp/ && cd /home/debian/infra && docker compose exec nginx nginx -t',
    )
    expect(left.output).not.toContain('Revert the commit')

    const out = runStage(11, { input: ['', 'y', 'n', 'failed', 'passed'] })
    expect(out.status).toBe(1)
    expect(out.output).toContain('Revert the commit')
    expect(out.output).toContain('--from 11')
    expect(out.output).not.toContain('Stage 12/14')
  })

  it('looks for every kind of address in the server log, and not for its usual lines', () => {
    const pattern = runStage(13).output.match(/grep -E '([^']+)'/)?.[1] ?? 'none'
    const finds = (line: string) =>
      spawnSync('grep', ['-E', pattern], { input: `server-1  | ${line}\n` }).status === 0

    for (const secret of [
      '203.0.113.9',
      '2001:db8::1',
      '2001:0db8:85a3:0000:0000:8a2e:0370:7334',
      'fe80::1',
      '::1',
      '::ffff:203.0.113.9',
      '[2001:db8::1]:443',
      'person@example.com',
    ]) {
      expect(finds(`{"error":"${secret}"}`), secret).toBe(true)
    }
    for (const line of [
      '{"durationMs":15,"route":"/api/auth/email-otp/send-verification-otp","status":403}',
      '{"durationMs":0,"route":"/v1/devices/:id","status":204}',
      '{"error":"TypeError ECONNREFUSED","level":"error","source":"server"}',
      '(node:1) ExperimentalWarning: SQLite is an experimental feature and might change at any time',
      'Nightly database dump uploaded: dumps/lander-20260131T031700Z.db.gz',
      'Nightly database dump failed ObjectStoreError HTTP_403',
    ]) {
      expect(finds(line), line).toBe(false)
    }
  })

  it('links to the package in the repository it belongs to', () => {
    expect(runStage(3).output).toContain(
      'https://github.com/logankuzyk/lander-ntp/pkgs/container/lander-ntp-server',
    )
  })

  it.each(['dumps/lander-20200101T031700Z.db.gz', 'deleted-ids.json', ''])(
    'does not take %j for a recent dump in R2',
    (key) => {
      const { output, status } = runStage(13, {
        input: ['', 'y', '', 'y', key, 'n'],
        saved: savedAnswers.replace(/DUMP_KEY.*\n/, ''),
      })

      expect(status).toBe(1)
      expect(output).toContain('R2 is required before launch')
      expect(output).not.toContain('Setup complete')
    },
  )

  it.each(['deletion', 'integrity'])('fails the restore test on a bad %s', (alwaysBad) => {
    const { output, status } = runStage(14, { alwaysBad })

    expect(status).toBe(1)
    expect(output).toContain('not have the test account')
  })

  it('stops at a stage, says how to go on, and goes on there', () => {
    const stopped = runWizard({ input: ['', '', '203.0.113.10', 'n'] })
    expect(stopped.status).toBe(1)
    expect(stopped.output).toContain('stand-up.sh --from 2')
    expect(stopped.savedAnswers).toContain("NEXT_STAGE='2'")

    const resumed = runWizard({ input: ['y', '', 'y'], saved: stopped.savedAnswers })
    expect(resumed.output).not.toContain('Stage 1/14')
    expect(resumed.output).toContain('Stage 2/14')
    expect(resumed.output).toContain('Stage 3/14')
  })

  it.each([['--from', '0'], ['--from', '15'], ['--from'], ['--unknown']])(
    'refuses %s %s',
    (...args) => {
      const { output, status } = runWizard({ args: args.filter(Boolean) })

      expect(status).toBe(1)
      expect(output).toContain('Usage:')
    },
  )
})
