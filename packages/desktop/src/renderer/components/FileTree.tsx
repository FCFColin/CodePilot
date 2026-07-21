// components/FileTree.tsx — 文件树浏览组件
//
// 从 desktop/renderer/components/FileTree.tsx 迁移至 @codepilot/app。
// 改用 app 包的 usePlatform (PlatformAPI) 而非直接读 window.api。

import { Show, For, createSignal, createMemo, type JSX } from 'solid-js';
import { usePlatform } from '../context';

export interface FileNode {
  readonly name: string;
  readonly path: string;
  readonly type: 'file' | 'dir';
}

interface FuzzyResult {
  readonly matched: boolean;
  readonly score: number;
}

function fuzzyMatch(query: string, target: string): FuzzyResult {
  if (!query) return { matched: true, score: 0 };
  const q = query.toLowerCase();
  const t = target.toLowerCase();
  const substrIdx = t.indexOf(q);
  if (substrIdx >= 0) {
    return { matched: true, score: 100 - substrIdx * 0.5 - q.length * 0.1 };
  }
  let qi = 0;
  let score = 0;
  let lastMatchIdx = -1;
  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) {
      const bonus = lastMatchIdx === ti - 1 ? 1 : 0;
      score += 1 + bonus;
      lastMatchIdx = ti;
      qi++;
    }
  }
  if (qi === q.length) {
    return { matched: true, score: score / q.length };
  }
  return { matched: false, score: 0 };
}

