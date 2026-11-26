/** Local text extraction of requirement documents attached in the assistant (nothing leaves the machine here). */
import type { DocumentPart } from '@shared/ai/documents'
import { DOC_MAX_BYTES, TEXT_EXTENSIONS, extensionOf, normalizeText, truncateText } from '@shared/ai/documents'

export type ExtractResult = { ok: true; document: DocumentPart } | { ok: false; error: string }

/** Decodes a plain text file: UTF-8 (with or without BOM), UTF-16 with BOM, else Windows-1252. */
export function decodeText(data: Uint8Array): string {
  if (data[0] === 0xff && data[1] === 0xfe) return new TextDecoder('utf-16le').decode(data.subarray(2))
  if (data[0] === 0xfe && data[1] === 0xff) return new TextDecoder('utf-16be').decode(data.subarray(2))
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data)
  } catch {
    return new TextDecoder('windows-1252').decode(data)
  }
}

async function docxText(data: Uint8Array): Promise<string> {
  const mammoth = await import('mammoth')
  const r = await (mammoth.default ?? mammoth).extractRawText({ buffer: Buffer.from(data) })
  return r.value
}

async function pdfText(data: Uint8Array): Promise<{ text: string; pages: number }> {
  const { extractText, getDocumentProxy } = await import('unpdf')
  const pdf = await getDocumentProxy(new Uint8Array(data))
  const r = await extractText(pdf, { mergePages: false })
  const pages = Array.isArray(r.text) ? r.text : [r.text]
  return { text: pages.map((t, i) => `[Página ${i + 1}]\n${t}`).join('\n\n'), pages: r.totalPages }
}

export async function extractDocument(name: string, data: Uint8Array): Promise<ExtractResult> {
  const ext = extensionOf(name)
  if (data.byteLength > DOC_MAX_BYTES) return { ok: false, error: `${name}: el archivo supera ${DOC_MAX_BYTES / 1024 / 1024} MB.` }
  try {
    let raw: string
    let format: DocumentPart['format']
    let pages: number | undefined
    if (TEXT_EXTENSIONS.includes(ext)) {
      raw = decodeText(data)
      format = 'txt'
    } else if (ext === 'docx') {
      raw = await docxText(data)
      format = 'docx'
    } else if (ext === 'pdf') {
      const r = await pdfText(data)
      raw = r.text
      pages = r.pages
      format = 'pdf'
    } else if (ext === 'doc') {
      return { ok: false, error: `${name}: formato Word antiguo (.doc). Guárdalo como .docx o PDF y adjúntalo de nuevo.` }
    } else {
      return { ok: false, error: `${name}: tipo de archivo no admitido (usa txt, md, csv, docx o pdf).` }
    }
    const text = normalizeText(raw)
    const meaningful = text.replace(/\[Página \d+\]/g, '').trim()
    if (!meaningful) {
      return {
        ok: false,
        error:
          format === 'pdf'
            ? `${name}: el PDF no contiene texto (¿es un escaneo?). Usa un PDF con texto o copia los requisitos en el chat.`
            : `${name}: el documento está vacío.`,
      }
    }
    const t = truncateText(text)
    return {
      ok: true,
      document: { type: 'document', name, format, text: t.text, chars: text.length, truncated: t.truncated || undefined, pages },
    }
  } catch (e) {
    return { ok: false, error: `${name}: no se pudo leer el documento (${(e as Error).message}).` }
  }
}
