/** File dialogs: projects (.cima) and generic exports. */
import { app, BrowserWindow, dialog } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import type { FileFilter, SaveResult } from '@shared/ipc'
import type { ReferenceFile } from '@shared/catia/types'
import { PROJECT_EXTENSION, isCimaProject, type CimaProject } from '@shared/project'

const PROJECT_FILTERS = [{ name: 'Proyecto CIMA', extensions: [PROJECT_EXTENSION] }]

export async function openProject(win: BrowserWindow | null): Promise<{ path: string; project: CimaProject } | null> {
  const opts = { title: 'Abrir proyecto', filters: PROJECT_FILTERS, properties: ['openFile' as const] }
  const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
  if (res.canceled || res.filePaths.length === 0) return null
  const file = res.filePaths[0]!
  const data = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown
  if (!isCimaProject(data)) throw new Error('El archivo no es un proyecto CIMA válido.')
  return { path: file, project: data }
}

export async function saveProject(
  win: BrowserWindow | null,
  project: CimaProject,
  options: { path?: string; saveAs?: boolean } = {},
): Promise<SaveResult> {
  let target = options.saveAs ? undefined : options.path
  if (!target) {
    const opts = {
      title: 'Guardar proyecto',
      defaultPath: `${sanitizeFileName(project.name || 'proyecto')}.${PROJECT_EXTENSION}`,
      filters: PROJECT_FILTERS,
    }
    const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
    if (res.canceled || !res.filePath) return { ok: false, canceled: true }
    target = res.filePath
  }
  try {
    fs.writeFileSync(target, JSON.stringify({ ...project, updatedAt: new Date().toISOString() }, null, 2), 'utf8')
    return { ok: true, path: target }
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
}

export async function saveFile(
  win: BrowserWindow | null,
  req: { title?: string; defaultName: string; filters: FileFilter[]; data: string | Uint8Array },
): Promise<SaveResult> {
  const opts = { title: req.title ?? 'Exportar', defaultPath: sanitizeFileName(req.defaultName), filters: req.filters }
  const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
  if (res.canceled || !res.filePath) return { ok: false, canceled: true }
  try {
    fs.writeFileSync(res.filePath, typeof req.data === 'string' ? req.data : Buffer.from(req.data))
    return { ok: true, path: res.filePath }
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
}

/** Maximum size of a reference STEP file (larger files make the viewer and the analysis too slow). */
const MAX_REFERENCE_BYTES = 200 * 1024 * 1024

export async function openReferenceStep(win: BrowserWindow | null): Promise<ReferenceFile | null> {
  const opts = {
    title: 'Abrir STEP de referencia',
    filters: [{ name: 'STEP', extensions: ['stp', 'step', 'STP', 'STEP'] }],
    properties: ['openFile' as const],
  }
  const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
  if (res.canceled || res.filePaths.length === 0) return null
  const file = res.filePaths[0]!
  try {
    const size = fs.statSync(file).size
    if (size > MAX_REFERENCE_BYTES) return { ok: false, error: `El STEP ocupa ${Math.round(size / 1048576)} MB (máximo 200 MB).` }
    return { ok: true, path: file, name: path.basename(file).replace(/\.(stp|step)$/i, ''), data: new Uint8Array(fs.readFileSync(file)) }
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
}

/**
 * Saves a drawing sheet (SVG) as a PDF page of the exact paper size, printed by a hidden window (no scripts).
 */
export async function exportDrawingPdf(
  win: BrowserWindow | null,
  req: { svg: string; width: number; height: number; defaultName: string },
): Promise<SaveResult> {
  const opts = {
    title: 'Exportar plano (PDF)',
    defaultPath: sanitizeFileName(req.defaultName.endsWith('.pdf') ? req.defaultName : `${req.defaultName}.pdf`),
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  }
  const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
  if (res.canceled || !res.filePath) return { ok: false, canceled: true }
  const w = Math.max(10, Number(req.width) || 297)
  const h = Math.max(10, Number(req.height) || 210)
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>@page{size:${w}mm ${h}mm;margin:0}html,body{margin:0;padding:0;background:#fff}svg{display:block;width:${w}mm;height:${h}mm}</style></head><body>${req.svg}</body></html>`
  const tmp = path.join(app.getPath('temp'), `cima-plano-${Date.now()}.html`)
  const printer = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true } })
  try {
    fs.writeFileSync(tmp, html, 'utf8')
    await printer.loadFile(tmp)
    const pdf = await printer.webContents.printToPDF({
      printBackground: true,
      preferCSSPageSize: true,
      margins: { top: 0, bottom: 0, left: 0, right: 0 },
    })
    fs.writeFileSync(res.filePath, pdf)
    return { ok: true, path: res.filePath }
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  } finally {
    printer.destroy()
    fs.rmSync(tmp, { force: true })
  }
}

export function sanitizeFileName(name: string): string {
  const base = path.basename(name)
  return base.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim() || 'cima'
}
