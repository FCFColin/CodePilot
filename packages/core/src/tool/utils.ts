import path from "node:path"

export function isPathTraversal(inputPath: string, workdir?: string): boolean {
  const base = workdir ?? process.cwd()
  const resolved = path.isAbsolute(inputPath)
    ? path.resolve(inputPath)
    : path.resolve(base, inputPath)
  const normalized = path.normalize(resolved)
  const baseNormalized = path.normalize(base)
  if (normalized === baseNormalized) return false
  const relative = path.relative(baseNormalized, normalized)
  return relative.startsWith("..") || path.isAbsolute(relative)
}
