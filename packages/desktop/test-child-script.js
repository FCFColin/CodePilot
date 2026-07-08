// Simple child script for testing utilityProcess.fork
if (process.parentPort) {
  process.parentPort.postMessage({ event: 'ready', payload: { pid: process.pid, time: Date.now() } });
} else {
  console.error('No parentPort available');
  process.exit(1);
}

// Keep alive until killed
setInterval(() => {}, 1000);
