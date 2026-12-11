/**
 * Typed bridge between the renderer and the main process, exposed as `window.cima` by the preload
 * script. Every method maps 1:1 to an ipcMain.handle channel listed in IPC_CHANNELS.
 */
import type { SheetMetalTableCatalog } from './sheet-metal-table'
import type { ChatRequest, ChatStreamEvent } from './ai/types'
import type { DocumentPart } from './ai/documents'
import type {
  CatiaAnnotationRequest,
  TemplateReadResult,
  CatiaDrawingRequest,
  CatiaImportResult,
  ReferenceFile,
  CatiaInspection,
  CatiaJobEvent,
  CatiaJobResult,
  CatiaPushRequest,
  CatiaScriptRequest,
  CatiaSetParametersRequest,
  CatiaStartModel,
  CatiaStatus,
} from './catia/types'
import type { CimaProject } from './project'
import type { AppSettings, SettingsPatch } from './settings'

export interface AppInfo {
  name: string
  version: string
  platform: NodeJS.Platform | string
  isPackaged: boolean
  electron: string
  userDataPath: string
}

export interface FileFilter {
  name: string
  extensions: string[]
}

export interface SaveResult {
  ok: boolean
  path?: string
  canceled?: boolean
  error?: string
}

export interface ProviderTestResult {
  ok: boolean
  message: string
  latencyMs?: number
  /** Model the server says answered, when it is not the requested one. */
  servedModel?: string
}

/** What a model test checks: a plain text reply, or that a small attached image reaches the model. */
export type ModelTestKind = 'text' | 'image'

export interface ModelListResult {
  ok: boolean
  /** Model ids offered by the server (GET /models), sorted. */
  models: string[]
  message: string
}

export interface StartModelCatalogView {
  models: CatiaStartModel[]
  /** Automatic discovery: DLNames file of the program and its MMaterial folder (when readable). */
  dlNamesFile?: string
  mmaterialDir?: string
  /** Reason when there are no models (no MODLOCAL/DLNames, share without access...). No fallback. */
  error?: string
}

export interface CimaApi {
  app: {
    info(): Promise<AppInfo>
    openExternal(url: string): Promise<void>
    /** Shows a file in the OS file explorer. */
    showItemInFolder(path: string): Promise<void>
    /** Opens the logs folder (<userData>/logs). */
    openLogsFolder(): Promise<void>
    /** Fire-and-forget sink for renderer errors (written to the daily log file). */
    clientLog(level: 'info' | 'warn' | 'error', scope: string, message: string): Promise<void>
  }
  settings: {
    get(): Promise<AppSettings>
    update(patch: SettingsPatch): Promise<AppSettings>
    /** Stores (encrypted) or removes (null) the API key of a provider. */
    setApiKey(providerId: string, apiKey: string | null): Promise<AppSettings>
    /** Lets the user pick a folder (e.g. CATIA save directory). */
    chooseDirectory(title?: string): Promise<string | null>
    /** Lets the user pick an existing file (e.g. the CATPart of the sheet-metal PowerCopies). */
    chooseFile(title?: string, filters?: FileFilter[]): Promise<string | null>
  }
  ai: {
    /** Starts a streamed chat turn. Resolves when the stream has finished (events arrive via onEvent). */
    chat(request: ChatRequest): Promise<void>
    cancel(requestId: string): Promise<void>
    onEvent(listener: (event: ChatStreamEvent) => void): () => void
    /** Connection test of a provider (a short request to its default model, or the model list when it has none). */
    testProvider(providerId: string): Promise<ProviderTestResult>
    /** Short request to one model of a provider ('image' also attaches a small test image). */
    testModel(providerId: string, modelId: string, kind: ModelTestKind): Promise<ProviderTestResult>
    /** Models offered by the provider's server. */
    listModels(providerId: string): Promise<ModelListResult>
  }
  catia: {
    status(): Promise<CatiaStatus>
    /** Generates the script for the request without running it (for preview). */
    generateScript(request: CatiaScriptRequest): Promise<string>
    /** Generates and runs the script with cscript.exe; progress arrives via onEvent. */
    push(request: CatiaPushRequest): Promise<CatiaJobResult>
    /** Creates the native drawing (CATDrawing) of the active document; progress arrives via onEvent. */
    createDrawing(request: CatiaDrawingRequest): Promise<CatiaJobResult>
    /** Creates the 3D annotations (FTA) on the active part; progress arrives via onEvent. */
    createAnnotations(request: CatiaAnnotationRequest): Promise<CatiaJobResult>
    /** Reads the title block (texts, table cells, ditto texts) of a .CATDrawing start model (opened and closed unsaved). */
    readDrawingTemplate(template: string): Promise<TemplateReadResult>
    cancel(jobId: string): Promise<void>
    onEvent(listener: (event: CatiaJobEvent) => void): () => void
    /** Saves the macro (.catvbs or .vbs according to request.options.flavor). */
    exportMacro(request: CatiaScriptRequest, suggestedName: string): Promise<SaveResult>
    /** Reads name, type and parameters of the active CATIA document. */
    inspect(): Promise<CatiaInspection>
    /** Imports the active CATIA document into CIMA (full model when the document was made by CIMA). */
    importModel(): Promise<CatiaImportResult>
    /** Exports the active CATIA document (V5) to STEP and returns it, to show it as reference geometry. */
    exportReference(): Promise<ReferenceFile>
    /** Sets parameters of the active CATIA document by name and updates it. */
    setParameters(request: CatiaSetParametersRequest): Promise<CatiaJobResult>
    /** Start models (Documents.NewFrom) discovered from the program's MODLOCAL DLNames (MMaterial). No fallback. */
    listStartModels(program?: string | null, release?: string | number | null): Promise<StartModelCatalogView>
    /** Aerospace Sheet Metal tables (AEROSPACE-SHEETMETAL-TABLE*) of the program's settings folder. */
    listSheetMetalTables(program?: string | null): Promise<SheetMetalTableCatalog>
  }
  files: {
    openProject(): Promise<{ path: string; project: CimaProject } | null>
    saveProject(project: CimaProject, options?: { path?: string; saveAs?: boolean }): Promise<SaveResult>
    /** Extracts the text of a requirement document (txt / docx / pdf) locally. */
    extractDocument(name: string, data: Uint8Array): Promise<ExtractDocumentResult>
    /** Saves a drawing sheet (SVG, paper size in mm) as a PDF. */
    exportDrawingPdf(request: { svg: string; width: number; height: number; defaultName: string }): Promise<SaveResult>
    /** Opens a STEP file chosen by the user as reference geometry (null when cancelled). */
    openReferenceStep(): Promise<ReferenceFile | null>
    /** Generic "save as" for exports. `data` is text or binary. */
    saveFile(request: {
      title?: string
      defaultName: string
      filters: FileFilter[]
      data: string | Uint8Array
    }): Promise<SaveResult>
  }
}

