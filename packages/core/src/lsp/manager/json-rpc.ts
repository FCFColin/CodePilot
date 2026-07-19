/**
 * JSON-RPC 2.0 编解码 + 消息派发（从 manager.ts 拆分）。
 *
 * LSP over stdio 协议规定：每条消息由 `Content-Length: N\r\n\r\n` 头 +
 * N 字节 JSON 体组成。本模块负责帧解析与响应路由。
 */
import type { ServerHandle } from "./types"

// ============================================================================
// JSON-RPC 编解码（Content-Length 头分帧）
// ============================================================================

/** 编码 JSON-RPC 消息为 LSP stdio 帧（Content-Length 头 + JSON 体）。 */
export function encodeMessage(msg: unknown): string {
  const body = JSON.stringify(msg)
  return `Content-Length: ${Buffer.byteLength(body, "utf8")}\r\n\r\n${body}`
}

/**
 * 从接收缓冲区解析完整消息。
 *
 * @returns [解析出的消息数组, 剩余缓冲区]
 */
export function parseMessages(buffer: string): { messages: unknown[]; remaining: string } {
  const messages: unknown[] = []
  let remaining = buffer

  while (true) {
    const headerEnd = remaining.indexOf("\r\n\r\n")
    if (headerEnd === -1) break

    const header = remaining.slice(0, headerEnd)
    const lengthMatch = header.match(/Content-Length:\s*(\d+)/i)
    if (!lengthMatch) {
      // 无效头部，跳过到下一个分隔符
      remaining = remaining.slice(headerEnd + 4)
      continue
    }
    const contentLength = parseInt(lengthMatch[1]!, 10)
    const bodyStart = headerEnd + 4
    const bodyEnd = bodyStart + contentLength

    if (Buffer.byteLength(remaining, "utf8") < bodyEnd) {
      // 体尚未完整接收，等待更多数据
      break
    }

    const body = remaining.slice(bodyStart, bodyEnd)
    try {
      messages.push(JSON.parse(body))
    } catch {
      // JSON 解析失败：跳过该消息
    }
    remaining = remaining.slice(bodyEnd)
  }

  return { messages, remaining }
}

// ============================================================================
// 消息派发
// ============================================================================

/** 派发收到的 JSON-RPC 消息到 pending 请求或丢弃通知。 */
export function dispatchMessage(handle: ServerHandle, msg: unknown): void {
  if (typeof msg !== "object" || msg === null) return
  const m = msg as { id?: number | string; result?: unknown; error?: unknown; method?: string }
  // 响应（有 id）
  if (m.id !== undefined) {
    const id = typeof m.id === "number" ? m.id : parseInt(String(m.id), 10)
    const entry = handle.pending.get(id)
    if (!entry) return
    clearTimeout(entry.timeoutId)
    handle.pending.delete(id)
    if (m.error) {
      entry.reject(m.error)
    } else {
      entry.resolve(m.result)
    }
  }
  // 通知（无 id）+ 服务器端请求：当前实现不处理，仅静默消费
}
