/**
 * Requirement documents attached in the assistant (txt / Word / PDF).
 *
 * The text is extracted locally (main process) and travels inside the user message as a
 * <documento_requisitos> block, so every provider (Gemini, Ollama, OpenAI-compatible) receives it as text.
 */
import type { ChatContentPart } from './types'

export type DocumentPart = Extract<ChatContentPart, { type: 'document' }>

/** Characters kept per document (about 15k tokens). */
export const DOC_MAX_CHARS = 60_000
/** Maximum file size accepted for extraction. */
export const DOC_MAX_BYTES = 25 * 1024 * 1024

export const TEXT_EXTENSIONS = ['txt', 'md', 'csv', 'json', 'xml', 'ini', 'log', 'tsv']
export const DOC_EXTENSIONS = [...TEXT_EXTENSIONS, 'docx', 'pdf']
export const DOC_ACCEPT = DOC_EXTENSIONS.map((e) => `.${e}`).join(',')

export function extensionOf(name: string): string {
  const m = /\.([^.\/]+)$/.exec(name)
  return m ? m[1]!.toLowerCase() : ''
}

export function isDocumentName(name: string): boolean {
  return DOC_EXTENSIONS.includes(extensionOf(name))
}

/** Normalizes extracted text: unified newlines, no trailing spaces, at most one blank line in a row. */
export function normalizeText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/\u0000/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** Cuts the text to DOC_MAX_CHARS at a line boundary when possible. */
export function truncateText(text: string, max = DOC_MAX_CHARS): { text: string; truncated: boolean } {
  if (text.length <= max) return { text, truncated: false }
  const cut = text.lastIndexOf('\n', max)
  return { text: text.slice(0, cut > max * 0.8 ? cut : max), truncated: true }
}

/** Text block sent to the model for one document. */
export function documentPrompt(d: DocumentPart): string {
  const name = d.name.replace(/"/g, "'")
  const note = d.truncated ? ` recortado="sí (solo se incluyen los primeros ${d.text.length} caracteres de ${d.chars})"` : ''
  return `<documento_requisitos nombre="${name}"${note}>\n${d.text}\n</documento_requisitos>`
}
