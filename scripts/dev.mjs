import { spawn } from 'node:child_process';
const children = [];
function start(args) {
  const child = spawn(process.execPath, args, { stdio: 'inherit', env: process.env });
  children.push(child);
  child.on('exit', code => { if (code) stop(code); });
  return child;
}
let stopping = false;
function stop(code = 0) {
  if (stopping) return; stopping = true;
  for (const child of children) child.kill('SIGTERM');
  process.exitCode = code;
}
start(['--watch', '--env-file-if-exists=.dev.vars', '--import', 'tsx', 'scripts/local-server.ts']);
start(['node_modules/vite/bin/vite.js']);
process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());
