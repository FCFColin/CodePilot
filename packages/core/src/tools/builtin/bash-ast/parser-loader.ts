/**
 * Lazy WASM tree-sitter-bash parser loader.
 *
 * The parser is loaded once on first use and cached for the process lifetime.
 * All loader errors are swallowed and surfaced as `null` / `PARSE_ABORTED` so
 * callers can fall back to the regex-based safety check.
 */

import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { readFile } from 'node:fs/promises';
import type { AstNode, LoadedParser } from './api';
import { MAX_COMMAND_LENGTH } from './api';

/** Sentinel for "parser loaded but parse aborted" (timeout/resource limit). */
export const PARSE_ABORTED = Symbol('parse-aborted');

let parserInstance: LoadedParser | null = null;
let initPromise: Promise<LoadedParser | null> | null = null;

function resolveWasmPath(): string | null {
  try {
    const req = createRequire(import.meta.url);
    const pkgJsonPath = req.resolve('tree-sitter-wasms/package.json');
    const pkgDir = dirname(pkgJsonPath);
    return join(pkgDir, 'out', 'tree-sitter-bash.wasm');
  } catch {
    return null;
  }
}

async function getParser(): Promise<LoadedParser | null> {
  if (parserInstance) return parserInstance;
  if (initPromise) return initPromise;

  initPromise = (async (): Promise<LoadedParser | null> => {
    try {
      const wts = await import('web-tree-sitter');
      // web-tree-sitter uses named exports (no default export).
      const ParserCtor = (wts as { Parser?: unknown }).Parser;
      const LanguageCtor = (wts as { Language?: unknown }).Language;
      if (!ParserCtor || !LanguageCtor) return null;

      const Parser = ParserCtor as {
        init: () => Promise<void>;
        new (): {
          setLanguage: (lang: unknown) => void;
          parse: (input: string) => { rootNode: AstNode } | null;
        };
      };
      const Language = LanguageCtor as {
        load: (data: string | Uint8Array | ArrayBuffer) => Promise<unknown>;
      };

      await Parser.init();

      const wasmPath = resolveWasmPath();
      if (!wasmPath) return null;

      const wasmBuffer = await readFile(wasmPath);
      const lang = await Language.load(wasmBuffer);

      const parser = new Parser();
      parser.setLanguage(lang);

      const loaded: LoadedParser = { parse: (input) => parser.parse(input) };
      parserInstance = loaded;
      return loaded;
    } catch {
      return null;
    }
  })();

  return initPromise;
}

export async function parseCommandRaw(cmd: string): Promise<AstNode | null | typeof PARSE_ABORTED> {
  if (!cmd || cmd.length > MAX_COMMAND_LENGTH) return null;
  const parser = await getParser();
  if (!parser) return null;
  try {
    const tree = parser.parse(cmd);
    if (!tree) return PARSE_ABORTED;
    return tree.rootNode;
  } catch {
    return PARSE_ABORTED;
  }
}
