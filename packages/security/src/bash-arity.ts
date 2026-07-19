/**
 * Bash 命令前缀 → arity 映射（对齐 OpenCode permission/arity.ts）。
 *
 * 用于从 shell 命令中提取"人类可理解的命令"：
 * - `touch foo.txt` → `touch` (arity 1)
 * - `git checkout main` → `git checkout` (因为 `git` 有 arity 2)
 * - `npm install` → `npm install` (因为 `npm` 有 arity 2)
 * - `npm run dev` → `npm run dev` (因为 `npm run` 有 arity 3)
 *
 * 规则：
 * 1. 每个条目映射"命令前缀字符串 → 数字"，表示多少个 token 定义命令。
 * 2. Flags 永远不算 token，只有子命令才算。
 * 3. 最长匹配前缀优先。
 * 4. 只有当更长前缀的 arity 与短前缀隐含的不同时，才包含更长前缀。
 */

/**
 * 从命令 tokens 中提取人类可理解的命令前缀。
 *
 * @param tokens - 命令拆分后的 token 数组（如 `["npm", "run", "dev", "--flag"]`）
 * @returns 命令前缀 tokens（如 `["npm", "run", "dev"]`）
 */
export function prefix(tokens: string[]): string[] {
  for (let len = tokens.length; len > 0; len--) {
    const prefixStr = tokens.slice(0, len).join(" ")
    const arity = ARITY[prefixStr]
    if (arity !== undefined) return tokens.slice(0, arity)
  }
  if (tokens.length === 0) return []
  return tokens.slice(0, 1)
}

/**
 * 从完整命令字符串中提取人类可理解的命令。
 *
 * @param command - 完整命令字符串（如 `"npm run dev --flag value"`）
 * @returns 人类可理解的命令（如 `"npm run dev"`）
 */
export function extractCommand(command: string): string {
  const tokens = command.trim().split(/\s+/).filter(Boolean)
  return prefix(tokens).join(" ")
}

/** 命令前缀 → arity 映射表。 */
const ARITY: Record<string, number> = {
  ansible: 1,
  "ansible-playbook": 1,
  cat: 1,
  cd: 1,
  chmod: 1,
  chown: 1,
  cp: 1,
  echo: 1,
  env: 1,
  export: 1,
  grep: 1,
  jq: 1,
  k9s: 1,
  kail: 1,
  kill: 1,
  killall: 1,
  ln: 1,
  ls: 1,
  mkdir: 1,
  mv: 1,
  ps: 1,
  pwd: 1,
  rm: 1,
  rmdir: 1,
  sleep: 1,
  source: 1,
  stern: 1,
  tail: 1,
  touch: 1,
  unset: 1,
  which: 1,
  "ansible-config": 2,
  "ansible-galaxy": 2,
  "ansible-vault": 2,
  argocd: 2,
  "argocd app": 3,
  aws: 3,
  az: 3,
  bazel: 2,
  brew: 2,
  bun: 2,
  "bun run": 3,
  "bun x": 3,
  cargo: 2,
  "cargo add": 3,
  "cargo run": 3,
  cdk: 2,
  cf: 2,
  cmake: 2,
  composer: 2,
  consul: 2,
  "consul kv": 3,
  cosign: 2,
  crictl: 2,
  crossplane: 2,
  deno: 2,
  "deno task": 3,
  doctl: 3,
  docker: 2,
  "docker builder": 3,
  "docker compose": 3,
  "docker container": 3,
  "docker image": 3,
  "docker network": 3,
  "docker volume": 3,
  "docker-compose": 2,
  eksctl: 2,
  "eksctl create": 3,
  firebase: 2,
  flux: 2,
  flyctl: 2,
  gcloud: 3,
  gh: 3,
  git: 2,
  "git config": 3,
  "git remote": 3,
  "git stash": 3,
  go: 2,
  gradle: 2,
  helm: 2,
  "helm registry": 3,
  "helm repo": 3,
  helmfile: 2,
  heroku: 2,
  hugo: 2,
  ip: 2,
  "ip addr": 3,
  "ip link": 3,
  "ip netns": 3,
  "ip route": 3,
  istioctl: 2,
  k3d: 2,
  "k3d cluster": 3,
  kind: 2,
  "kind create": 3,
  kn: 2,
  kubectl: 2,
  "kubectl auth": 3,
  "kubectl certificate": 3,
  "kubectl config": 3,
  "kubectl kustomize": 3,
  "kubectl rollout": 3,
  kustomize: 2,
  make: 2,
  mc: 2,
  "mc admin": 3,
  minikube: 2,
  mongosh: 2,
  mysql: 2,
  mvn: 2,
  ng: 2,
  nomad: 2,
  "nomad job": 3,
  npm: 2,
  "npm exec": 3,
  "npm init": 3,
  "npm run": 3,
  "npm view": 3,
  nvm: 2,
  nx: 2,
  oc: 2,
  opa: 2,
  openssl: 2,
  "openssl req": 3,
  "openssl x509": 3,
  opentofu: 2,
  packer: 2,
  pip: 2,
  pipenv: 2,
  pnpm: 2,
  "pnpm dlx": 3,
  "pnpm exec": 3,
  "pnpm run": 3,
  poetry: 2,
  podman: 2,
  "podman container": 3,
  "podman image": 3,
  psql: 2,
  pulumi: 2,
  "pulumi stack": 3,
  pyenv: 2,
  python: 2,
  rake: 2,
  rbenv: 2,
  "redis-cli": 2,
  rustup: 2,
  serverless: 2,
  sfdx: 3,
  skaffold: 2,
  sls: 2,
  sst: 2,
  swift: 2,
  systemctl: 2,
  talosctl: 2,
  terraform: 2,
  "terraform state": 3,
  "terraform workspace": 3,
  terragrunt: 2,
  tilt: 2,
  tkn: 2,
  tmux: 2,
  trivy: 2,
  turbo: 2,
  ufw: 2,
  vagrant: 2,
  vault: 2,
  "vault auth": 3,
  "vault kv": 3,
  velero: 2,
  vercel: 2,
  volta: 2,
  wp: 2,
  yarn: 2,
  "yarn dlx": 3,
  "yarn run": 3,
  yq: 2,
}
