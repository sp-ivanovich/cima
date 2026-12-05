/** CATIA connector service (main process): script generation + execution through cscript.exe. */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type {
  CatiaFeatureResult,
  CatiaAnnotationRequest,
  CatiaDrawingRequest,
  CatiaImportResult,
  ReferenceFile,
  CatiaInspection,
  CatiaJobEvent,
  CatiaJobResult,
  CatiaPushRequest,
  CatiaScriptEvent,
  CatiaScriptRequest,
  CatiaSetParametersRequest,
  CatiaStatus,
  CatiaTarget,
  TemplateReadResult,
} from '@shared/catia/types'
import type { AppSettings } from '@shared/settings'
import { validateModel } from '@shared/model/validate'
import { applyCatiaValues, joinChunks } from '@shared/catia/roundtrip'
import { sheetMetalStartModelProblem } from '@shared/catia/sheet-metal'
import { generateScript } from './generator'
import { generateAnnotationScript, generateDrawingScript } from './drawing-script'
import { drawingTemplateScript, exportStepScript, inspectScript, setParametersScript, statusScript } from './aux-scripts'
import { parseTemplateEvents } from '@shared/drawing/template'
import { parseCatiaCaption } from './caption'
import { readCatiaWindowTitle } from './session-title'
import { cscriptPath, runScript, writeScript, type RunningScript } from './runner'
import { appLog } from '../logs'

export interface CatiaService {
  status(): Promise<CatiaStatus>
  generateScript(request: CatiaScriptRequest): string
  push(request: CatiaPushRequest, emit: (e: CatiaJobEvent) => void): Promise<CatiaJobResult>
  createDrawing(request: CatiaDrawingRequest, emit: (e: CatiaJobEvent) => void): Promise<CatiaJobResult>
  createAnnotations(request: CatiaAnnotationRequest, emit: (e: CatiaJobEvent) => void): Promise<CatiaJobResult>
  /** Reads the title block (texts, table cells, ditto texts) of a .CATDrawing start model. */
  readDrawingTemplate(template: string): Promise<TemplateReadResult>
  cancel(jobId: string): void
  inspect(): Promise<CatiaInspection>
  importModel(): Promise<CatiaImportResult>
  exportReference(): Promise<ReferenceFile>
  setParameters(request: CatiaSetParametersRequest, emit: (e: CatiaJobEvent) => void): Promise<CatiaJobResult>
}

