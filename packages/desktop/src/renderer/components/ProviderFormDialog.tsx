// components/ProviderFormDialog.tsx — Opencode 风格 Provider 配置表单对话框
//
// 职责:
//   - 新增 / 编辑 Provider 配置（写入 ~/.config/codepilot/config.json）
//   - 字段: providerID / name / type / base_url / api_key / model / max_tokens / temperature / top_p / stream
//   - 校验: providerID 非空且唯一（编辑模式除外）/ base_url 合法 URL（可选）
//   - api_key 显示/隐藏切换（password / text）
//   - 提交调用 platform.api.setProvider(id, config) IPC
//
// 设计:
//   - SolidJS 受控表单（createSignal + value + onInput）
//   - 编辑模式（props.initial 非空）预填充 + 禁用 providerID 输入
//   - 复用 usePlatform() 获取 platform.api.setProvider
//   - 字段名与 @codepilot/core config/schema.ts ProviderConfig 一致（snake_case）

import { Show, createSignal, type JSX } from 'solid-js';
import { usePlatform } from '../context';

/** ProviderConfig 字段子集（与 config/schema.ts ProviderConfig 对齐，snake_case）。 */
interface ProviderConfigForm {
  readonly type: 'openai' | 'anthropic' | 'openai-compat';
  readonly base_url: string;
  readonly api_key: string;
  readonly model: string;
  readonly max_tokens: number;
  readonly temperature: number;
  readonly top_p: number;
  readonly stream: boolean;
}

/** 编辑模式预填充的 initial 数据结构。 */
interface ProviderInitial {
  readonly id: string;
  readonly config: Record<string, unknown>;
}

interface ProviderFormDialogProps {
  /** 编辑模式预填充；为 undefined 表示新增模式。 */
  readonly initial?: ProviderInitial;
  /** 已存在的 provider ID 列表（用于唯一性校验，编辑模式自动排除自身）。 */
  readonly existingIds: readonly string[];
  /** 保存成功后回调（父组件刷新列表 + 关闭对话框）。 */
  readonly onSaved: () => void;
  /** 取消按钮回调。 */
  readonly onCancel: () => void;
}

/** 从 initial.config 提取字符串字段（缺失返回 fallback）。 */
function pickStr(config: Record<string, unknown>, key: string, fallback: string): string {
  const v = config[key];
  return typeof v === 'string' ? v : fallback;
}

