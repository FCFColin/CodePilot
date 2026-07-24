// DialogModel.tsx — 模型选择菜单 (基于 DialogSelect)
//
// 设计:
// - 预置常见模型列表 (OpenAI / Anthropic / Google / 本地等)
// - 支持 provider + model 组合选择
// - 完全复用 DialogSelect 的键盘+鼠标交互

import { createSignal, createMemo } from 'solid-js';
import { DialogSelect, type DialogSelectOption } from './DialogSelect';

export interface ModelOption {
  readonly providerID: string;
  readonly modelID: string;
  readonly label: string;
  readonly description?: string;
}

export interface DialogModelProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onSelect: (option: ModelOption) => void;
  /** 自定义模型列表 (默认使用内置列表) */
  readonly models?: ReadonlyArray<ModelOption>;
  /** 当前选中 */
  readonly selected?: { readonly providerID: string; readonly modelID: string };
}

const DEFAULT_MODELS: ReadonlyArray<ModelOption> = [
  { providerID: 'openai', modelID: 'gpt-4o', label: 'GPT-4o', description: 'OpenAI — most capable' },
  { providerID: 'openai', modelID: 'gpt-4o-mini', label: 'GPT-4o Mini', description: 'OpenAI — fast & cheap' },
  { providerID: 'anthropic', modelID: 'claude-3-5-sonnet-20241022', label: 'Claude 3.5 Sonnet', description: 'Anthropic — balanced' },
  { providerID: 'anthropic', modelID: 'claude-3-opus-20240229', label: 'Claude 3 Opus', description: 'Anthropic — most capable' },
  { providerID: 'google', modelID: 'gemini-1.5-pro', label: 'Gemini 1.5 Pro', description: 'Google — long context' },
  { providerID: 'google', modelID: 'gemini-1.5-flash', label: 'Gemini 1.5 Flash', description: 'Google — fast' },
  { providerID: 'local', modelID: 'llama3.1', label: 'Llama 3.1', description: 'Local — Ollama' },
  { providerID: 'local', modelID: 'qwen2.5', label: 'Qwen 2.5', description: 'Local — Ollama' },
];

export function DialogModel(props: DialogModelProps) {
  const [query, setQuery] = createSignal('');

  const models = createMemo(() => props.models ?? DEFAULT_MODELS);

  const options = createMemo<ReadonlyArray<DialogSelectOption>>(() =>
    models().map((m) => ({
      id: `${m.providerID}:${m.modelID}`,
      label: m.label,
      description: m.description,
      category: m.providerID,
      keywords: [m.providerID, m.modelID],
    })),
  );

  const handleSelect = (opt: DialogSelectOption) => {
    const [providerID, modelID] = opt.id.split(':');
    if (!providerID || !modelID) return;
    props.onSelect({ providerID, modelID, label: opt.label, description: opt.description });
  };

  return (
    <DialogSelect
      open={props.open}
      title="Select Model"
      options={options()}
      query={query()}
      onQueryChange={setQuery}
      onSelect={handleSelect}
      onClose={props.onClose}
      placeholder="Search models..."
    />
  );
}