export function createCatiaService(deps: { getSettings(): AppSettings; tempDir: string }): CatiaService {
  const jobs = new Map<string, RunningScript>()
  const isWin = process.platform === 'win32'

  const scriptFile = (name: string) => {
    fs.mkdirSync(deps.tempDir, { recursive: true })
    return path.join(deps.tempDir, name)
  }

  const requireWindows = () => {
    if (!isWin) throw new Error('La conexión con CATIA solo está disponible en Windows.')
    if (!fs.existsSync(cscriptPath())) throw new Error('No se encuentra cscript.exe (Windows Script Host).')
  }

  async function runAux(name: string, text: string, timeoutMs = 30_000) {
    requireWindows()
    const file = scriptFile(name)
    writeScript(file, text)
    return runScript(file, { timeoutMs }).promise
  }

  const logJobErrors = (what: string, r: CatiaJobResult): void => {
    if (r.ok || r.cancelled) return
    for (const e of r.errors.slice(0, 40)) appLog('error', 'catia', `${what} ${r.jobId}: ${e}`)
    if (r.timedOut) appLog('error', 'catia', `${what} ${r.jobId}: timeout`)
    if (r.scriptPath) appLog('info', 'catia', `${what} ${r.jobId}: script generado en ${r.scriptPath}`)
  }

  function validateRequest(req: CatiaScriptRequest): void {
    const v = validateModel(req.model)
    const errors = v.issues.filter((i) => i.severity === 'error')
    if (!v.ok || errors.length) {
      throw new Error(`El modelo no es válido: ${errors.slice(0, 5).map((i) => `${i.path}: ${i.message}`).join('; ')}`)
    }
    const sm = sheetMetalStartModelProblem(req.model, req.options)
    if (sm) throw new Error(sm)
  }

  function toResult(
    jobId: string,
    run: Awaited<RunningScript['promise']>,
    scriptPath?: string,
  ): CatiaJobResult {
    const features: CatiaFeatureResult[] = []
    const errors: string[] = []
    const warnings: string[] = []
    const savedFiles: string[] = []
    let endOk: boolean | null = null
    for (const e of run.events) {
      if (e.t === 'feature') {
        features.push({ part: e.part, feature: e.feature, status: e.status, msg: e.msg })
        if (e.status === 'error') errors.push(`${e.part}/${e.feature}: ${e.msg ?? ''}`)
      } else if (e.t === 'part' && e.status === 'error') errors.push(`${e.part}: ${e.msg ?? ''}`)
      else if (e.t === 'log' && e.level === 'error') errors.push(e.msg)
      else if (e.t === 'log' && e.level === 'warn') warnings.push(e.msg)
      else if (e.t === 'saved') savedFiles.push(e.path)
      else if (e.t === 'end') endOk = e.ok
    }
    // Runtime errors of the script itself (VBScript error dialog text goes to stderr with //nologo).
    for (const l of run.stderr) errors.push(l)
    if (run.timedOut) errors.push('Tiempo de espera agotado: revisa si CATIA muestra un cuadro de diálogo esperando respuesta.')
    if (endOk === null && !run.cancelled && !run.timedOut && errors.length === 0) {
      errors.push(`El script terminó sin informe final (código ${run.exitCode ?? 'desconocido'}).`)
    }
    return {
      jobId,
      ok: !run.cancelled && !run.timedOut && endOk === true && errors.length === 0,
      exitCode: run.exitCode,
      cancelled: run.cancelled,
      timedOut: run.timedOut,
      durationMs: run.durationMs,
      features,
      errors,
      warnings,
      savedFiles,
      scriptPath,
    }
  }

  /** Writes and runs a generated script as a cancellable job whose events are forwarded to the renderer. */
  async function runJob(kind: string, jobId: string, text: string, emit: (e: CatiaJobEvent) => void, timeoutMs: number): Promise<CatiaJobResult> {
    const file = scriptFile(`cima-${kind}-${jobId.replace(/[^A-Za-z0-9_-]/g, '')}.vbs`)
    writeScript(file, text)
    const running = runScript(file, {
      timeoutMs,
      onEvent: (event: CatiaScriptEvent) => emit({ jobId, type: 'script', event }),
      onStdout: (line) => emit({ jobId, type: 'stdout', line }),
      onStderr: (line) => emit({ jobId, type: 'stderr', line }),
    })
    jobs.set(jobId, running)
    try {
      const result = toResult(jobId, await running.promise, file)
      logJobErrors(kind, result)
      return result
    } finally {
      jobs.delete(jobId)
    }
  }

  const failed = (jobId: string, message: string): CatiaJobResult => {
    appLog('error', 'catia', `job ${jobId}: ${message}`)
    return ({
      jobId,
      ok: false,
      exitCode: null,
      cancelled: false,
      timedOut: false,
      durationMs: 0,
      features: [],
      errors: [message],
      warnings: [],
      savedFiles: [],
    })
  }

  return {
    async status(): Promise<CatiaStatus> {
      const base: CatiaStatus = { platformSupported: isWin, cscriptAvailable: isWin && fs.existsSync(cscriptPath()), running: false }
      if (!base.platformSupported || !base.cscriptAvailable) return base
      try {
        const r = await runAux('cima-status.vbs', statusScript(), 20_000)
        const ev = r.events.find((e) => (e as { t: string }).t === 'status') as unknown as
          | {
              running: boolean
              target?: CatiaTarget
              version?: string
              docName?: string
              docType?: string
              docPath?: string
              caption?: string
              cima?: string
              error?: string
            }
          | undefined
        if (!ev) return { ...base, error: r.stderr.join(' ') || 'Sin respuesta del script de estado' }
        // Session context (program, department, user) lives in the CATIA main window title bar
        // (process cnext); the COM window captions are a secondary source.
        const title = (await readCatiaWindowTitle().catch(() => null)) ?? ev.caption ?? ''
        const cap = parseCatiaCaption(title)
        return {
          ...base,
          running: ev.running,
          target: ev.target,
          version: ev.version,
          activeDocument: ev.docName
            ? { name: ev.docName, type: ev.docType ?? '', ...(ev.cima === 'model' || ev.cima === 'edit' ? { cima: ev.cima } : {}) }
            : undefined,
          docPath: ev.docPath || undefined,
          program: cap.program ?? undefined,
          department: cap.department ?? undefined,
          user: cap.user ?? undefined,
          host: os.hostname(),
          error: ev.running ? undefined : 'CATIA no está abierto (o no está registrado para automatización COM).',
        }
      } catch (e) {
        appLog('warn', 'catia', `status: ${(e as Error).message}`)
        return { ...base, error: (e as Error).message }
      }
    },

    generateScript(req) {
      validateRequest(req)
      return generateScript(req)
    },

    async push(req, emit) {
      try {
        requireWindows()
        validateRequest(req)
      } catch (e) {
        return failed(req.jobId, (e as Error).message)
      }
      // CIMA only works on the open CATIA session: refuse when it does not answer.
      const st = await this.status()
      if (!st.running) {
        return failed(req.jobId, 'CATIA no está abierto (o no responde): abre CATIA V5/3DEXPERIENCE con una sesión activa y pulsa «Actualizar» en la pestaña CATIA.')
      }
      const settings = deps.getSettings()
      const timeoutMs = req.timeoutMs ?? Math.max(30, settings.catia.timeoutSec) * 1000
      const text = generateScript({ ...req, options: { ...req.options, flavor: 'vbs' } })
      const file = scriptFile(`cima-push-${req.jobId.replace(/[^A-Za-z0-9_-]/g, '')}.vbs`)
      writeScript(file, text)
      const running = runScript(file, {
        timeoutMs,
        onEvent: (event: CatiaScriptEvent) => emit({ jobId: req.jobId, type: 'script', event }),
        onStdout: (line) => emit({ jobId: req.jobId, type: 'stdout', line }),
        onStderr: (line) => emit({ jobId: req.jobId, type: 'stderr', line }),
      })
      jobs.set(req.jobId, running)
      try {
        const result = await toResult(req.jobId, await running.promise, file)
        logJobErrors('push', result)
        return result
      } finally {
        jobs.delete(req.jobId)
      }
    },

    async createDrawing(req, emit) {
      try {
        requireWindows()
      } catch (e) {
        return failed(req.jobId, (e as Error).message)
      }
      const st = await this.status()
      if (!st.running) return failed(req.jobId, 'CATIA no está abierto (o no responde): abre CATIA con la pieza y pulsa «Actualizar».')
      const settings = deps.getSettings()
      const text = generateDrawingScript({
        target: req.target,
        layout: req.layout,
        template: req.template,
        templateFields: req.template ? req.templateFields : undefined,
        generateDimensions: req.generateDimensions,
        source: req.source,
      })
      return runJob('drawing', req.jobId, text, emit, Math.max(60, settings.catia.timeoutSec) * 1000)
    },

    async readDrawingTemplate(template) {
      const fail = (error: string): TemplateReadResult => ({ ok: false, template, fields: [], tables: [], error })
      if (!/\.catdrawing$/i.test(template)) return fail('La plantilla debe ser un fichero .CATDrawing.')
      try {
        requireWindows()
        const r = await runAux('cima-template.vbs', drawingTemplateScript(template), 120_000)
        const events = r.events as unknown as Array<Record<string, unknown>>
        const status = events.find((e) => e.t === 'status')
        if (!events.some((e) => e.t === 'template')) {
          const msg = String(status?.error ?? (r.stderr.join(' ') || (r.timedOut ? 'Tiempo de espera agotado' : 'CATIA no responde')))
          appLog('error', 'catia', `readDrawingTemplate: ${msg}`)
          return fail(msg)
        }
        const res = parseTemplateEvents(template, events)
        appLog('info', 'catia', `readDrawingTemplate: ${template} -> ${res.fields.length} textos (${res.tables.length} tablas, ${res.components ?? 0} componentes)`)
        return res
      } catch (e) {
        appLog('error', 'catia', `readDrawingTemplate: ${(e as Error).message}`)
        return fail((e as Error).message)
      }
    },

    async createAnnotations(req, emit) {
      try {
        requireWindows()
      } catch (e) {
        return failed(req.jobId, (e as Error).message)
      }
      const st = await this.status()
      if (!st.running) return failed(req.jobId, 'CATIA no está abierto (o no responde): abre CATIA con la pieza y pulsa «Actualizar».')
      const settings = deps.getSettings()
      const text = generateAnnotationScript({
        target: req.target,
        annotations: req.annotations,
        notes: req.notes,
        bbox: req.bbox,
        viewNormals: req.viewNormals,
        source: req.source,
      })
      return runJob('fta', req.jobId, text, emit, Math.max(60, settings.catia.timeoutSec) * 1000)
    },

    cancel(jobId) {
      jobs.get(jobId)?.cancel()
    },

    async inspect(): Promise<CatiaInspection> {
      try {
        const r = await runAux('cima-inspect.vbs', inspectScript(), 60_000)
        const head = r.events.find((e) => (e as { t: string }).t === 'inspect') as unknown as
          | { ok: boolean; docName?: string; docType?: string; error?: string }
          | undefined
        const status = r.events.find((e) => (e as { t: string }).t === 'status') as unknown as { error?: string } | undefined
        if (!head) {
          const msg = status?.error ?? (r.stderr.join(' ') || 'CATIA no responde')
          appLog('error', 'catia', `inspect: ${msg}`)
          return { ok: false, parameters: [], error: msg }
        }
        const params = r.events
          .filter((e) => (e as { t: string }).t === 'param')
          .map((e) => {
            const p = e as unknown as { name: string; value: string; numeric: string; kind: string; user: boolean }
            const num = p.numeric === '' ? undefined : Number(p.numeric)
            return { name: p.name, value: p.value, numeric: Number.isFinite(num) ? num : undefined, kind: p.kind, userParameter: p.user }
          })
        return { ok: head.ok, documentName: head.docName, documentType: head.docType, parameters: params, error: head.error }
      } catch (e) {
        appLog('error', 'catia', `inspect: ${(e as Error).message}`)
        return { ok: false, parameters: [], error: (e as Error).message }
      }
    },

    async importModel(): Promise<CatiaImportResult> {
      const insp = await this.inspect()
      const internal = (name: string) => /(^|\\)CIMA(_|\\|$)/.test(name)
      const userParams = insp.parameters.filter((p) => p.userParameter && !internal(p.name))
      const base: CatiaImportResult = {
        ok: insp.ok,
        documentName: insp.documentName,
        documentType: insp.documentType,
        cimaOrigin: false,
        changedInCatia: [],
        parameters: userParams,
        warnings: [],
        error: insp.error,
      }
      if (!insp.ok) return base
      // Changes applied from CIMA to an existing part live in the set CIMA_Cambios: that part is brought
      // with «Traer pieza» (its geometry is not a CIMA model).
      const editData = (name: string) => /(^|\\)CIMA_Cambios\\/.test(name)
      const json = joinChunks(insp.parameters.filter((p) => !editData(p.name)))
      if (!json) {
        base.warnings.push(
          insp.parameters.some((p) => editData(p.name))
            ? 'Esta pieza no la creó CIMA, pero tiene cambios aplicados desde CIMA: tráela con «Traer pieza» para ver y seguir editando esos cambios.'
            : 'Este documento no lo creó CIMA: tráelo con «Traer pieza» para modificarlo desde CIMA o diseñar piezas que encajen con él.',
        )
        return base
      }
      const v = validateModel(json)
      if (!v.ok || !v.model) {
        const msg = v.issues.filter((i) => i.severity === 'error').slice(0, 3).map((i) => `${i.path}: ${i.message}`).join('; ')
        appLog('error', 'catia', `importModel: modelo CIMA dañado en ${insp.documentName}: ${msg}`)
        return { ...base, ok: false, cimaOrigin: true, error: `El modelo CIMA guardado en el documento no es válido (${msg}).` }
      }
      // Values changed by hand in CATIA win; user parameters are preferred over same-named internal ones.
      const ordered = [...insp.parameters.filter((p) => !p.userParameter), ...userParams]
      const { model, changed } = applyCatiaValues(v.model, ordered)
      const partIdParam = insp.parameters.find((p) => /(^|\\)CIMA_PART_ID$/.test(p.name))
      const partId = partIdParam ? partIdParam.value.replace(/^"|"$/g, '') || undefined : undefined
      if (model.kind === 'assembly' && partId) {
        base.warnings.push(
          `Esta pieza pertenece al ensamblaje «${model.name}»: se importa el ensamblaje completo. Para actualizarlo en CATIA se generan documentos nuevos.`,
        )
      }
      appLog('info', 'catia', `importModel: ${insp.documentName} -> modelo CIMA «${model.name}» (${changed.length} parámetros cambiados en CATIA)`)
      return { ...base, cimaOrigin: true, model, partId, changedInCatia: changed }
    },

    async exportReference(): Promise<ReferenceFile> {
      // Saved in %TEMP%\cima as <document name>.stp: kept, overwritten on each export of the same document.
      const REFERENCE_DIR = deps.tempDir
      try {
        fs.mkdirSync(REFERENCE_DIR, { recursive: true })
      } catch (e) {
        return { ok: false, error: `No se pudo crear ${REFERENCE_DIR}: ${(e as Error).message}` }
      }
      try {
        // Big assemblies can take a while to export.
        const r = await runAux('cima-export-step.vbs', exportStepScript(REFERENCE_DIR), 300_000)
        const ev = r.events.find((e) => (e as { t: string }).t === 'export') as unknown as
          | { ok: boolean; docName?: string; path?: string; session?: string; changesOff?: number; error?: string }
          | undefined
        const chunks = r.events
          .filter((e) => (e as { t: string }).t === 'chunk')
          .map((e) => e as unknown as { name: string; value: string })
        const status = r.events.find((e) => (e as { t: string }).t === 'status') as unknown as { error?: string } | undefined
        if (!ev) {
          const msg = status?.error ?? (r.stderr.join(' ') || (r.timedOut ? 'Tiempo de espera agotado' : 'CATIA no responde'))
          appLog('error', 'catia', `exportReference: ${msg}`)
          return { ok: false, error: msg }
        }
        if (!ev.ok) return { ok: false, error: ev.error }
        if (!ev.path || !fs.existsSync(ev.path)) return { ok: false, error: `CATIA no generó el fichero STEP en ${REFERENCE_DIR}.` }
        const data = new Uint8Array(fs.readFileSync(ev.path))
        appLog('info', 'catia', `exportReference: ${ev.docName} -> ${ev.path} (${data.byteLength} bytes)`)
        const out: ReferenceFile = {
          ok: true,
          name: (ev.docName ?? 'CATIA').replace(/\.(CATPart|CATProduct)$/i, ''),
          data,
          path: ev.path,
          documentName: ev.docName,
        }
        // Changes applied before from CIMA: their model comes back so they can be edited and applied again.
        const json = chunks.length ? joinChunks(chunks) : null
        if (json && ev.session) {
          const v = validateModel(json)
          if (v.ok && v.model && v.model.parts[0]?.base === 'reference') {
            out.editModel = v.model
            out.session = ev.session
            appLog('info', 'catia', `exportReference: ${ev.docName} lleva cambios de CIMA (${ev.changesOff ?? 0} operaciones desactivadas durante la exportación)`)
          } else {
            appLog('warn', 'catia', `exportReference: registro de cambios de CIMA no válido en ${ev.docName}`)
          }
        }
        return out
      } catch (e) {
        appLog('error', 'catia', `exportReference: ${(e as Error).message}`)
        return { ok: false, error: (e as Error).message }
      }
    },

    async setParameters(req, emit) {
      const jobId = `params-${Date.now()}`
      try {
        requireWindows()
        const file = scriptFile('cima-setparams.vbs')
        writeScript(file, setParametersScript(req.values))
        const run = await runScript(file, {
          timeoutMs: 120_000,
          onEvent: (event) => emit({ jobId, type: 'script', event }),
        }).promise
        const result = toResult(jobId, run, file)
        logJobErrors('setParameters', result)
        return result
      } catch (e) {
        return failed(jobId, (e as Error).message)
      }
    },
  }
}
