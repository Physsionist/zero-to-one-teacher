import { spawn } from 'node:child_process';
const secrets = Object.fromEntries(['OPENAI_API_KEY', 'ACCESS_CODE', 'OPENAI_BASE_URL'].filter(name => process.env[name]).map(name => [name, process.env[name]]));
if (!secrets.OPENAI_API_KEY || !secrets.ACCESS_CODE) throw new Error('Configure OPENAI_API_KEY and ACCESS_CODE before deploying live generation.');
const child = spawn(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'deploy', '--secrets-file', '/dev/stdin'], {
  env: { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_LOG_PATH: `${process.cwd()}/.cache/wrangler` },
  stdio: ['pipe', 'inherit', 'inherit'],
});
child.stdin.end(JSON.stringify(secrets));
child.on('exit', code => { process.exitCode = code ?? 1; });
child.on('error', () => { console.error('The Cloudflare deployment could not start.'); process.exitCode = 1; });
