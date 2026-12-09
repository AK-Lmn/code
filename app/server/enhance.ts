// Prettify prompt (like Augment's prompt enhancer): one plain model call that rewrites what the person typed into a
// clearer, more specific request. No tools, no files. The person sees the result in the composer and can undo it.
import type { ChatFn } from '../../packages/core/src/loop'

export const ENHANCER_SYSTEM = [
  'You improve prompts that a person types to a coding agent.',
  'Rewrite the prompt so it is clear, specific and complete: state the goal, the files or areas involved when the person named them, the constraints, and what done looks like.',
  'Keep the person\'s intent, language and any file paths, names or code exactly as written. Do not invent facts, files or requirements that are not in the prompt.',
  'Keep it short: use a few plain sentences or a short list. Do not answer the prompt and do not add greetings.',
  'Reply with the improved prompt only, with no preamble, no quotes and no code fence around it.',
].join('\n')

export const MAX_ENHANCE_CHARS = 8000

// A model sometimes wraps the answer in a fence or quotes despite the instruction.
export function cleanEnhanced(text: string): string {
  let t = text.trim()
  const fence = /^```[a-z]*\n([\s\S]*?)\n```$/i.exec(t)
  if (fence) t = fence[1]!.trim()
  if (t.length > 1 && t.startsWith('"') && t.endsWith('"') && !t.slice(1, -1).includes('"')) t = t.slice(1, -1).trim()
  return t
}

export async function enhancePrompt(chat: ChatFn, text: string): Promise<string> {
  const prompt = text.trim()
  if (prompt === '') throw new Error('nothing to improve')
  const reply = await chat({ messages: [{ role: 'system', content: ENHANCER_SYSTEM }, { role: 'user', content: prompt }], tools: [] })
  const out = cleanEnhanced(reply.text)
  return out === '' ? prompt : out
}
