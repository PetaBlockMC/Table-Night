import { MAX_MESSAGE, type ChatMessage, type ToolCall } from '../../shared/assistant'

export interface Said {
  role: 'user' | 'assistant'
  text: string
  calls?: ToolCall[]
  outcome?: 'applied' | 'dismissed'
}

const forModel = (e: Said): ChatMessage => ({
  role: e.role,
  content: e.text.slice(0, MAX_MESSAGE),
  ...(e.calls?.length && { calls: e.calls, outcome: e.outcome ?? 'dismissed' }),
})

/** The latest messages that fit, so long drafts can't make the chat too big to send. */
export function recent(log: Said[]): ChatMessage[] {
  const out: ChatMessage[] = []
  let size = 0
  for (const e of log.slice(-11).reverse()) {
    const m = forModel(e)
    size += new TextEncoder().encode(JSON.stringify(m)).length
    if (out.length && size > 60_000) break
    out.unshift(m)
  }
  return out
}
