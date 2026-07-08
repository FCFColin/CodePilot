import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

// Provide a mock parentPort
process.parentPort = {
  postMessage: (msg) => {
    console.log(JSON.stringify({ type: 'postMessage', msg }));
  },
  on: (event, handler) => {
    console.log(JSON.stringify({ type: 'on', event }));
    // Don't actually register
  }
};

// This should trigger the sidecar to run
// But we need to handle the case where parentPort is checked before module loads
// Actually, the sidecar-entry.js checks getParentPort() at module level
// The import will run the sidecar if parentPort is set

import { pathToFileURL as pathToFileURL2 } from 'node:url';
const url = pathToFileURL2(resolve('out/main/sidecar-entry.js'));

try {
  const m = await import(url);
  console.log(JSON.stringify({ type: 'imported', functions: Object.keys(m) }));
} catch(e) {
  console.log(JSON.stringify({ type: 'error', error: e.message }));
}
