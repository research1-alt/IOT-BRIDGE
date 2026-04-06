const { app, BrowserWindow } = require('electron');
const path = require('path');
const { spawn } = require('child_process');
const isDev = process.env.NODE_ENV !== 'production';

let mainWindow;
let serverProcess;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
    title: "OSM Telematics Bridge",
  });

  // In production, we point to the local server which serves the dist folder
  // In dev, we point to the vite dev server
  const url = 'http://localhost:3000';
  
  mainWindow.loadURL(url);

  mainWindow.on('closed', function () {
    mainWindow = null;
  });
}

function startServer() {
  // Start the express server
  // In production, we use node to run the server
  // In dev, we use tsx (handled by concurrently in package.json usually, 
  // but here we can just assume the server is already starting or start it)
  
  if (!isDev) {
    serverProcess = spawn('node', [path.join(__dirname, 'server.ts')], {
      env: { ...process.env, NODE_ENV: 'production' },
      shell: true
    });

    serverProcess.stdout.on('data', (data) => {
      console.log(`Server: ${data}`);
    });

    serverProcess.stderr.on('data', (data) => {
      console.error(`Server Error: ${data}`);
    });
  }
}

app.on('ready', () => {
  startServer();
  // Wait a bit for server to start if in production
  if (!isDev) {
    setTimeout(createWindow, 2000);
  } else {
    createWindow();
  }
});

app.on('window-all-closed', function () {
  if (process.platform !== 'darwin') {
    if (serverProcess) serverProcess.kill();
    app.quit();
  }
});

app.on('activate', function () {
  if (mainWindow === null) {
    createWindow();
  }
});
