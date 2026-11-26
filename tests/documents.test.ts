import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { decodeText, extractDocument } from '../src/main/documents'
import { DOC_MAX_CHARS, documentPrompt, normalizeText, truncateText } from '../src/shared/ai/documents'
import { toOpenAIMessages } from '../src/main/ai/openai'

const fixture = (name: string) => new Uint8Array(fs.readFileSync(path.resolve('tests/fixtures/docs', name)))

describe('requirement documents: text extraction', () => {
  it('decodes UTF-8, UTF-16 with BOM and Windows-1252 text', () => {
    expect(decodeText(new TextEncoder().encode('Radio mínimo'))).toBe('Radio mínimo')
    const utf16 = new Uint8Array([0xff, 0xfe, ...Array.from('Año').flatMap((c) => [c.charCodeAt(0), 0])])
    expect(decodeText(utf16)).toBe('Año')
    expect(decodeText(new Uint8Array([0x41, 0xf1, 0x6f]))).toBe('Año') // "Año" in Windows-1252
  })

  it('reads a .txt file', async () => {
    const r = await extractDocument('req.txt', new TextEncoder().encode('REQ-1: espesor 2 mm\r\n\r\n\r\n\r\nREQ-2: radio 3 mm  \r\n'))
    expect(r).toMatchObject({ ok: true, document: { type: 'document', format: 'txt', text: 'REQ-1: espesor 2 mm\n\nREQ-2: radio 3 mm' } })
  })

  it('reads a Word .docx file', async () => {
    const r = await extractDocument('requisitos.docx', fixture('requisitos.docx'))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.document.format).toBe('docx')
    expect(r.document.text).toContain('REQ-01: Radio mínimo de plegado 3 mm.')
    expect(r.document.text).toContain('REQ-02')
  })

  it('reads a PDF file page by page', async () => {
    const r = await extractDocument('requisitos.pdf', fixture('requisitos.pdf'))
    expect(r.ok, JSON.stringify(r)).toBe(true)
    if (!r.ok) return
    expect(r.document.format).toBe('pdf')
    expect(r.document.pages).toBe(2)
    expect(r.document.text).toContain('[Página 1]')
    expect(r.document.text).toContain('REQ-10: Espesor minimo de pared 2 mm.')
    expect(r.document.text).toContain('REQ-11')
  })

  it('rejects old .doc, unknown types and empty files with a clear message', async () => {
    expect(await extractDocument('viejo.doc', new Uint8Array([1, 2]))).toMatchObject({ ok: false, error: expect.stringMatching(/\.docx/) })
    expect(await extractDocument('plano.dwg', new Uint8Array([1]))).toMatchObject({ ok: false })
    expect(await extractDocument('vacio.txt', new Uint8Array([]))).toMatchObject({ ok: false, error: expect.stringMatching(/vacío/) })
  })

  it('truncates very long documents at a line boundary', () => {
    const long = Array.from({ length: 5000 }, (_, i) => `Línea ${i} con requisito de diseño`).join('\n')
    const t = truncateText(normalizeText(long))
    expect(t.truncated).toBe(true)
    expect(t.text.length).toBeLessThanOrEqual(DOC_MAX_CHARS)
    expect(t.text.endsWith('diseño')).toBe(true)
  })
})

describe('requirement documents reach the AI as text', () => {
  it('documents are sent before the user text, in a <documento_requisitos> block', () => {
    const doc = { type: 'document' as const, name: 'req.pdf', format: 'pdf' as const, text: 'REQ-10: espesor 2 mm', chars: 20, pages: 1 }
    const out = toOpenAIMessages([{ role: 'user', content: [doc, { type: 'text', text: 'Hazme una escuadra' }] }], {
      kind: 'gemini',
      model: 'gemini-flash-latest',
      tools: true,
    })
    const user = out[1] as { role: string; content: string }
    expect(user.role).toBe('user')
    expect(user.content).toBe(`${documentPrompt(doc)}\n\nHazme una escuadra`)
    expect(user.content).toContain('<documento_requisitos nombre="req.pdf">')
  })
})
