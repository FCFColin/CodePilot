// Test script to fork the sidecar entry and see if it responds
const { app } = require('electron');
const { resolve } = require('path');

app.whenReady().then(() => {
  const { utilityProcess } = require('electron');
  
  const sidecarPath = resolve(__dirname, 'out/main/sidecar-entry.js');
  console.log('Sidecar path:', sidecarPath);
  
  // Check if file exists
  const fs = require('fs');
  if (!fs.existsSync(sidecarPath)) {
    console.log('ERROR: sidecar-entry.js not found');
    app.exit(1);
    return;
  }
  
  const child = utilityProcess.fork(sidecarPath, [], {
    stdio: 'inherit',
    serviceName: 'test-sidecar'
  });
  
  let timeout = setTimeout(() => {
    console.log('TIMEOUT: sidecar did not respond within 15 seconds');
    child.kill();
    app.exit(1);
  }, 15000);
  
  child.on('message', (msg) => {
    console.log('GOT MESSAGE:', JSON.stringify(msg));
    const event = msg;
    if (event.event === 'ready') {
      console.log('Sidecar is ready!');
      clearTimeout(timeout);
      setTimeout(() => {
        child.kill();
        app.exit(0);
      }, 1000);
    }
  });
  
  child.on('exit', (code) => {
    console.log('SIDECAR EXIT:', code);
  });
});
