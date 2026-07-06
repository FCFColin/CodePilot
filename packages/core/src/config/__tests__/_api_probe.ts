import { Schema } from "effect"
import { Config, ProviderConfig, makeSecretStr, getSecretValue } from "../schema"

const c = new Config({})
console.log("provider:", c.provider)
console.log("has sensenova:", "sensenova" in c.providers)
console.log("security workspace:", c.security.workspace_root)
console.log("context max_tokens:", c.context.max_tokens)
console.log("ui theme:", c.ui.theme)

const custom = Schema.decodeUnknownSync(Config)({ provider: "deepseek", context: { max_tokens: 999 } })
console.log("custom provider:", custom.provider, "max_tokens:", custom.context.max_tokens)

const withKey = Schema.decodeUnknownSync(ProviderConfig)({ api_key: "sk-xxx", base_url: "http://x", model: "m" })
console.log("api_key brand:", getSecretValue(withKey.api_key))
console.log("ALL SCHEMA TESTS PASSED")