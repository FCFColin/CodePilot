// components/FileTree.tsx — 文件树浏览组件 (P1-8)
//
// 设计:
//   - "打开目录"按钮 → window.api.openDirectoryPicker() 选择目录
//   - 遍历选中目录 (懒加载: 目录展开时才调用 listDir)
//   - 展开/折叠目录节点 (SolidJS signal 记录展开状态)
//   - 点击文件 → window.api.readFile() 读取内容, 右侧只读预览
//   - 文件搜索 (子串 + 子序列模糊匹配, 扁平化树后搜索文件路径)
//
// 布局: 左侧文件树 + 搜索框, 右侧文件内容预览
//
// 使用本地 fuzzyMatch (子串 + 子序列), 行为与 fuse.js threshold=0.4 接近。
// fuse.js 已从依赖中移除 — 本地实现足够满足"文件搜索"需求且零依赖。
//
// 参考: spec.md §文件树浏览 Requirement (line 175-190)
//       tasks.md P1-8.1

import { Show, For, createSignal, createMemo, type JSX } from "solid-js"
import { usePlatform } from "../context/Platform"

// ---------------------------------------------------------------------------
// 类型定义
// ---------------------------------------------------------------------------

export interface FileNode {
  readonly name: string
  readonly path: string
  readonly type: "file" | "dir"
}

// ---------------------------------------------------------------------------
// fuzzyMatch — 本地模糊匹配 (替代 fuse.js)
// ---------------------------------------------------------------------------

interface FuzzyResult {
  readonly matched: boolean
  readonly score: number
}

/**
 * 模糊匹配: 子串匹配优先 (高分), 否则子序列匹配。
 * 大小写不敏感。score 越高越优先。
 */
function fuzzyMatch(query: string, target: string): FuzzyResult {
  if (!query) return { matched: true, score: 0 }
  const q = query.toLowerCase()
  const t = target.toLowerCase()

  // 子串匹配 — 越靠前 + 越短得分越高
  const substrIdx = t.indexOf(q)
  if (substrIdx >= 0) {
    return { matched: true, score: 100 - substrIdx * 0.5 - q.length * 0.1 }
  }

  // 子序列匹配 — 连续字符奖励
  let qi = 0
  let score = 0
  let lastMatchIdx = -1
  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) {
      const bonus = lastMatchIdx === ti - 1 ? 1 : 0
      score += 1 + bonus
      lastMatchIdx = ti
      qi++
    }
  }
  if (qi === q.length) {
    return { matched: true, score: score / q.length }
  }
  return { matched: false, score: 0 }
}

// ---------------------------------------------------------------------------
// FileTree — 文件树浏览组件
// ---------------------------------------------------------------------------

