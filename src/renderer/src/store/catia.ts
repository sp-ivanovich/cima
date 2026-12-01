/** CATIA connection status and push jobs (log survives tab switches). */
import { create } from 'zustand'
import type { CatiaImportResult, CatiaInspection, CatiaJobEvent, CatiaJobResult, CatiaStatus } from '@shared/catia/types'
import type { CadModel } from '@shared/model/schema'
import { structureKey } from '@shared/catia/roundtrip'
import { sheetMetalStartModelProblem } from '@shared/catia/sheet-metal'
import { cima } from '../lib/bridge'
import { errorText, uid } from '../lib/labels'
import { catiaOptions } from '../lib/actions'
import { effectiveModel, useModel } from './model'
import { useSettings } from './settings'
import { useChat } from './chat'
import { toast, useUi } from './ui'

/** Document the current model was imported from (round trip CATIA -> CIMA -> CATIA). */
export interface CatiaOrigin {
  documentName: string
  /** structureKey() of the model as it is in CATIA (everything but parameter values). */
  key: string
  /** Non-derived parameter values as they are in CATIA (by parameter name). */
  values: Record<string, number>
  kind: CadModel['kind']
}

/** Non-derived parameter values of a model, by name (model-level and part-level). */
export function parameterValues(model: CadModel): Record<string, number> {
  const out: Record<string, number> = {}
  for (const p of model.parameters) if (!p.expression) out[p.name] = p.value
  for (const part of model.parts) for (const p of part.parameters) if (!p.expression && !(p.name in out)) out[p.name] = p.value
  return out
}

/** Parameters whose value differs from the values known in CATIA. */
export function changedValues(model: CadModel, known: Record<string, number>): Array<{ name: string; value: number }> {
  return Object.entries(parameterValues(model))
    .filter(([name, v]) => known[name] === undefined || Math.abs(known[name]! - v) > 1e-9)
    .map(([name, value]) => ({ name, value }))
}

/** CIMA bookkeeping stored in CATIA documents (model chunks, format, part id, CIMA_* formulas). */
export function isCimaInternalParam(name: string): boolean {
  return name.includes('CIMA_') || name.includes('\\CIMA\\')
}

export interface LogLine {
  id: number
  level: 'info' | 'warn' | 'error' | 'ok'
  text: string
}

interface CatiaState {
  status: CatiaStatus | null
  checking: boolean
  statusError: string | null
  jobId: string | null
  log: LogLine[]
  result: CatiaJobResult | null
  jobError: string | null
  inspection: CatiaInspection | null
  inspecting: boolean
  importing: boolean
  importResult: CatiaImportResult | null
  origin: CatiaOrigin | null
  updating: boolean
  /** Local start model chosen for the next push (path; empty = empty document). */
  startModel: string | null
  setStartModel(path: string | null): void
  /** Custom name for the Part/Product created from the start model (empty = use the model name). */
  startModelName: string
  setStartModelName(name: string): void
  refresh(): Promise<void>
  push(opts?: { inPlace?: boolean }): Promise<boolean>
  /** Runs another CATIA job (drawing, 3D annotations) with the same log, status and cancel handling. */
  runJob(startText: string, okText: string, run: (jobId: string) => Promise<CatiaJobResult>): Promise<boolean>
  importModel(): Promise<void>
  /** Sends the current model back to the document it was imported from. */
  updateInCatia(): Promise<void>
  clearOrigin(): void
  cancel(): void
  inspect(): Promise<void>
  sendValues(values: Array<{ name: string; value: number }>): Promise<void>
  clearLog(): void
}

let lineId = 0

