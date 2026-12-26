import { spawnSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
process.chdir(fileURLToPath(new URL('.', import.meta.url)));
let source = await readFile('.env', 'utf8');
const defaults = { STALWART_IMAGE: 'stalwartlabs/stalwart:v1', CADDY_IMAGE: 'caddy:2-alpine', NODE_IMAGE: 'node:24-bookworm-slim' };
for (const [name, fallback] of Object.entries(defaults)) {
  const pattern = new RegExp(`^${name}=([^\\r\\n]*)`, 'm');
  const image = source.match(pattern)?.[1] || fallback;
  if (!/^[a-z0-9][a-z0-9./:_@-]+$/.test(image)) throw new Error(`Invalid ${name}`);
  const pull = spawnSync('docker', ['pull', image], { stdio: 'inherit' });
  if (pull.status !== 0) throw new Error(`Cannot pull ${name}`);
  const inspect = spawnSync('docker', ['image', 'inspect', '--format', '{{index .RepoDigests 0}}', image], { encoding: 'utf8' });
  const digest = inspect.stdout?.trim();
  if (inspect.status !== 0 || !/@sha256:[a-f0-9]{64}$/.test(digest || '')) throw new Error(`Cannot resolve ${name}`);
  source = pattern.test(source) ? source.replace(pattern, `${name}=${digest}`) : source + `\n${name}=${digest}\n`;
}
await writeFile('.env', source, { mode: 0o600 });
console.log('Recorded immutable images in the private .env. Rebuild, validate, and back up this lock before rollout.');
