// Attached images in the UI (ADR-141): what the thread shows in place of "Attached image: x.png", the size of a
// thumbnail's file, and whether the active model can read pixels. No React here, so it is tested on its own.
import type { PastedImage } from './attach'

/** The person's words and the image names, from a message that carries "Attached image: name" lines. */
export function splitAttached(text: string): { words: string; names: string[] } {
  const names: string[] = []
  const words = text.replace(/^Attached image: (.+)$/gm, (_, name) => (names.push(name.trim()), '')).replace(/\n{3,}/g, '\n\n').trim()
  return { words, names }
}

// A preview of bytes the page holds, as a blob: URL (the page's CSP allows 'self' and blob:, never data:). One per image.
const previews = new WeakMap<PastedImage, string>()
export function previewUrl(i: PastedImage): string {
  let url = previews.get(i)
  if (!url) {
    const bin = atob(i.base64)
    url = URL.createObjectURL(new Blob([Uint8Array.from(bin, (c) => c.charCodeAt(0))], { type: i.mediaType }))
    previews.set(i, url)
  }
  return url
}

export type Pic = { id: string; name: string; mediaType?: string }
/** The images a sent message shows: the kept ones (served by the task's image route), then a gap for each name whose bytes were not kept. */
export function sentImages(text: string, pics: readonly Pic[] = []): { words: string; shown: { name: string; id?: string }[] } {
  const { words, names } = splitAttached(text)
  const shown: { name: string; id?: string }[] = pics.map((p) => ({ name: p.name, id: p.id }))
  for (const n of names.slice(pics.length)) shown.push({ name: n })
  return { words, shown }
}

/** Bytes of the file inside a base64 string. */
export const bytesOf = (base64: string) => Math.floor((base64.length * 3) / 4) - (base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0)
export const sizeLabel = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`)

// Models that take image parts. Claude Code reads pixels through its own stdin blocks (a program older than 2.1.332 gets
// the words only, which the server says in its own note).
const SEES = /claude|gpt-(4o|4\.1|5)|\bo\d|gemini|vision|[-_]vl\b|vl[-_]|llava|pixtral|llama-?4|kimi-k2\.?[5-9]|grok-?[2-9]|mistral-(medium|large)|glm-?\d(\.\d)?v/i

/** A sentence when the active model cannot take images, otherwise undefined. */
export function visionNote(provider: string, model: string): string | undefined {
  if (provider === 'claude-local') return undefined
  if (provider === 'flisk') return 'Free Flisk models cannot take images (the request is capped at 64 KB). Pick Claude (this computer), or a vision model such as Claude, GPT-4o or Gemini, then send again.'
  if (SEES.test(model)) return undefined
  return `${model || 'This model'} may not read images. Models that can: Claude (this computer), Claude, GPT-4o and GPT-5, Gemini, Qwen-VL, Llama 4, Kimi K2.5 and Pixtral.`
}