export const useCatia = create<CatiaState>((set, get) => {
  const log = (level: LogLine['level'], text: string) =>
    set((s) => ({ log: [...s.log.slice(-800), { id: ++lineId, level, text }] }))

  return {
    status: null,
    checking: false,
    statusError: null,
    jobId: null,
    log: [],
    result: null,
    jobError: null,
    inspection: null,
    inspecting: false,
    importing: false,
    importResult: null,
    origin: null,
    updating: false,
    startModel: null,
    startModelName: '',

    setStartModel(path) {
      set({ startModel: path })
    },

    setStartModelName(name) {
      set({ startModelName: name })
    },

    async refresh() {
      if (get().checking) return
      set({ checking: true })
      try {
        set({ status: await cima.catia.status(), statusError: null })
      } catch (e) {
        set({ statusError: errorText(e) })
      } finally {
        set({ checking: false })
      }
    },

    async push(opts = {}) {
      const { model, overrides } = useModel.getState()
      if (!model || get().jobId) return false
      if (!get().status?.running) {
        toast('warning', 'CATIA no está activo: abre CATIA y pulsa Actualizar.')
        return false
      }
      const settings = useSettings.getState().settings
      const options = catiaOptions(settings, get().status, 'vbs', get().startModel, get().startModelName, opts.inPlace)
      const problem = sheetMetalStartModelProblem(model, options)
      if (problem) {
        toast('warning', problem)
        return false
      }
      const jobId = uid('job')
      set({ jobId, log: [], result: null, jobError: null })
      log('info', opts.inPlace ? `Reconstruyendo «${model.name}» en el documento abierto…` : `Enviando «${model.name}» a CATIA…`)
      let ok = false
      try {
        const result = await cima.catia.push({ jobId, model, overrides, options, timeoutMs: settings.catia.timeoutSec * 1000 })
        set({ result })
        ok = result.ok
        if (result.cancelled) log('warn', 'Trabajo cancelado.')
        else if (result.timedOut) log('error', 'Tiempo de espera agotado.')
        else log(result.ok ? 'ok' : 'error', result.ok ? `Completado en ${(result.durationMs / 1000).toFixed(1)} s` : 'Terminado con errores.')
        if (result.ok) toast('success', opts.inPlace ? 'Pieza actualizada en CATIA.' : 'Modelo enviado a CATIA.')
        else if (!result.cancelled) toast('error', 'CATIA terminó con errores. Revisa el registro.')
      } catch (e) {
        const msg = errorText(e)
        set({ jobError: msg })
        log('error', msg)
        toast('error', `No se pudo enviar a CATIA: ${msg}`)
      } finally {
        set({ jobId: null })
        void get().refresh()
      }
      return ok
    },

    async runJob(startText, okText, run) {
      if (get().jobId) return false
      if (!get().status?.running) {
        toast('warning', 'CATIA no está activo: abre CATIA y pulsa Actualizar.')
        return false
      }
      const jobId = uid('job')
      set({ jobId, log: [], result: null, jobError: null })
      log('info', startText)
      let ok = false
      try {
        const result = await run(jobId)
        set({ result })
        ok = result.ok
        if (result.cancelled) log('warn', 'Trabajo cancelado.')
        else if (result.timedOut) log('error', 'Tiempo de espera agotado.')
        else log(result.ok ? 'ok' : 'error', result.ok ? `Completado en ${(result.durationMs / 1000).toFixed(1)} s` : 'Terminado con errores.')
        if (result.ok) toast('success', okText)
        else if (!result.cancelled) toast('error', 'CATIA terminó con errores. Revisa el registro en la pestaña CATIA.')
      } catch (e) {
        const msg = errorText(e)
        set({ jobError: msg })
        log('error', msg)
        toast('error', msg)
      } finally {
        set({ jobId: null })
      }
      return ok
    },

    async importModel() {
      if (get().importing) return
      set({ importing: true })
      try {
        const r = await cima.catia.importModel()
        set({ importResult: r })
        if (!r.ok) {
          toast('error', r.error ?? 'No se pudo leer el documento activo de CATIA.')
          return
        }
        if (r.model) {
          const name = r.documentName ?? r.model.name
          useModel.getState().addVersion(r.model, 'import', { prompt: `Importado de CATIA: ${name}`, note: `CATIA: ${name}` })
          set({ origin: { documentName: name, key: structureKey(r.model), values: parameterValues(r.model), kind: r.model.kind } })
          const changed = r.changedInCatia.length ? ` Cambiados en CATIA: ${r.changedInCatia.join(', ')}.` : ''
          useChat.getState().addNotice({
            kind: 'info',
            text: `Modelo importado de CATIA («${name}»).${changed} Pide los cambios en el chat y pulsa «Actualizar en CATIA».`,
          })
          toast('success', `Importado «${name}» desde CATIA.`)
        } else {
          set({ origin: null })
          toast('warning', 'El documento activo no fue creado por CIMA: solo se muestran sus parámetros de usuario.')
        }
      } catch (e) {
        set({ importResult: { ok: false, cimaOrigin: false, changedInCatia: [], parameters: [], warnings: [], error: errorText(e) } })
        toast('error', `No se pudo importar desde CATIA: ${errorText(e)}`)
      } finally {
        set({ importing: false })
      }
    },

    async updateInCatia() {
      const origin = get().origin
      const { model, overrides } = useModel.getState()
      if (!origin || !model || get().updating || get().jobId) return
      if (!get().status?.running) {
        toast('warning', 'CATIA no está activo: abre CATIA y pulsa Actualizar.')
        return
      }
      const eff = effectiveModel(model, overrides)
      const key = structureKey(eff)
      set({ updating: true })
      try {
        if (key === origin.key) {
          const values = changedValues(eff, origin.values)
          if (!values.length) {
            toast('info', 'No hay cambios de parámetros que enviar a CATIA.')
            return
          }
          const r = await cima.catia.setParameters({ values })
          if (r.ok) {
            set({ origin: { ...origin, values: parameterValues(eff) } })
            toast('success', `${values.length} parámetro(s) actualizados en «${origin.documentName}».`)
          } else {
            toast('error', `CATIA devolvió errores: ${r.errors.join('; ') || 'desconocido'}`)
          }
          return
        }
        if (model.kind !== 'part') {
          toast('warning', 'La estructura del ensamblaje ha cambiado: usa «Enviar a CATIA» para crear un documento nuevo.')
          return
        }
        const ok = await useUi.getState().ask({
          title: 'Actualizar en CATIA',
          message: 'Se reconstruirá la pieza dentro del documento abierto en CATIA; las operaciones creadas por CIMA se rehacen. ¿Continuar?',
          okLabel: 'Reconstruir',
        })
        if (!ok) return
        if (await get().push({ inPlace: true })) {
          set({ origin: { ...origin, key, values: parameterValues(eff), kind: eff.kind } })
        }
      } catch (e) {
        toast('error', `No se pudo actualizar CATIA: ${errorText(e)}`)
      } finally {
        set({ updating: false })
      }
    },

    clearOrigin() {
      set({ origin: null, importResult: null })
    },

    cancel() {
      const id = get().jobId
      if (id) void cima.catia.cancel(id).catch(() => {})
    },

    async inspect() {
      set({ inspecting: true })
      try {
        const inspection = await cima.catia.inspect()
        set({ inspection })
        if (!inspection.ok) toast('warning', inspection.error ?? 'No se pudo leer el documento activo.')
      } catch (e) {
        set({ inspection: { ok: false, parameters: [], error: errorText(e) } })
      } finally {
        set({ inspecting: false })
      }
    },

    async sendValues(values) {
      if (!values.length) return
      try {
        const r = await cima.catia.setParameters({ values })
        if (r.ok) toast('success', `${values.length} parámetro(s) actualizados en CATIA.`)
        else toast('error', `CATIA devolvió errores: ${r.errors.join('; ') || 'desconocido'}`)
        void get().inspect()
      } catch (e) {
        toast('error', `No se pudieron enviar los valores: ${errorText(e)}`)
      }
    },

    clearLog() {
      set({ log: [], result: null, jobError: null })
    },
  }
})

