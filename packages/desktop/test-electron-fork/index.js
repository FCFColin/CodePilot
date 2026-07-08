// Test script to check if utilityProcess.fork works in this Electron context
// This will be run by electron.exe to test fork functionality
const { app } = require('electron');

app.whenReady().then(() => {
  const { utilityProcess } = require('electron');
  
  // Test 1: Fork a simple script that sends a message
  const child = utilityProcess.fork(__dirname + '/test-child-script.js', [], {
    stdio: 'ignore',
    serviceName: 'test-fork'
  });
  
  let timeout = setTimeout(() => {
    console.log('TIMEOUT: child did not respond within 5 seconds');
    child.kill();
    app.exit(1);
  }, 5000);
  
  child.on('message', (msg) => {
    console.log('GOT MESSAGE:', JSON.stringify(msg));
    clearTimeout(timeout);
    child.kill();
    app.exit(0);
  });
  
  child.on('exit', (code) => {
    console.log('CHILD EXIT:', code);
  });
});
