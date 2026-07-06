import { describe, it, expect } from "bun:test"
import { detectRenderer } from "../renderer-detector"

describe("RendererDetector", () => {
  it("should detect renderer mode (ffi or unsupported, no fallback)", async () => {
    const info = await detectRenderer()
    expect(info.mode).toMatch(/^(ffi|unsupported)$/)
    expect(typeof info.available).toBe("boolean")
  })

  it("should return reason when unavailable", async () => {
    const info = await detectRenderer()
    if (!info.available) {
      expect(info.reason).toBeDefined()
    }
  })
})