let listening = false
export function startCatiaEvents(): void {
  if (listening) return
  listening = true
  cima.catia.onEvent((ev: CatiaJobEvent) => {
    const st = useCatia.getState()
    if (!st.jobId || ev.jobId !== st.jobId) return
    const add = (level: LogLine['level'], text: string) =>
      useCatia.setState((s) => ({ log: [...s.log.slice(-800), { id: ++lineId, level, text }] }))
    if (ev.type === 'stderr') return add('error', ev.line)
    if (ev.type === 'stdout') return ev.line.trim() ? add('info', ev.line) : undefined
    const e = ev.event
    switch (e.t) {
      case 'start':
        add('info', `Conectado a CATIA ${e.target === '3dx' ? '3DEXPERIENCE' : 'V5'}${e.version ? ` (${e.version})` : ''}`)
        break
      case 'log':
        add(e.level, e.msg)
        break
      case 'part':
        add(e.status === 'error' ? 'error' : e.status === 'ok' ? 'ok' : 'info', `Pieza ${e.part}: ${e.status === 'start' ? 'creando…' : e.status === 'ok' ? 'creada' : `error${e.msg ? ` — ${e.msg}` : ''}`}`)
        break
      case 'feature':
        add(
          e.status === 'error' ? 'error' : e.status === 'skipped' ? 'warn' : 'ok',
          `${e.part}/${e.feature}: ${e.status === 'ok' ? 'ok' : e.status === 'skipped' ? 'omitida' : 'error'}${e.msg ? ` — ${e.msg}` : ''}`,
        )
        break
      case 'saved':
        add('ok', `Guardado: ${e.path}`)
        break
      case 'end':
        add(e.ok ? 'ok' : 'error', `Fin: ${e.errors} error(es), ${e.warnings} aviso(s)`)
        break
    }
  })
}