/** 从 initial.config 提取数字字段（缺失返回 fallback）。 */
function pickNum(config: Record<string, unknown>, key: string, fallback: number): number {
  const v = config[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

/** 从 initial.config 提取布尔字段（缺失返回 fallback）。 */
function pickBool(config: Record<string, unknown>, key: string, fallback: boolean): boolean {
  const v = config[key];
  return typeof v === 'boolean' ? v : fallback;
}

export function ProviderFormDialog(props: ProviderFormDialogProps): JSX.Element {
  const platform = usePlatform();
  const isEdit = () => props.initial !== undefined;

  // 表单状态（新增模式用默认值，编辑模式从 initial 预填充）
  const initialConfig = (): Record<string, unknown> => props.initial?.config ?? {};
  const [providerId, setProviderId] = createSignal<string>(props.initial?.id ?? '');
  const [displayName, setDisplayName] = createSignal<string>(pickStr(initialConfig(), 'name', ''));
  const [type, setType] = createSignal<ProviderConfigForm['type']>(
    (pickStr(initialConfig(), 'type', 'openai-compat') as ProviderConfigForm['type']) ??
      'openai-compat',
  );
  const [baseUrl, setBaseUrl] = createSignal<string>(pickStr(initialConfig(), 'base_url', ''));
  const [apiKey, setApiKey] = createSignal<string>(pickStr(initialConfig(), 'api_key', ''));
  const [model, setModel] = createSignal<string>(pickStr(initialConfig(), 'model', ''));
  const [maxTokens, setMaxTokens] = createSignal<number>(pickNum(initialConfig(), 'max_tokens', 200000));
  const [temperature, setTemperature] = createSignal<number>(
    pickNum(initialConfig(), 'temperature', 0.7),
  );
  const [topP, setTopP] = createSignal<number>(pickNum(initialConfig(), 'top_p', 1.0));
  const [stream, setStream] = createSignal<boolean>(pickBool(initialConfig(), 'stream', true));
  const [showApiKey, setShowApiKey] = createSignal<boolean>(false);
  const [submitting, setSubmitting] = createSignal<boolean>(false);
  const [error, setError] = createSignal<string | null>(null);

  /** 校验表单，返回错误消息（null 表示通过）。 */
  function validate(): string | null {
    const id = providerId().trim();
    if (!id) return 'Provider ID 不能为空';
    if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
      return 'Provider ID 只能包含字母、数字、下划线、短横线';
    }
    // 唯一性校验（编辑模式排除自身）
    if (!isEdit() && props.existingIds.includes(id)) {
      return `Provider ID "${id}" 已存在`;
    }
    const url = baseUrl().trim();
    if (url) {
      try {
        // eslint-disable-next-line no-new
        new URL(url);
      } catch {
        return 'Base URL 不是合法的 URL（如 https://api.openai.com/v1）';
      }
    }
    if (!Number.isFinite(maxTokens()) || maxTokens() <= 0) {
      return 'Max Tokens 必须为正整数';
    }
    if (temperature() < 0 || temperature() > 2) {
      return 'Temperature 范围 0-2';
    }
    if (topP() < 0 || topP() > 1) {
      return 'Top P 范围 0-1';
    }
    return null;
  }

  async function handleSubmit(e: Event) {
    e.preventDefault();
    const err = validate();
    if (err !== null) {
      setError(err);
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const id = providerId().trim();
      // 构造完整 ProviderConfig 对象（snake_case，与 config/schema.ts 对齐）
      const config: Record<string, unknown> = {
        type: type(),
        name: displayName().trim() || id,
        base_url: baseUrl().trim(),
        api_key: apiKey().trim(),
        model: model().trim(),
        max_tokens: Math.floor(maxTokens()),
        temperature: temperature(),
        top_p: topP(),
        stream: stream(),
      };
      // 编辑模式：保留 initial 中的 thinking / connect_timeout / request_timeout（若存在）
      if (isEdit()) {
        const ic = initialConfig();
        if (ic.thinking !== undefined) config.thinking = ic.thinking;
        if (ic.connect_timeout !== undefined) config.connect_timeout = ic.connect_timeout;
        if (ic.request_timeout !== undefined) config.request_timeout = ic.request_timeout;
      }
      await platform.api.setProvider!(id, config);
      props.onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      class="provider-form-dialog"
      onClick={(e) => {
        if (e.target === e.currentTarget) props.onCancel();
      }}
    >
      <form class="provider-form-dialog__content" onSubmit={handleSubmit}>
        <div class="provider-form-dialog__header">
          <h2 class="provider-form-dialog__title">
            {isEdit() ? '编辑 Provider' : '自定义 Provider'}
          </h2>
        </div>

        <div class="provider-form-dialog__body">
          <p class="provider-form-dialog__hint">
            配置与 OpenAI 兼容的提供商。请查看
            <a
              href="https://docs.codepilot.dev/providers"
              target="_blank"
              rel="noopener noreferrer"
              class="provider-form-dialog__link"
            >
              提供商配置文档
            </a>。
          </p>

          <div class="provider-form-field">
            <label for="provider-form-id">提供商 ID *</label>
            <input
              id="provider-form-id"
              class="provider-form-input"
              type="text"
              placeholder="如: openai / anthropic / deepseek"
              value={providerId()}
              onInput={(e) => setProviderId(e.currentTarget.value)}
              disabled={isEdit()}
              required
            />
            <span class="provider-form-field__help">
              使用小写字母、数字、连字符或下划线
            </span>
          </div>

          <div class="provider-form-field">
            <label for="provider-form-name">显示名称</label>
            <input
              id="provider-form-name"
              class="provider-form-input"
              type="text"
              placeholder="我的 AI 提供商"
              value={displayName()}
              onInput={(e) => setDisplayName(e.currentTarget.value)}
            />
          </div>

          <div class="provider-form-field">
            <label for="provider-form-type">Type</label>
            <select
              id="provider-form-type"
              class="provider-form-select"
              value={type()}
              onChange={(e) =>
                setType(e.currentTarget.value as ProviderConfigForm['type'])
              }
            >
              <option value="openai-compat">openai-compat</option>
              <option value="openai">openai</option>
              <option value="anthropic">anthropic</option>
            </select>
          </div>

          <div class="provider-form-field">
            <label for="provider-form-base-url">基础 URL</label>
            <input
              id="provider-form-base-url"
              class="provider-form-input"
              type="text"
              placeholder="https://api.openai.com/v1"
              value={baseUrl()}
              onInput={(e) => setBaseUrl(e.currentTarget.value)}
            />
          </div>

          <div class="provider-form-field">
            <label for="provider-form-api-key">API 密钥</label>
            <div style={{ display: 'flex', gap: '4px' }}>
              <input
                id="provider-form-api-key"
                class="provider-form-input"
                style={{ flex: '1' }}
                type={showApiKey() ? 'text' : 'password'}
                placeholder="sk-..."
                value={apiKey()}
                onInput={(e) => setApiKey(e.currentTarget.value)}
              />
              <button
                type="button"
                class="settings-page__button"
                onClick={() => setShowApiKey(!showApiKey())}
                aria-label={showApiKey() ? '隐藏 API Key' : '显示 API Key'}
              >
                {showApiKey() ? '👁' : '👁‍🗨'}
              </button>
            </div>
            <span class="provider-form-field__help">
              可选。如果你通过请求头管理认证，可留空。
            </span>
          </div>

          <div class="provider-form-field">
            <label for="provider-form-model">Model</label>
            <input
              id="provider-form-model"
              class="provider-form-input"
              type="text"
              placeholder="如: gpt-4o / claude-3-5-sonnet / deepseek-chat"
              value={model()}
              onInput={(e) => setModel(e.currentTarget.value)}
            />
          </div>

          <div class="provider-form-field">
            <label for="provider-form-max-tokens">Max Tokens</label>
            <input
              id="provider-form-max-tokens"
              class="provider-form-input"
              type="number"
              min="1"
              value={maxTokens()}
              onInput={(e) => setMaxTokens(Number(e.currentTarget.value))}
            />
          </div>

          <div class="provider-form-field">
            <label for="provider-form-temperature">Temperature (0-2)</label>
            <input
              id="provider-form-temperature"
              class="provider-form-input"
              type="number"
              min="0"
              max="2"
              step="0.1"
              value={temperature()}
              onInput={(e) => setTemperature(Number(e.currentTarget.value))}
            />
          </div>

          <div class="provider-form-field">
            <label for="provider-form-top-p">Top P (0-1)</label>
            <input
              id="provider-form-top-p"
              class="provider-form-input"
              type="number"
              min="0"
              max="1"
              step="0.05"
              value={topP()}
              onInput={(e) => setTopP(Number(e.currentTarget.value))}
            />
          </div>

          <div class="provider-form-field provider-form-checkbox">
            <label for="provider-form-stream">
              <input
                id="provider-form-stream"
                type="checkbox"
                checked={stream()}
                onChange={(e) => setStream(e.currentTarget.checked)}
              />
              Stream（流式响应）
            </label>
          </div>

          <Show when={error()}>
            <p class="provider-form-error">{error()}</p>
          </Show>
        </div>

        <div class="provider-form-dialog__footer">
          <button
            type="button"
            class="settings-page__button"
            onClick={props.onCancel}
            disabled={submitting()}
          >
            取消
          </button>
          <button
            type="submit"
            class="settings-page__button settings-page__button--primary"
            disabled={submitting()}
          >
            {submitting() ? '保存中…' : isEdit() ? '保存' : '新增'}
          </button>
        </div>
      </form>
    </div>
  );
}
