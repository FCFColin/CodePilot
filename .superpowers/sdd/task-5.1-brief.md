### Task 5.1: Wire PluginLive into production Layer

**Files:**
- Modify: `packages/core/src/runtime.ts` (add PluginLive to createAppBase)
- Modify: `packages/core/src/index.ts` (export full plugin API)

**Context:** `PluginLive` (defined in `plugin/registry.ts:423`) provides all 3 services but is NOT in any production Layer. `core/src/index.ts` only exports `PluginRegistryService`.

- [ ] **Step 1: Add PluginLive to createAppBase in runtime.ts**

In `packages/core/src/runtime.ts`, add PluginLive to the servicesLayer merge (~line 228-240):

```typescript
import { PluginLive } from "./plugin"

// In servicesLayer merge list:
const servicesLayer = Layer.mergeAll(
  // ... existing services ...
  PluginLive,
) as AnyLayer
```

- [ ] **Step 2: Export full plugin API from core/index.ts**

In `packages/core/src/index.ts`, expand the plugin export (currently only PluginRegistryService):

```typescript
export {
  PluginLive,
  PluginService,
  PluginRegistryService,
  PluginHostService,
} from "./plugin"
```

- [ ] **Step 3: Run lint**

Run: `bun run lint` — zero errors.

- [ ] **Step 4: Run plugin tests**

Run: `cd packages/core && bun test src/plugin/` — all tests pass.

- [ ] **Step 5: Run full test suite**

Run: `bun run test` — no regressions.

- [ ] **Step 6: Commit**
