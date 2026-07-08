import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
try {
  const url = pathToFileURL(resolve('out/main/sidecar-entry.js'));
  const m = await import(url);
  console.log('JSON_START:' + JSON.stringify({ ok: true, functions: Object.keys(m) }) + ':JSON_END');
  try {
    const memoized = m.memoizeSidecarLayer(m.buildSidecarLayer());
    console.log('JSON_START:' + JSON.stringify({ ok: true, memoized: true }) + ':JSON_END');
    await m.loadSidecarConfig(memoized);
    console.log('JSON_START:' + JSON.stringify({ ok: true, config: true }) + ':JSON_END');
  } catch(e) {
    console.log('JSON_START:' + JSON.stringify({ ok: false, error: e.message?.substring(0, 200) }) + ':JSON_END');
  }
} catch(e) {
  console.log('JSON_START:' + JSON.stringify({ ok: false, importError: e.message?.substring(0, 200) }) + ':JSON_END');
}
