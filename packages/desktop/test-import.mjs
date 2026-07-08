// Minimal test to see if @codepilot/core can be imported in this environment
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

try {
  const url = pathToFileURL(resolve('out/main/sidecar-entry.js'));
  const m = await import(url);
  console.log(JSON.stringify({ ok: true, functions: Object.keys(m) }));
} catch(e) {
  console.log(JSON.stringify({ ok: false, error: e.message?.substring(0, 200) }));
}
