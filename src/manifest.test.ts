import { describe, expect, it } from 'vitest'
import type { ConfigEnv } from 'wxt'

import accountConfig from '@/account/config'
import { accountHostPermission } from '@/account/serverAddress'

import config from '../wxt.config'

describe('extension manifest description', () => {
  it('fits the 132 characters Chrome allows for the summary', async () => {
    const manifestFactory = config.manifest
    if (typeof manifestFactory !== 'function') throw new Error('Manifest must be a function')
    const { description } = await manifestFactory({
      browser: 'chrome',
      command: 'build',
      manifestVersion: 3,
      mode: 'production',
    })

    expect(description).toBeTruthy()
    expect(description?.length).toBeLessThanOrEqual(132)
  })
})

describe('extension manifest permissions', () => {
  it.each(['chrome', 'firefox', 'edge'] as const)(
    'declares permissions for %s',
    async (browser) => {
      const manifestFactory = config.manifest
      if (typeof manifestFactory !== 'function') throw new Error('Manifest must be a function')
      const env: ConfigEnv = {
        browser,
        command: 'build',
        manifestVersion: 3,
        mode: 'production',
      }
      const manifest = await manifestFactory(env)

      expect(manifest.permissions).toEqual(['storage'])
      expect(manifest.optional_permissions).toEqual(['bookmarks'])
      expect(manifest).not.toHaveProperty('host_permissions')
      expect(manifest.optional_host_permissions).toEqual([
        accountHostPermission(accountConfig.serverUrl),
      ])

      if (browser === 'firefox') {
        expect(manifest.browser_specific_settings?.gecko?.data_collection_permissions).toEqual({
          optional: ['locationInfo', 'personallyIdentifyingInfo', 'authenticationInfo'],
          required: ['none'],
        })
      }
    },
  )
})
