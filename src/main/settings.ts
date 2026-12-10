/**
 * Persistent settings (userData/settings.json) and API keys encrypted with Electron safeStorage
 * (userData/keys.json). Keys never leave the main process.
 *
 * Settings of older versions (Gemini / Ollama provider kinds, plain lists of model names) are migrated when read
 * (migrateSettings) and written back in the current format. API keys are stored by provider id, which the
 * migration keeps, so they still apply.
 */
import { app, safeStorage } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { applySettingsPatch, isLegacySettings, migrateSettings, type AppSettings, type SettingsPatch } from '@shared/settings'

type StoredKeys = Record<string, { enc: boolean; value: string }>

export class SettingsStore {
  private settings: AppSettings
  private keys: StoredKeys
  private readonly settingsPath: string
  private readonly keysPath: string

  constructor(dir = app.getPath('userData')) {
    fs.mkdirSync(dir, { recursive: true })
    this.settingsPath = path.join(dir, 'settings.json')
    this.keysPath = path.join(dir, 'keys.json')
    this.keys = readJson<StoredKeys>(this.keysPath) ?? {}
    const stored = readJson<unknown>(this.settingsPath)
    this.settings = migrateSettings(stored)
    this.refreshKeyFlags()
    // Keep a copy of a file in the old format, then write the migrated / normalised format back (a missing or
    // unreadable file stays untouched).
    if (stored && isLegacySettings(stored)) {
      const backup = path.join(dir, 'settings.before-models.json')
      try {
        if (!fs.existsSync(backup)) fs.copyFileSync(this.settingsPath, backup)
      } catch {
        /* best effort */
      }
    }
    if (stored) this.persist()
  }

  get(): AppSettings {
    return structuredClone(this.settings)
  }

  update(patch: SettingsPatch): AppSettings {
    const { settings, removed } = applySettingsPatch(this.settings, patch)
    this.settings = settings
    if (removed.length) {
      for (const id of removed) delete this.keys[id]
      writeJson(this.keysPath, this.keys)
    }
    this.refreshKeyFlags()
    this.persist()
    return this.get()
  }

  setApiKey(providerId: string, apiKey: string | null): AppSettings {
    if (!this.settings.providers.some((p) => p.id === providerId)) throw new Error(`Proveedor desconocido: ${providerId}`)
    const trimmed = apiKey?.trim()
    if (!trimmed) {
      delete this.keys[providerId]
    } else if (safeStorage.isEncryptionAvailable()) {
      this.keys[providerId] = { enc: true, value: safeStorage.encryptString(trimmed).toString('base64') }
    } else {
      // Fallback (should not happen on Windows): store obfuscated only.
      this.keys[providerId] = { enc: false, value: Buffer.from(trimmed, 'utf8').toString('base64') }
    }
    writeJson(this.keysPath, this.keys)
    this.refreshKeyFlags()
    this.persist()
    return this.get()
  }

  getApiKey(providerId: string): string | null {
    const k = this.keys[providerId]
    if (!k) return null
    try {
      const buf = Buffer.from(k.value, 'base64')
      return k.enc ? safeStorage.decryptString(buf) : buf.toString('utf8')
    } catch {
      return null
    }
  }

  private refreshKeyFlags(): void {
    for (const p of this.settings.providers) p.hasApiKey = !!this.keys[p.id]
  }

  private persist(): void {
    writeJson(this.settingsPath, this.settings)
  }
}

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T
  } catch {
    return null
  }
}

function writeJson(file: string, data: unknown): void {
  const tmp = `${file}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
  fs.renameSync(tmp, file)
}
