/**
 * Protocol Middleware — API 请求中间件（对标 opencode protocol/middleware/）。
 *
 * 1. Authorization Middleware：基于 token / API key 的认证
 * 2. Schema-Error Middleware：统一 Schema 校验错误处理
 * 3. Session-Location Middleware：将请求路由到正确的 Location（对标 opencode session-location.ts）
 *
 * 中间件链：Authorization → SessionLocation → Handler → SchemaError
 *
 * 全盘 Effect-TS。
 */
import { Effect, Context, Layer, Ref } from "effect"
import { Schema } from "effect"
import type { ApiRequest, ApiResponse } from "./api-groups"

// LocationId 和 LocationRef 原定义在已删除的 location/ 模块中
// 此处内联最小化类型定义，仅 middleware 内部使用
type LocationId = string
interface LocationRef {
  readonly id: LocationId
  readonly directory: string
  readonly workspaceID: string
}

// ============================================================================
// Authorization Middleware
// ============================================================================

export class AuthorizationError extends Schema.TaggedError<AuthorizationError>()("AuthorizationError", {
  message: Schema.String,
}) {}

/** 授权配置。 */
export interface AuthorizationConfig {
  /** 允许的 API keys（如果为空则不校验）。 */
  readonly apiKeys?: ReadonlySet<string>
  /** 允许的 tokens。 */
  readonly tokens?: ReadonlySet<string>
  /** 是否禁用授权（开发模式）。 */
  readonly disabled?: boolean
}

/** 授权中间件：校验请求的 Authorization header。 */
export function authorize(
  config: AuthorizationConfig,
): <R, A>(
  effect: Effect.Effect<A, R, never>,
  request: ApiRequest,
) => Effect.Effect<A, R | AuthorizationError> {
  return (effect, request) =>
    Effect.gen(function* () {
      if (config.disabled) return yield* effect

      // 从 params 中提取 auth token
      const params = (request.params ?? {}) as Record<string, unknown>
      const token = params.__auth as string | undefined
      const apiKey = params.__apiKey as string | undefined

      // 如果配置了 API keys，校验
      if (config.apiKeys && config.apiKeys.size > 0) {
        if (!apiKey || !config.apiKeys.has(apiKey)) {
          return yield* Effect.fail(new AuthorizationError({ message: "Invalid or missing API key" }))
        }
      }

      // 如果配置了 tokens，校验
      if (config.tokens && config.tokens.size > 0) {
        if (!token || !config.tokens.has(token)) {
          return yield* Effect.fail(new AuthorizationError({ message: "Invalid or missing token" }))
        }
      }

      return yield* effect
    })
}

// ============================================================================
// Schema-Error Middleware
// ============================================================================

export class SchemaValidationError extends Schema.TaggedError<SchemaValidationError>()("SchemaValidationError", {
  message: Schema.String,
  field: Schema.optional(Schema.String),
}) {}

/** Schema 校验中间件：校验请求参数是否符合 Schema。 */
export function validateSchema<T>(
  schema: Schema.Schema<T>,
  params: unknown,
): Effect.Effect<T, SchemaValidationError> {
  return Effect.gen(function* () {
    const result = Schema.decodeUnknownEither(schema)(params)
    if (result._tag === "Left") {
      return yield* Effect.fail(new SchemaValidationError({
        message: `Schema validation failed: ${result.left.message}`,
      }))
    }
    return result.right
  })
}

/** 统一错误响应构造器：将各种错误类型转为 API 错误响应。 */
export function toErrorResponse(
  error: unknown,
  requestId: string,
): ApiResponse {
  if (error instanceof AuthorizationError) {
    return {
      type: "error" as const,
      id: requestId,
      error: { message: error.message, code: "UNAUTHORIZED" },
    }
  }
  if (error instanceof SchemaValidationError) {
    return {
      type: "error" as const,
      id: requestId,
      error: { message: error.message, code: "VALIDATION_ERROR" },
    }
  }
  return {
    type: "error" as const,
    id: requestId,
    error: {
      message: error instanceof Error ? error.message : String(error),
      code: "INTERNAL_ERROR",
    },
  }
}

// ============================================================================
// Session-Location Middleware
// ============================================================================

