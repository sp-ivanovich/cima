import { describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// The store only needs userData and safeStorage from Electron.
vi.mock('electron', () => ({
  app: { getPath: () => os.tmpdir() },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (s: string) => Buffer.from(s, 'utf8'),
    decryptString: (b: Buffer) => b.toString('utf8'),
  },
}))

const { SettingsStore } = await import('../src/main/settings')

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64')

describe('SettingsStore migration on disk', () => {
  it('migrates an old settings.json, keeps the API keys and a backup of the old file', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cima-settings-'))
    const old = {
      activeProviderId: 'gemini',
      providers: [
        { id: 'gemini', kind: 'gemini', label: 'Google Gemini', baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai/', model: 'gemini-flash-latest', models: ['gemini-flash-latest'], hasApiKey: true, requiresApiKey: true, enabled: true },
        { id: 'custom-1', kind: 'openai-compatible', label: 'Corp', baseURL: 'https://llm.corp/v1', model: 'gpt-4o', models: ['gpt-4o', 'text-only'], hasApiKey: true, requiresApiKey: true, enabled: true },
      ],
    }
    fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify(old))
    fs.writeFileSync(path.join(dir, 'keys.json'), JSON.stringify({ gemini: { enc: false, value: b64('AIza-test') }, 'custom-1': { enc: false, value: b64('sk-corp') } }))

    const store = new SettingsStore(dir)
    const s = store.get()
    expect(s.providers.map((p) => [p.id, p.kind, p.hasApiKey])).toEqual([
      ['gemini', 'openai-compatible', true],
      ['custom-1', 'openai-compatible', true],
    ])
    expect(store.getApiKey('gemini')).toBe('AIza-test')
    expect(store.getApiKey('custom-1')).toBe('sk-corp')
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'settings.before-models.json'), 'utf8'))).toEqual(old)
    const written = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'))
    expect(written.providers[1].models).toEqual([
      { id: 'gpt-4o', capabilities: { text: true, images: true, video: false } },
      { id: 'text-only', capabilities: { text: true, images: false, video: false } },
    ])

    // A second start reads the new format unchanged and does not touch the backup.
    fs.writeFileSync(path.join(dir, 'settings.before-models.json'), 'kept')
    expect(new SettingsStore(dir).get()).toEqual(s)
    expect(fs.readFileSync(path.join(dir, 'settings.before-models.json'), 'utf8')).toBe('kept')

    // Removing a provider deletes its stored key.
    store.update({ removeProviders: ['custom-1'] })
    expect(store.getApiKey('custom-1')).toBeNull()
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'keys.json'), 'utf8'))).not.toHaveProperty('custom-1')
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('a fresh installation starts without providers and writes nothing', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cima-settings-'))
    const s = new SettingsStore(dir).get()
    expect(s.providers).toEqual([])
    expect(fs.existsSync(path.join(dir, 'settings.json'))).toBe(false)
    fs.rmSync(dir, { recursive: true, force: true })
  })
})
