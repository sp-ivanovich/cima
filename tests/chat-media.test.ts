/**
 * Renderer agent loop: attached images / video never reach a model that does not accept them. Runs against the
 * browser-mode bridge (no Electron), whose simulated provider has demo-vision (images), demo-text (text only) and
 * demo-video (images and video).
 */
import { describe, expect, it } from 'vitest'
import { cima } from '../src/renderer/src/lib/bridge'
import { useChat, type PendingMedia } from '../src/renderer/src/store/chat'
import { useSettings } from '../src/renderer/src/store/settings'
import type { ChatRequest } from '../src/shared/ai/types'

const image: PendingMedia = { id: 'i1', kind: 'image', mediaType: 'image/png', data: 'SU1H', name: 'croquis.png', size: 3 }
const video: PendingMedia = { id: 'v1', kind: 'video', mediaType: 'video/mp4', data: 'VklE', name: 'pieza.mp4', size: 3 }

describe('composer media vs model capabilities', () => {
  it('refuses to send media the chosen model does not accept, sends them to a capable one', async () => {
    const requests: ChatRequest[] = []
    // Capture the requests; the turn then ends on its own ("terminó sin completarse").
    cima.ai.chat = async (req) => void requests.push(structuredClone(req))
    await useSettings.getState().load()

    await useSettings.getState().selectModel('custom-demo', 'demo-text')
    expect(await useChat.getState().send('mira', [image])).toBe(false)
    expect(useChat.getState().messages).toHaveLength(0)
    expect(useChat.getState().notices.at(-1)!.text).toMatch(/no admite imágenes: no se ha enviado/)

    await useSettings.getState().selectModel('custom-demo', 'demo-vision')
    expect(await useChat.getState().send('mira', [image, video])).toBe(false)
    expect(useChat.getState().notices.at(-1)!.text).toMatch(/no admite vídeo/)
    expect(requests).toHaveLength(0)

    expect(await useChat.getState().send('mira', [image])).toBe(true)
    expect(requests).toHaveLength(1)
    expect(requests[0]!.model).toBe('demo-vision')
    expect(requests[0]!.messages[0]!.role === 'user' && requests[0]!.messages[0]!.content[0]).toMatchObject({ type: 'image', data: 'SU1H' })

    // Reintentar after switching to a text-only model: the last message carries an image -> blocked, not sent.
    await useSettings.getState().selectModel('custom-demo', 'demo-text')
    await useChat.getState().retry()
    expect(requests).toHaveLength(1)
    expect(useChat.getState().notices.at(-1)!.text).toMatch(/no admite imágenes y el último mensaje/)

    await useSettings.getState().selectModel('custom-demo', 'demo-video')
    useChat.getState().reset()
    expect(await useChat.getState().send('', [video])).toBe(true)
    expect(requests[1]!.messages[0]!.role === 'user' && requests[1]!.messages[0]!.content.map((p) => p.type)).toEqual(['video', 'text'])
  })
})
