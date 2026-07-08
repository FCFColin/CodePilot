import { Effect, Layer, Ref } from "effect"
import { ToolRegistryService } from "./service"
import { ToolContext, ToolDefinition, ToolError, validateToolName } from "./types"

/**
 * ToolRegistryService Live implementation.
 *
 * State is held in an Effect Ref<Map<string, ToolDefinition>>. The Layer is
 * built via Effect.gen + Ref.make so the map is shared across all callers
 * within the same runtime. Registration is idempotent: re-registering a
 * name replaces the prior tool.
 *
 * Note: we store `ToolDefinition` values (the interface) rather than
 * `ToolService` (the Tag) so `.name` / `.execute` are statically visible.
 * See service.ts for the rationale.
 */
export const ToolRegistryLive = Layer.effect(
  ToolRegistryService,
  Effect.gen(function* () {
    const toolsRef = yield* Ref.make<Map<string, ToolDefinition>>(new Map())

    return ToolRegistryService.of({
      register: (tool: ToolDefinition) =>
        Effect.gen(function* () {
          if (!validateToolName(tool.name)) {
            return yield* Effect.fail(
              ToolError.registration(tool.name, `Invalid tool name: ${tool.name}`),
            )
          }
          yield* Ref.update(toolsRef, (map) => {
            const next = new Map(map)
            next.set(tool.name, tool)
            return next
          })
        }),

      unregister: (name: string) =>
        Effect.gen(function* () {
          yield* Ref.update(toolsRef, (map) => {
            if (!map.has(name)) return map
            const next = new Map(map)
            next.delete(name)
            return next
          })
        }),

      get: (name: string) =>
        Effect.gen(function* () {
          const map = yield* Ref.get(toolsRef)
          const tool = map.get(name)
          if (!tool) {
            return yield* Effect.fail(ToolError.notFound(name))
          }
          return tool
        }),

      list: () =>
        Effect.gen(function* () {
          const map = yield* Ref.get(toolsRef)
          return Array.from(map.keys())
        }),

      /**
       * @deprecated Use ToolExecutorService instead. ToolRegistryService.execute
       * bypasses SecurityService — external consumers should always go through
       * ToolExecutorService which applies permission checks.
       */
      execute: (name: string, input: unknown, ctx: ToolContext) =>
        Effect.gen(function* () {
          const map = yield* Ref.get(toolsRef)
          const tool = map.get(name)
          if (!tool) {
            return yield* Effect.fail(ToolError.notFound(name))
          }
          return yield* tool.execute(input, ctx).pipe(
            Effect.catchAll((e: ToolError) => {
              if (
                e._tag === "ToolNotFoundError" ||
                e._tag === "ToolValidationError" ||
                e._tag === "ToolPermissionError"
              ) {
                return Effect.fail(e)
              }
              return Effect.fail(ToolError.execution(name, e.message, e.cause))
            }),
          )
        }),
    })
  }),
)