export type ExtractDocumentResult = { ok: true; document: DocumentPart } | { ok: false; error: string }

export const IPC_CHANNELS = {
  appInfo: 'cima:app:info',
  appOpenExternal: 'cima:app:openExternal',
  appShowItemInFolder: 'cima:app:showItemInFolder',
  appOpenLogsFolder: 'cima:app:openLogsFolder',
  appClientLog: 'cima:app:clientLog',
  settingsGet: 'cima:settings:get',
  settingsUpdate: 'cima:settings:update',
  settingsSetApiKey: 'cima:settings:setApiKey',
  settingsChooseDirectory: 'cima:settings:chooseDirectory',
  settingsChooseFile: 'cima:settings:chooseFile',
  aiChat: 'cima:ai:chat',
  aiCancel: 'cima:ai:cancel',
  aiEvent: 'cima:ai:event',
  aiTestProvider: 'cima:ai:testProvider',
  aiTestModel: 'cima:ai:testModel',
  aiListModels: 'cima:ai:listModels',
  catiaStatus: 'cima:catia:status',
  catiaGenerateScript: 'cima:catia:generateScript',
  catiaPush: 'cima:catia:push',
  catiaCreateDrawing: 'cima:catia:createDrawing',
  catiaCreateAnnotations: 'cima:catia:createAnnotations',
  catiaReadDrawingTemplate: 'cima:catia:readDrawingTemplate',
  catiaCancel: 'cima:catia:cancel',
  catiaEvent: 'cima:catia:event',
  catiaExportMacro: 'cima:catia:exportMacro',
  catiaInspect: 'cima:catia:inspect',
  catiaImportModel: 'cima:catia:importModel',
  catiaExportReference: 'cima:catia:exportReference',
  catiaSetParameters: 'cima:catia:setParameters',
  catiaListStartModels: 'cima:catia:listStartModels',
  catiaListSheetMetalTables: 'cima:catia:listSheetMetalTables',
  filesOpenProject: 'cima:files:openProject',
  filesSaveProject: 'cima:files:saveProject',
  filesSaveFile: 'cima:files:saveFile',
  filesExtractDocument: 'cima:files:extractDocument',
  filesOpenReferenceStep: 'cima:files:openReferenceStep',
  filesExportDrawingPdf: 'cima:files:exportDrawingPdf',
} as const

declare global {
  interface Window {
    cima: CimaApi
  }
}
