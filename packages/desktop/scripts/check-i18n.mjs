#!/usr/bin/env node
/**
 * i18n 完整性检查脚本 (P2-D-1)
 *
 * 验证 locales/ 下所有语言文件的键名与基准语言 en.ts 完全一致，
 * 报告每个语言文件缺失/多余的键。
 *
 * 用法: node scripts/check-i18n.mjs  （或 bun run i18n:check）
 * 退出码: 0 = 通过, 1 = 存在键名不一致
 */

import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const LOCALES_DIR = join(__dirname, "..", "src", "renderer", "i18n", "locales");
const BASELINE = "en";

// 从语言文件内容中提取翻译键名。
// 匹配对象属性键: 行首空白 + 引号包裹的键 + 冒号。
// 使用 \x27 代替单引号字面量，避免在宿主脚本中转义。
function extractKeys(content) {
  const keys = new Set();
  const lines = content.split(/\r?\n/);
  const keyPattern = /^\s+[\x27"]([^\x27"]+)[\x27"]\s*:/;
  for (const line of lines) {
    const match = line.match(keyPattern);
    if (match) {
      keys.add(match[1]);
    }
  }
  return keys;
}

async function main() {
  let files;
  try {
    files = (await readdir(LOCALES_DIR)).filter((f) => f.endsWith(".ts"));
  } catch (err) {
    console.error("✗ 无法读取 locales 目录: " + LOCALES_DIR);
    console.error(err.message);
    process.exit(1);
  }

  if (files.length === 0) {
    console.error("✗ locales 目录下未找到任何 .ts 语言文件: " + LOCALES_DIR);
    process.exit(1);
  }

  const baselineFile = BASELINE + ".ts";
  if (!files.includes(baselineFile)) {
    console.error("✗ 基准语言文件不存在: " + baselineFile);
    process.exit(1);
  }

  const baselineContent = await readFile(join(LOCALES_DIR, baselineFile), "utf8");
  const baselineKeys = extractKeys(baselineContent);

  const otherFiles = files.filter((f) => f !== baselineFile).sort();

  let hasError = false;
  console.log("i18n 完整性检查");
  console.log("  基准语言: " + BASELINE + " (" + baselineKeys.size + " 个键)");
  const langList = otherFiles.map((f) => f.replace(/\.ts$/, "")).join(", ") || "(无)";
  console.log("  检查语言: " + langList);
  console.log("");

  for (const file of otherFiles) {
    const lang = file.replace(/\.ts$/, "");
    const content = await readFile(join(LOCALES_DIR, file), "utf8");
    const keys = extractKeys(content);
    const missing = [...baselineKeys].filter((k) => !keys.has(k)).sort();
    const extra = [...keys].filter((k) => !baselineKeys.has(k)).sort();

    if (missing.length === 0 && extra.length === 0) {
      console.log("✓ " + lang + ": 键名一致 (" + keys.size + " 个键)");
    } else {
      hasError = true;
      if (missing.length > 0) {
        console.log("✗ " + lang + ": 缺失 " + missing.length + " 个键:");
        for (const k of missing) console.log("    - " + k);
      }
      if (extra.length > 0) {
        console.log("✗ " + lang + ": 多余 " + extra.length + " 个键 (基准 en.ts 中不存在):");
        for (const k of extra) console.log("    + " + k);
      }
    }
  }

  if (hasError) {
    console.log("");
    console.error("✗ i18n 完整性检查失败: 存在键名不一致");
    process.exit(1);
  }
  console.log("");
  console.log("✓ i18n 完整性检查通过");
}

main();