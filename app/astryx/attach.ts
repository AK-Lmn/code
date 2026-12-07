// Attached files go to the model as text inside the message, so every provider gets them the same way.
import { redact } from '../../packages/core/src/redact'

// The server's limit for one message (MAX_MESSAGE_CHARS in routes-agent.ts).
export const MESSAGE_LIMIT = 20_000

export type Attached = { name: string; text: string }

// A fence longer than any run of backticks in the file, so the file cannot close its own block.
function block({ name, text }: Attached): string {
  const fence = '`'.repeat(Math.max(2, ...(text.match(/`+/g) ?? []).map((run) => run.length)) + 1)
  return `Attached file: ${name}\n${fence}\n${text}\n${fence}`
}

export const withFiles = (message: string, files: readonly Attached[]): string => [message.trim(), ...files.map(block)].join('\n\n')

// Adds what can be sent to what is already attached, and says why each other file was left out.
export async function addFiles(have: readonly Attached[], picked: readonly File[]): Promise<{ files: Attached[]; refused: string[] }> {
  let files = [...have]
  const refused: string[] = []
  for (const file of picked) {
    // A character is at most 4 bytes: a bigger file cannot fit, so it is not read.
    const raw = file.size > MESSAGE_LIMIT * 4 ? null : await file.text().catch(() => undefined)
    if (raw === undefined) refused.push(`${file.name} could not be read`)
    else if (raw !== null && /[\0�]/.test(raw)) refused.push(`${file.name} is not a text file`)
    else {
      // Known token shapes are masked, as in tool results (ADR-117). An env file also loses values with secret names.
      const next = raw === null ? null : [...files.filter((f) => f.name !== file.name), { name: file.name, text: redact(raw, [], { guess: /\.env\b/.test(file.name) }) }]
      if (!next || withFiles('', next).length > MESSAGE_LIMIT) refused.push(`${file.name} is too large (a message holds ${MESSAGE_LIMIT} characters)`)
      else files = next
    }
  }
  return { files, refused }
}