/**
 * Session-Location 中间件：将请求路由到正确的 Location。
 *
 * 每个请求可能携带 sessionId，通过 sessionId 查找其所属的 Location，
 * 然后将请求转发到该 Location 的 handler。
 *
 * 如果请求没有 sessionId，使用默认（当前）Location。
 */

/** Session → Location 映射表。 */
export class SessionLocationMap extends Context.Tag("SessionLocationMap")<
  SessionLocationMap,
  {
    /** 获取 session 的 Location。 */
    readonly getLocation: (sessionId: string) => Effect.Effect<LocationRef | undefined>
    /** 设置 session 的 Location。 */
    readonly setLocation: (sessionId: string, location: LocationRef) => Effect.Effect<void>
    /** 获取默认 Location。 */
    readonly getDefaultLocation: () => Effect.Effect<LocationRef>
    /** 设置默认 Location。 */
    readonly setDefaultLocation: (location: LocationRef) => Effect.Effect<void>
  }
>() {}

export const SessionLocationMapLive = Layer.effect(
  SessionLocationMap,
  Effect.gen(function* () {
    const map = yield* Ref.make<Map<string, LocationRef>>(new Map())
    let defaultLocation: LocationRef = {
      id: "" as LocationId,
      directory: process.cwd(),
      workspaceID: "home",
    }

    const getLocation = Effect.fn("SessionLocationMap.getLocation")(function* (sessionId: string) {
      const current = yield* Ref.get(map)
      return current.get(sessionId)
    })

    const setLocation = Effect.fn("SessionLocationMap.setLocation")(function* (sessionId: string, location: LocationRef) {
      yield* Ref.update(map, (m) => {
        const next = new Map(m)
        next.set(sessionId, location)
        return next
      })
    })

    const getDefaultLocation = Effect.fn("SessionLocationMap.getDefaultLocation")(function* () {
      return defaultLocation
    })

    const setDefaultLocation = Effect.fn("SessionLocationMap.setDefaultLocation")(function* (location: LocationRef) {
      defaultLocation = location
    })

    return SessionLocationMap.of({ getLocation, setLocation, getDefaultLocation, setDefaultLocation })
  }),
)

/**
 * Session-Location 中间件：为请求解析 Location。
 * 如果请求有 sessionId，查找其 Location；否则使用默认 Location。
 */
export function resolveLocation<R, A>(
  effect: Effect.Effect<A, R, SessionLocationMap>,
  request: ApiRequest,
): Effect.Effect<A, R, SessionLocationMap> {
  return Effect.gen(function* () {
    const locationMap = yield* SessionLocationMap

    if (request.sessionId) {
      const location = yield* locationMap.getLocation(request.sessionId)
      if (location) {
        // 在此 Location 上下文中执行 effect
        // 实际实现会将 Location 绑定到 Effect context
        return yield* effect
      }
    }

    // 使用默认 Location
    return yield* effect
  })
}

// ============================================================================
// 中间件链构造器
// ============================================================================

/**
 * 构造完整的中间件链。
 *
 * 执行顺序：Authorization → SessionLocation → Handler → SchemaError
 *
 * @param authConfig 授权配置
 * @param handler 实际的请求 handler
 */
export function withMiddleware<Req, Res>(
  authConfig: AuthorizationConfig,
  handler: (
    request: ApiRequest,
  ) => Effect.Effect<Res, unknown, SessionLocationMap>,
): (
  request: ApiRequest,
) => Effect.Effect<ApiResponse, never, SessionLocationMap> {
  return (request: ApiRequest) =>
    Effect.gen(function* () {
      // 1. Authorization
      const authResult = yield* authorize(authConfig)(Effect.succeed(request), request).pipe(
        Effect.mapError((e) => e),
      )

      // 2. SessionLocation
      const result = yield* resolveLocation(handler(request), request).pipe(
        Effect.catchAll((e) => Effect.succeed(toErrorResponse(e, request.id))),
      )

      // 3. Success
      if (result && typeof result === "object" && "type" in result) {
        return result as ApiResponse
      }

      return {
        type: "success" as const,
        id: request.id,
        data: result,
      } as ApiResponse
    }).pipe(
      Effect.catchAll((e) =>
        Effect.succeed(toErrorResponse(e, request.id)),
      ),
    )
}
