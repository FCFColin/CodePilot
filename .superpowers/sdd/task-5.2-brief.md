### Task 5.2: Add plugins config to Config schema

**Files:**
- Modify: `packages/core/src/config/schema.ts` (add PluginConfigItem and PluginConfig to Config class)

**Context:** The Config schema needs a `plugins` section that allows users to declare plugins in their `.codepilot.yml` config file.

- [ ] **Step 1: Add PluginConfigItem and PluginConfig schemas**

In `packages/core/src/config/schema.ts`, add before the `Config` class:

```typescript
export class PluginConfigItem extends Schema.Class<PluginConfigItem>("PluginConfigItem")({
  /** Plugin path: local file path, npm package name, or URL */
  path: Schema.String,
  /** Whether this plugin is enabled (default: true) */
  enabled: req(Schema.Boolean, () => true),
  /** Plugin-specific configuration */
  config: req(Schema.Record({ key: Schema.String, value: Schema.Unknown }), () => ({})),
}) {}

export class PluginConfig extends Schema.Class<PluginConfig>("PluginConfig")({
  /** Master switch for plugin system */
  enabled: req(Schema.Boolean, () => true),
  /** Plugin definitions */
  plugins: req(Schema.Array(PluginConfigItem), () => []),
}) {}
```

Note: The `req()` helper is already defined in `schema.ts` as:
```typescript
const req = <A, I, R>(schema: Schema.Schema<A, I, R>, def: () => A) =>
  schema.pipe(
    Schema.optional,
    Schema.withDefaults({ constructor: def as any, decoding: def as any }),
  ) as unknown as Schema.Schema<A, I, R>
```

- [ ] **Step 2: Add plugins field to Config class**

In the `Config` class definition (around line 269), add after the `permissions` field:

```typescript
plugins: req(PluginConfig, () => new PluginConfig({ enabled: true, plugins: [] })),
```

- [ ] **Step 3: Run lint**

Run: `bun run lint` — zero errors.

- [ ] **Step 4: Run tests**

Run: `cd packages/core && bun test src/config/`
Expected: All tests pass.

- [ ] **Step 5: Commit**
