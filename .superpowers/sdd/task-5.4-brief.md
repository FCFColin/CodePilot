### Task 5.4: Complete /plugin install CLI command

**Files:**
- Modify: `packages/cli/src/commands/mcp.ts` (implement the install subcommand)

**Context:** The `/plugin install` subcommand (line 376-388) currently just prints "插件安装功能待实现". It needs to:
1. Accept a path argument pointing to a plugin directory
2. Read `plugin.json` or `manifest.json` from that path
3. Parse it into a PluginManifest (using the existing validation from `@codepilot/core`)
4. Call `PluginService.load(manifest)` or `PluginRegistryService.register(manifest)`

**Steps:**

- [ ] **Step 1: Read the install stub**

Read `packages/cli/src/commands/mcp.ts` lines 376-388. Note the current stub.

- [ ] **Step 2: Implement the install handler**

Replace the handler with a proper implementation:

```typescript
handler: async (args, ctx) => {
  const name = args.trim()
  if (!name) {
    ctx.write("用法: /plugin install <path>\n")
    return
  }

  const result = await runInLayer(
    ctx.app,
    Effect.gen(function* () {
      // 1. Locate plugin manifest
      const manifestPath = join(name, "plugin.json")
      let content: string
      try {
        content = yield* Effect.promise(() => readFile(manifestPath, "utf-8"))
      } catch {
        try {
          content = yield* Effect.promise(() => readFile(join(name, "manifest.json"), "utf-8"))
        } catch {
          return { ok: false as const, error: `未找到 plugin.json 或 manifest.json: ${name}` }
        }
      }

      // 2. Parse JSON
      let manifest: Record<string, unknown>
      try {
        manifest = JSON.parse(content)
      } catch (e) {
        return { ok: false as const, error: `JSON 解析失败: ${e instanceof Error ? e.message : String(e)}` }
      }

      // 3. Try PluginService first, fallback to PluginRegistryService
      const pluginOpt = yield* Effect.serviceOption(PluginService)
      if (pluginOpt._tag === "Some") {
        // Validate and load via PluginService
        const parsed = yield* Effect.catchAll(
          PluginManifestSchema.decode(manifest).pipe(
            Effect.andThen((m) => pluginOpt.value.load(m)),
          ),
          (e) => Effect.succeed(void 0),
        )
        return { ok: true as const, name: (manifest as any).name ?? "unknown" }
      }

      // 4. Fallback: direct registry registration
      const regOpt = yield* Effect.serviceOption(PluginRegistryService)
      if (regOpt._tag === "None") {
        return { ok: false as const, error: "插件服务未装配" }
      }
      try {
        const parsed = yield* PluginManifestSchema.decode(manifest)
        yield* regOpt.value.register(parsed)
        return { ok: true as const, name: parsed.name }
      } catch (e) {
        return { ok: false as const, error: `注册失败: ${e instanceof Error ? e.message : String(e)}` }
      }
    }),
    ctx.write,
    "安装插件失败",
  )

  if (!result) return

  if (result.ok) {
    ctx.write(`✓ 插件 ${result.name} 安装成功\n`)
  } else {
    ctx.write(`✗ ${result.error}\n`)
  }
}
```

- [ ] **Step 3: Add imports**

Add to the imports at the top of mcp.ts:
```typescript
import { PluginService, PluginManifestSchema } from "@codepilot/core"
import { join } from "node:path"
import { readFile } from "node:fs/promises"
```

- [ ] **Step 4: Export PluginManifestSchema from core/index.ts if not already exported**

Check if `PluginManifestSchema` is exported from `@codepilot/core`. If not, add it:
```typescript
export { PluginManifestSchema } from "./plugin"
```

- [ ] **Step 5: Run lint**

Run: `bun run lint` — zero errors.

- [ ] **Step 6: Run CLI tests**

Run: `cd packages/cli && bun test` — all pass.

- [ ] **Step 7: Commit**