export function FileTree(): JSX.Element {
  const platform = usePlatform();
  const [rootPath, setRootPath] = createSignal<string | null>(null);
  const [childrenMap, setChildrenMap] = createSignal<Map<string, FileNode[]>>(new Map());
  const [expanded, setExpanded] = createSignal<Set<string>>(new Set());
  const [selectedFile, setSelectedFile] = createSignal<string | null>(null);
  const [fileContent, setFileContent] = createSignal<string | null>(null);
  const [fileLoading, setFileLoading] = createSignal(false);
  const [fileError, setFileError] = createSignal<string | null>(null);
  const [searchQuery, setSearchQuery] = createSignal('');
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);

  const searchResults = createMemo<FileNode[]>(() => {
    const query = searchQuery().trim();
    if (!query) return [];
    const all: FileNode[] = [];
    const map = childrenMap();
    const visit = (nodes: FileNode[] | undefined) => {
      if (!nodes) return;
      for (const n of nodes) {
        if (n.type === 'file') {
          all.push(n);
        } else {
          visit(map.get(n.path));
        }
      }
    };
    visit(map.get(rootPath() ?? ''));
    return all
      .map((node) => {
        const nameScore = fuzzyMatch(query, node.name);
        const pathScore = fuzzyMatch(query, node.path);
        const score = Math.max(nameScore.score, pathScore.score);
        const matched = nameScore.matched || pathScore.matched;
        return { node, score, matched };
      })
      .filter((r) => r.matched)
      .sort((a, b) => b.score - a.score)
      .slice(0, 50)
      .map((r) => r.node);
  });

  async function handleOpenDirectory() {
    setLoading(true);
    setError(null);
    try {
      const result = await platform.api.openDirectoryPicker!({ title: '选择工作目录' });
      const dirPath = Array.isArray(result) ? result[0] : result;
      if (!dirPath || typeof dirPath !== 'string') {
        setLoading(false);
        return;
      }
      setRootPath(dirPath);
      setChildrenMap(new Map<string, FileNode[]>());
      setExpanded(new Set<string>());
      setSelectedFile(null);
      setFileContent(null);
      setFileError(null);
      await loadChildren(dirPath);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  async function loadChildren(dirPath: string): Promise<void> {
    if (childrenMap().has(dirPath)) return;
    try {
      const entries = (await platform.api.listDir!(dirPath)).map(
        (e: { name: string; path: string; type: 'file' | 'dir' }): FileNode => ({
          name: e.name,
          path: e.path,
          type: e.type,
        }),
      );
      setChildrenMap((prev) => {
        const next = new Map(prev);
        next.set(dirPath, entries);
        return next;
      });
    } catch (err) {
      setError(`加载目录失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async function toggleExpand(node: FileNode) {
    if (node.type !== 'dir') return;
    const path = node.path;
    const isExpanded = expanded().has(path);
    if (isExpanded) {
      setExpanded((prev) => {
        const next = new Set(prev);
        next.delete(path);
        return next;
      });
    } else {
      await loadChildren(node.path);
      setExpanded((prev) => {
        const next = new Set(prev);
        next.add(path);
        return next;
      });
    }
  }

  async function handleSelectFile(node: FileNode) {
    if (node.type !== 'file') return;
    setSelectedFile(node.path);
    setFileContent(null);
    setFileError(null);
    setFileLoading(true);
    try {
      const content = await platform.api.readFile!(node.path);
      setFileContent(content);
    } catch (err) {
      setFileError(err instanceof Error ? err.message : String(err));
    } finally {
      setFileLoading(false);
    }
  }

  function handleSearchSelect(node: FileNode) {
    setSearchQuery('');
    void handleSelectFile(node);
  }

  return (
    <div class="file-tree">
      <div class="file-tree__sidebar">
        <div class="file-tree__toolbar">
          <button
            class="file-tree__open-btn"
            onClick={() => void handleOpenDirectory()}
            disabled={loading()}
          >
            {loading() ? '加载中…' : '打开目录'}
          </button>
        </div>
        <Show when={rootPath()} fallback={null}>
          <div class="file-tree__search">
            <input
              class="file-tree__search-input"
              type="text"
              placeholder="搜索文件…"
              value={searchQuery()}
              onInput={(e) => setSearchQuery(e.currentTarget.value)}
            />
          </div>
          <div class="file-tree__root-path" title={rootPath() ?? ''}>
            📁 {rootPath()?.split(/[\\/]/).pop()}
          </div>
        </Show>
        <Show when={error()}>
          <div class="file-tree__error">{error()}</div>
        </Show>
        <div class="file-tree__list">
          <Show
            when={rootPath()}
            fallback={<div class="file-tree__empty">点击"打开目录"选择工作目录</div>}
          >
            <Show
              when={searchQuery().trim().length > 0}
              fallback={
                <TreeNode
                  node={{
                    name: rootPath()!.split(/[\\/]/).pop() ?? rootPath()!,
                    path: rootPath()!,
                    type: 'dir',
                  }}
                  depth={0}
                  childrenMap={childrenMap}
                  expanded={expanded}
                  selectedFile={selectedFile}
                  onToggle={toggleExpand}
                  onSelect={handleSelectFile}
                />
              }
            >
              <Show
                when={searchResults().length > 0}
                fallback={<div class="file-tree__empty">未找到匹配文件</div>}
              >
                <For each={searchResults()}>
                  {(node) => (
                    <button
                      class="file-tree__search-item"
                      title={node.path}
                      onClick={() => handleSearchSelect(node)}
                    >
                      <span class="file-tree__search-name">{node.name}</span>
                      <span class="file-tree__search-path">
                        {node.path.replace(rootPath() ?? '', '')}
                      </span>
                    </button>
                  )}
                </For>
              </Show>
            </Show>
          </Show>
        </div>
      </div>
      <div class="file-tree__preview">
        <Show
          when={selectedFile()}
          fallback={<div class="file-tree__preview-empty">选择文件以查看内容</div>}
        >
          <div class="file-tree__preview-header">
            <span class="file-tree__preview-name" title={selectedFile() ?? ''}>
              {selectedFile()?.split(/[\\/]/).pop()}
            </span>
          </div>
          <Show when={fileLoading()}>
            <div class="file-tree__preview-loading">读取中…</div>
          </Show>
          <Show when={fileError()}>
            <div class="file-tree__error">{fileError()}</div>
          </Show>
          <Show when={!fileLoading() && !fileError() && fileContent() !== null}>
            <pre class="file-tree__preview-content">{fileContent()}</pre>
          </Show>
        </Show>
      </div>
    </div>
  );
}

interface TreeNodeProps {
  node: FileNode;
  depth: number;
  childrenMap: () => Map<string, FileNode[]>;
  expanded: () => Set<string>;
  selectedFile: () => string | null;
  onToggle: (node: FileNode) => void | Promise<void>;
  onSelect: (node: FileNode) => void | Promise<void>;
}

function TreeNode(props: TreeNodeProps): JSX.Element {
  const isDir = () => props.node.type === 'dir';
  const isExpanded = () => props.expanded().has(props.node.path);
  const isSelected = () => props.selectedFile() === props.node.path;
  const children = () => props.childrenMap().get(props.node.path);

  return (
    <div class="file-tree__node">
      <button
        class="file-tree__node-row"
        classList={{ 'file-tree__node-row--selected': isSelected() }}
        style={{ 'padding-left': `${props.depth * 12 + 8}px` }}
        onClick={() => {
          if (isDir()) {
            void props.onToggle(props.node);
          } else {
            void props.onSelect(props.node);
          }
        }}
      >
        <span class="file-tree__node-icon">{isDir() ? (isExpanded() ? '📂' : '📁') : '📄'}</span>
        <span class="file-tree__node-name">{props.node.name}</span>
      </button>
      <Show when={isDir() && isExpanded()}>
        <For each={children() ?? []} fallback={<div class="file-tree__node-empty">空</div>}>
          {(child) => (
            <TreeNode
              node={child}
              depth={props.depth + 1}
              childrenMap={props.childrenMap}
              expanded={props.expanded}
              selectedFile={props.selectedFile}
              onToggle={props.onToggle}
              onSelect={props.onSelect}
            />
          )}
        </For>
      </Show>
    </div>
  );
}
