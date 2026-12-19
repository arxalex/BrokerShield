import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();

function runSync(cmd, args) {
  const res = spawnSync(cmd, args, { cwd: root, stdio: 'inherit' });
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
}

// Install only backend deps synchronously (fast ~3s) so port 3000 binds immediately.
if (!fs.existsSync(path.join(root, 'backend', 'node_modules', 'hono'))) {
  console.log('[dev] Installing backend dependencies...');
  runSync('npm', ['--prefix', 'backend', 'install', '--no-audit', '--no-fund']);
}

const port = process.env.DEFAULT_APP_PORT || '3000';
const tsxBin = path.join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'tsx.cmd' : 'tsx');
const serverChild = spawn(tsxBin, ['backend/src/index.ts', '--port', port, '--host', '0.0.0.0'], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, PORT: port, HOST: '0.0.0.0' },
});

// Build the Angular frontend in the background if missing, without blocking port 3000 startup.
const hasFrontendDeps = fs.existsSync(path.join(root, 'frontend', 'node_modules', '@angular', 'cli'));
const hasFrontendDist = fs.existsSync(path.join(root, 'frontend', 'dist', 'brokershield', 'browser', 'index.html'));
let bgChild = null;

if (!hasFrontendDeps || !hasFrontendDist) {
  const steps = [];
  if (!hasFrontendDeps) steps.push('npm --prefix frontend install --no-audit --no-fund');
  if (!hasFrontendDist) steps.push('npm --prefix frontend run build');
  console.log(`[dev] Preparing frontend bundle in background: ${steps.join(' && ')}`);
  bgChild = spawn('sh', ['-c', steps.join(' && ')], {
    cwd: root,
    stdio: 'inherit',
  });
  bgChild.on('exit', (code) => {
    bgChild = null;
    if (code === 0) {
      console.log('[dev] Angular frontend bundle ready.');
    } else {
      console.error(`[dev] Frontend background build exited with code ${code}`);
    }
  });
}

const forward = (signal) => {
  if (bgChild && !bgChild.killed) bgChild.kill(signal);
  if (!serverChild.killed) serverChild.kill(signal);
};
process.on('SIGINT', () => forward('SIGINT'));
process.on('SIGTERM', () => forward('SIGTERM'));

serverChild.on('exit', (code, signal) => {
  if (bgChild && !bgChild.killed) bgChild.kill('SIGTERM');
  if (signal) process.kill(process.pid, signal);
  process.exit(code ?? 0);
});