export function FileTree(): JSX.Element {
  const platform = usePlatform()

  // 根目录路径 (null = 未选择目录)
  const [rootPath, setRootPath] = createSignal<string | null>(null)
  // 树形数据: path → children (懒加载, 仅目录有 entry)
  const [childrenMap, setChildrenMap] = createSignal<Map<string, FileNode[]>>(new Map())
  // 展开状态: path → expanded
  const [expanded, setExpanded] = createSignal<Set<string>>(new Set())
  // 当前选中的文件路径
  const [selectedFile, setSelectedFile] = createSignal<string | null>(null)
  // 文件内容预览
  const [fileContent, setFileContent] = createSignal<string | null>(null)
  const [fileLoading, setFileLoading] = createSignal(false)
  const [fileError, setFileError] = createSignal<string | null>(null)
  // 搜索关键字
  const [searchQuery, setSearchQuery] = createSignal("")
  // 加载状态 (打开目录时)
  const [loading, setLoading] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)

  // 搜索结果 (扁平化所有已知文件节点, 用 fuzzyMatch 模糊匹配 name/path)
  const searchResults = createMemo<FileNode[]>(() => {
    const query = searchQuery().trim()
    if (!query) return []
    const all: FileNode[] = []
    const map = childrenMap()
    const visit = (nodes: FileNode[] | undefined) => {
      if (!nodes) return
      for (const n of nodes) {
        if (n.type === "file") {
          all.push(n)
        } else {
          visit(map.get(n.path))
        }
      }
    }
    visit(map.get(rootPath() ?? ""))
    return all
      .map((node) => {
        // 取 name 和 path 中较高的分数
        const nameScore = fuzzyMatch(query, node.name)
        const pathScore = fuzzyMatch(query, node.path)
        const score = Math.max(nameScore.score, pathScore.score)
        const matched = nameScore.matched || pathScore.matched
        return { node, score, matched }
      })
      .filter((r) => r.matched)
      .sort((a, b) => b.score - a.score)
      .slice(0, 50)
      .map((r) => r.node)
  })

  // ─── Actions ─────────────────────────────────────────────────────────

  async function handleOpenDirectory() {
    setLoading(true)
    setError(null)
    try {
      const result = await platform.api.openDirectoryPicker({
        title: "选择工作目录",
      })
      const dirPath = Array.isArray(result) ? result[0] : result
      if (!dirPath || typeof dirPath !== "string") {
        setLoading(false)
        return
      }
      setRootPath(dirPath)
      // 重置状态
      setChildrenMap(new Map<string, FileNode[]>())
      setExpanded(new Set<string>())
      setSelectedFile(null)
      setFileContent(null)
      setFileError(null)
      // 加载根目录
      await loadChildren(dirPath)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }

  async function loadChildren(dirPath: string): Promise<void> {
    if (childrenMap().has(dirPath)) return // 已加载
    try {
      const entries = await platform.api.listDir(dirPath)
      setChildrenMap((prev) => {
        const next = new Map(prev)
        next.set(dirPath, entries)
        return next
      })
    } catch (err) {
      setError(`加载目录失败: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  async function toggleExpand(node: FileNode) {
    if (node.type !== "dir") return
    const path = node.path
    const isExpanded = expanded().has(path)
    if (isExpanded) {
      setExpanded((prev) => {
        const next = new Set(prev)
        next.delete(path)
        return next
      })
    } else {
      // 懒加载子节点
      await loadChildren(node.path)
      setExpanded((prev) => {
        const next = new Set(prev)
        next.add(path)
        return next
      })
    }
  }

  async function handleSelectFile(node: FileNode) {
    if (node.type !== "file") return
    setSelectedFile(node.path)
    setFileContent(null)
    setFileError(null)
    setFileLoading(true)
    try {
      const content = await platform.api.readFile(node.path)
      setFileContent(content)
    } catch (err) {
      setFileError(err instanceof Error ? err.message : String(err))
    } finally {
      setFileLoading(false)
    }
  }

  function handleSearchSelect(node: FileNode) {
    setSearchQuery("")
    void handleSelectFile(node)
  }

  // ─── Render ──────────────────────────────────────────────────────────

  return (
    <div class="file-tree">
      <div class="file-tree__sidebar">
        <div class="file-tree__toolbar">
          <button
            class="file-tree__open-btn"
            onClick={() => void handleOpenDirectory()}
            disabled={loading()}
          >
            {loading() ? "加载中…" : "打开目录"}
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
          <div class="file-tree__root-path" title={rootPath() ?? ""}>
            📁 {rootPath()?.split(/[\\/]/).pop()}
          </div>
        </Show>
        <Show when={error()}>
          <div class="file-tree__error">{error()}</div>
        </Show>
        <div class="file-tree__list">
          <Show
            when={rootPath()}
            fallback={
              <div class="file-tree__empty">
                点击"打开目录"选择工作目录
              </div>
            }
          >
            <Show
              when={searchQuery().trim().length > 0}
              fallback={
                <TreeNode
                  node={{
                    name: rootPath()!.split(/[\\/]/).pop() ?? rootPath()!,
                    path: rootPath()!,
                    type: "dir",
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
                fallback={
                  <div class="file-tree__empty">未找到匹配文件</div>
                }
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
                        {node.path.replace(rootPath() ?? "", "")}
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
          fallback={
            <div class="file-tree__preview-empty">
              选择文件以查看内容
            </div>
          }
        >
          <div class="file-tree__preview-header">
            <span class="file-tree__preview-name" title={selectedFile() ?? ""}>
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
  )
}

// ---------------------------------------------------------------------------
// TreeNode — 递归文件树节点
// ---------------------------------------------------------------------------

interface TreeNodeProps {
  node: FileNode
  depth: number
  childrenMap: () => Map<string, FileNode[]>
  expanded: () => Set<string>
  selectedFile: () => string | null
  onToggle: (node: FileNode) => void | Promise<void>
  onSelect: (node: FileNode) => void | Promise<void>
}

function TreeNode(props: TreeNodeProps): JSX.Element {
  const isDir = () => props.node.type === "dir"
  const isExpanded = () => props.expanded().has(props.node.path)
  const isSelected = () => props.selectedFile() === props.node.path
  const children = () => props.childrenMap().get(props.node.path)

  return (
    <div class="file-tree__node">
      <button
        class="file-tree__node-row"
        classList={{
          "file-tree__node-row--selected": isSelected(),
        }}
        style={{ "padding-left": `${props.depth * 12 + 8}px` }}
        onClick={() => {
          if (isDir()) {
            void props.onToggle(props.node)
          } else {
            void props.onSelect(props.node)
          }
        }}
      >
        <span class="file-tree__node-icon">
          {isDir() ? (isExpanded() ? "📂" : "📁") : "📄"}
        </span>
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
  )
}
