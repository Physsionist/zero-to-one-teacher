import { spawn } from 'node:child_process';
const encryptionKey = process.env.MODEL_CREDENTIAL_ENCRYPTION_KEY;
if (encryptionKey && (Buffer.from(encryptionKey, 'base64').length !== 32 || Buffer.from(encryptionKey, 'base64').toString('base64') !== encryptionKey)) throw new Error('MODEL_CREDENTIAL_ENCRYPTION_KEY must encode 32 random bytes as base64.');
const secrets = encryptionKey ? { MODEL_CREDENTIAL_ENCRYPTION_KEY: encryptionKey } : undefined;
const child = spawn(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'deploy', ...(secrets ? ['--secrets-file', '/dev/stdin'] : [])], {
  env: { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_LOG_PATH: `${process.cwd()}/.cache/wrangler` },
  stdio: ['pipe', 'inherit', 'inherit'],
});
child.stdin.end(secrets ? JSON.stringify(secrets) : undefined);
child.on('exit', code => { process.exitCode = code ?? 1; });
child.on('error', () => { console.error('The Cloudflare deployment could not start.'); process.exitCode = 1; });
