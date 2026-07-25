// sidecar-entry-utils.ts — parentPort 抽象 (供 sidecar-entry.ts + sidecar-handlers.ts 共享)

export interface ParentPort {
  on(event: "message", listener: (event: { data: unknown }) => void): void
  postMessage(message: unknown): void
}

export function getParentPort(): ParentPort | null {
  const p = process as unknown as { parentPort?: ParentPort }
  return p.parentPort ?? null
}
