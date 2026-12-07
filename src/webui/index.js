#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createWebUiServer } from './server.js';
import { managedSettings } from './managed-settings.js';

function parseArgs(argv) {
  const options = { port: 8871, profile: undefined, open: true, token: true };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--no-open') { options.open = false; continue; }
    if (argument === '--no-token') { options.token = false; continue; }
    if (argument === '--dfsc-managed') { options.dfscManaged = true; continue; }
    const [flag, inline] = argument.includes('=') ? splitOnce(argument, '=') : [argument, undefined];
    const value = inline ?? argv[(index += 1)];
    if (value === undefined) throw new Error(`参数 ${flag} 缺少取值`);
    if (flag === '--port') options.port = Number(value);
    else if (flag === '--profile') options.profile = value;
    else throw new Error(`未知参数：${flag}`);
  }
  if (!Number.isInteger(options.port) || options.port < 0 || options.port > 65535) throw new Error('--port 必须是 0 到 65535 的整数');
  return options;
}

function splitOnce(text, separator) {
  const index = text.indexOf(separator);
  return [text.slice(0, index), text.slice(index + 1)];
}

function openBrowser(url) {
  const command = process.platform === 'win32' ? 'cmd' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  try {
    const child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true });
    child.on('error', () => undefined);
    child.unref();
  } catch { /* The printed URL remains usable. */ }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  let managedLaunch;
  if (options.dfscManaged) {
    if (!process.connected || !process.send || !options.profile || !options.token || options.port === 0)
      throw new Error('Invalid managed WebUI invocation');
    process.once('disconnect', () => process.exit(0));
    const [message] = await once(process, 'message', { signal: AbortSignal.timeout(5000) });
    if (!message || message.type !== 'dfsc-webui-init') throw new Error('Invalid managed WebUI initialization');
    managedLaunch = message;
  }
  const app = await createWebUiServer({
    port: options.port,
    profileDir: options.profile,
    managedLaunch,
    sharedSettings: managedLaunch?.settings === 'stepaudio-settings-v1' ? managedSettings(process) : undefined,
    ...(options.token ? {} : { token: '' }),
  });
  const url = await app.listen(options.port);
  if (managedLaunch) {
    process.send({ type: 'dfsc-webui-ready', port: options.port });
    return;
  }
  const displayUrl = options.token ? url : url.split('?')[0];
  process.stdout.write(`StepAudio WebUI: ${displayUrl}\n`);
  process.stdout.write(`Private profile: ${app.profileDir}\n`);
  if (options.token) process.stdout.write('Token is stored locally; keep the URL private.\n');
  if (options.open) openBrowser(displayUrl);
  const close = async () => { await app.close(); process.exit(0); };
  process.on('SIGINT', close);
  process.on('SIGTERM', close);
}

main().catch((error) => {
  if (process.connected && process.argv.includes('--dfsc-managed')) {
    process.send({ type: error?.code === 'EADDRINUSE' ? 'dfsc-webui-port-in-use' : 'dfsc-webui-start-failed' },
      () => process.exit(1));
    return;
  }
  process.stderr.write(`StepAudio WebUI: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
