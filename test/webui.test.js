import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createWebUiServer } from '../src/webui/server.js';
import { McpToolError } from '../src/lib/errors.js';
import * as textToSpeechTool from '../src/tools/text-to-speech.js';
import * as listVoicesTool from '../src/tools/list-voices.js';
import { loadOrCreateToken, readPrivateSettings, savePrivateSettings } from '../src/webui/settings-store.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function temporary(run) {
  const directory = await fs.mkdtemp(path.join(tmpdir(), 'stepaudio-webui-'));
  try { await run(directory); }
  finally { await fs.rm(directory, { recursive: true, force: true }); }
}

function toolResult(payload) {
  return { content: [{ type: 'text', text: JSON.stringify(payload) }] };
}

async function startFixture(t, profileDir, overrides = {}) {
  const config = {
    mode: 'stepplan',
    baseUrl: 'https://api.stepfun.com/step_plan/v1',
    apiKey: 'fixture-key',
    model: 'stepaudio-2.5-tts',
    responseFormat: 'mp3',
    outputDir: path.join(profileDir, 'audio'),
    voice: 'cixingnansheng',
    instruction: '',
    managed: false,
    revision: null,
    pluginRoot: root,
  };
  const app = await createWebUiServer({
    pluginRoot: root,
    profileDir,
    token: 'fixture-token',
    managed: false,
    configLoader: async () => config,
    clientFactory: () => ({}),
    handlers: {
      listVoices: {
        handler: async () => toolResult({ official: { source: 'fixture', voices: [{ id: 'cixingnansheng', name: '磁性男声', description: '深情厚重', scene: '有声书' }] }, cloned: { voices: [] } }),
      },
      textToSpeech: {
        handler: async (args) => {
          await fs.writeFile(args.output_path, Buffer.from('fixture-audio'));
          return toolResult({ kind: 'file', file: args.output_path, bytes: 13, response_format: args.response_format, model: args.model, voice: args.voice });
        },
      },
    },
    ...overrides,
  });
  const url = await app.listen(0);
  t.after(() => app.close());
  return { app, url, origin: new URL(url).origin };
}

test('private WebUI settings persist without returning the API key', async () => temporary(async (profileDir) => {
  const saved = await savePrivateSettings(profileDir, {
    mode: 'openapi',
    baseUrl: 'https://api.stepfun.com/v1',
    model: 'stepaudio-3-tts',
    apiKey: 'fixture-secret-key',
    outputDir: path.join(profileDir, 'out'),
    voice: 'cixingnansheng',
    instruction: '温暖',
    responseFormat: 'wav',
  });
  assert.equal(saved.configured, true);
  assert.equal(saved.values.mode, 'openapi');
  assert.equal(saved.values.model, 'stepaudio-3-tts');
  assert.equal(saved.values.apiKey, undefined);
  const preserved = await savePrivateSettings(profileDir, { mode: 'openapi', apiKey: '' });
  assert.equal(preserved.apiKey, 'fixture-secret-key');
  const firstToken = await loadOrCreateToken(profileDir);
  const secondToken = await loadOrCreateToken(profileDir);
  assert.equal(firstToken, secondToken);
  assert.match(firstToken, /^[A-Za-z0-9_-]{32,128}$/u);
}));

test('WebUI serves the local UI and protects APIs with the token', async (t) => temporary(async (profileDir) => {
  const { url, origin } = await startFixture(t, profileDir);
  const page = await fetch(url);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /StepAudio/);
  assert.match(html, /id="audio-controls"/);
  assert.doesNotMatch(html, /<audio[^>]*controls/);
  const texture = await fetch(`${origin}/texture.svg`);
  assert.equal(texture.status, 200);
  assert.match(await texture.text(), /<svg/);
  const heroVisual = await fetch(`${origin}/hero-visual.svg`);
  assert.equal(heroVisual.status, 200);
  assert.match(await heroVisual.text(), /<svg/);

  const denied = await fetch(`${origin}/api/status`);
  assert.equal(denied.status, 401);
  const status = await fetch(`${origin}/api/status`, { headers: { 'x-stepaudio-token': 'fixture-token' } });
  assert.equal(status.status, 200);
  assert.equal((await status.json()).configured, true);

  const crossOrigin = await fetch(`${origin}/api/status`, { headers: { 'x-stepaudio-token': 'fixture-token', origin: 'https://example.com' } });
  assert.equal(crossOrigin.status, 403);
}));

test('the installed WebUI command starts from the market payload without npm', async () => temporary(async (fixture) => {
  const installed = path.join(fixture, 'plugins', 'dfsc-stepaudio');
  const profile = path.join(fixture, 'webui-profile');
  await fs.cp(path.join(root, 'plugins', 'dfsc-stepaudio'), installed, { recursive: true });
  await fs.mkdir(path.join(fixture, 'desktop-plugins'));
  await assert.rejects(fs.stat(path.join(installed, 'package.json')), { code: 'ENOENT' });

  const child = spawn(process.execPath, ['dist/webui-server.mjs', '--port', '0', '--no-open', '--profile', profile], {
    cwd: installed,
    env: { SystemRoot: process.env.SystemRoot, HOME: fixture, USERPROFILE: fixture },
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 20000,
  });
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', (text) => { stderr += text; });
  const closed = once(child, 'close');
  const output = createInterface({ input: child.stdout });
  try {
    const [line] = await Promise.race([
      once(output, 'line'),
      closed.then(([code, signal]) => assert.fail(`packaged WebUI exited before serving a URL (${code ?? signal}): ${stderr.trim()}`)),
    ]);
    const location = /^StepAudio WebUI: (http:\/\/127\.0\.0\.1:\d+\/\?token=[A-Za-z0-9_-]+)$/u.exec(line);
    assert.ok(location, 'installed process prints a tokenized loopback URL');
    const url = new URL(location[1]);
    const page = await fetch(url, { signal: AbortSignal.timeout(5000) });
    assert.equal(page.status, 200);
    assert.match(await page.text(), /StepAudio/);
    const statusUrl = new URL('/api/status', url);
    const headers = { 'x-stepaudio-token': url.searchParams.get('token') };
    const denied = await fetch(statusUrl, { signal: AbortSignal.timeout(5000) });
    assert.equal(denied.status, 401);
    await denied.text();
    const status = await fetch(statusUrl, { headers, signal: AbortSignal.timeout(5000) });
    assert.equal(status.status, 200);
    const state = await status.json();
    assert.equal(state.managed, true);
    assert.equal(state.configured, false);
    assert.equal(state.capabilities.synthesis, false);
    const settings = await fetch(new URL('/api/settings', url), {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(settings.status, 409);
    assert.equal((await settings.json()).error.code, 'READ_ONLY_SETTINGS');
  } finally {
    output.close();
    child.kill();
    await closed;
  }
}));

test('WebUI lists voices, synthesizes audio and streams the generated file', async (t) => temporary(async (profileDir) => {
  const { origin } = await startFixture(t, profileDir);
  const headers = { 'x-stepaudio-token': 'fixture-token' };
  const voices = await fetch(`${origin}/api/voices?scope=all`, { headers });
  assert.equal(voices.status, 200);
  assert.equal((await voices.json()).official.voices[0].id, 'cixingnansheng');

  const synthesized = await fetch(`${origin}/api/synthesize`, {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ text: '你好', voice: 'cixingnansheng', model: 'stepaudio-2.5-tts', response_format: 'mp3' }),
  });
  assert.equal(synthesized.status, 200);
  const payload = await synthesized.json();
  assert.equal(payload.kind, 'file');
  const audio = await fetch(`${origin}${payload.audioUrl}`);
  assert.equal(audio.status, 200);
  assert.equal(await audio.text(), 'fixture-audio');
  const ranged = await fetch(`${origin}${payload.audioUrl}`, { headers: { ...headers, Range: 'bytes=0-4' } });
  assert.equal(ranged.status, 206);
  assert.equal(ranged.headers.get('content-range'), 'bytes 0-4/13');
  assert.equal(await ranged.text(), 'fixtu');
  const invalidRange = await fetch(`${origin}${payload.audioUrl}`, { headers: { ...headers, Range: 'bytes=99-100' } });
  assert.equal(invalidRange.status, 416);
}));

test('WebUI serves the bundled catalog without reading an API account or granting synthesis', async (t) => temporary(async (profileDir) => {
  const { origin } = await startFixture(t, profileDir, {
    managed: true,
    configLoader: async () => { throw new McpToolError('宿主配置不可用', { code: 'CONFIG_ERROR' }); },
    clientFactory: () => assert.fail('Unconfigured WebUI must not create an API client'),
  });
  const headers = { 'x-stepaudio-token': 'fixture-token' };
  const status = await fetch(`${origin}/api/status`, { headers }).then(response => response.json());
  assert.equal(status.configured, false);
  assert.deepEqual(status.capabilities, { synthesis: false, voiceList: true, accountVoices: false });
  assert.equal((await fetch(`${origin}/api/voices?scope=official`)).status, 401);
  const official = await fetch(`${origin}/api/voices?scope=official`, { headers }).then(response => response.json());
  assert.equal(official.official.source, 'local-catalog');
  assert.ok(official.official.voices.length > 1);
  assert.equal(official.cloned, undefined);
  const all = await fetch(`${origin}/api/voices?scope=all`, { headers }).then(response => response.json());
  assert.deepEqual(all.official, official.official);
  assert.deepEqual(all.cloned, { source: 'not-configured', voices: [] });
  const scoped = await fetch(`${origin}/api/voices?scope=cloned`, { headers }).then(response => response.json());
  assert.deepEqual(scoped, { cloned: all.cloned });
  assert.equal((await fetch(`${origin}/api/voices?scope=invalid`, { headers })).status, 400);
  const preview = await fetch(`${origin}/api/preview`, { method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ voice: 'cixingnansheng' }) });
  assert.equal((await preview.json()).error.code, 'CONFIG_ERROR');
}));

test('WebUI distinguishes a working empty account from a failed lookup without exposing provider details', async (t) => temporary(async (profileDir) => {
  let fail = false, officialCalls = 0;
  const { origin } = await startFixture(t, profileDir, {
    clientFactory: () => ({
      systemVoices: async () => { officialCalls++; throw new Error('Unsupported by this endpoint'); },
      listClonedVoices: async () => {
        if (fail) throw new Error('Provider response contained a private detail.');
        return { data: [] };
      },
    }),
    handlers: { textToSpeech: textToSpeechTool, listVoices: listVoicesTool },
  });
  const headers = { 'x-stepaudio-token': 'fixture-token' };
  const lookup = scope => fetch(`${origin}/api/voices?scope=${scope}`, { headers }).then(response => response.json());
  assert.deepEqual(await lookup('cloned'), { cloned: { source: 'api', voices: [] } });
  assert.equal(officialCalls, 0);
  fail = true;
  assert.deepEqual(await lookup('cloned'), { cloned: { source: 'error', voices: [] } });
  const all = await lookup('all');
  assert.equal(all.official.source, 'local-catalog');
  assert.deepEqual(all.cloned, { source: 'error', voices: [] });
  assert.equal(officialCalls, 1);
}));

test('WebUI streams synthesis progress stages and done', async (t) => temporary(async (profileDir) => {
  const { origin } = await startFixture(t, profileDir, {
    clientFactory: () => ({
      createSpeech: async () => {
        await new Promise((resolve) => setTimeout(resolve, 25));
        return { kind: 'binary', buffer: Buffer.from('fixture-audio') };
      },
    }),
    handlers: { textToSpeech: textToSpeechTool },
  });
  const response = await fetch(`${origin}/api/synthesize/stream`, {
    method: 'POST',
    headers: { 'x-stepaudio-token': 'fixture-token', 'content-type': 'application/json' },
    body: JSON.stringify({ text: '你好', voice: 'cixingnansheng' }),
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /application\/x-ndjson/);
  const events = (await response.text()).trim().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(events.filter((event) => event.type === 'progress').map((event) => event.stage), ['submitting', 'waiting', 'received', 'saving']);
  const done = events.at(-1);
  assert.equal(done.type, 'done');
  assert.equal(done.result.kind, 'file');
  assert.ok(done.elapsedMs >= 0);
}));

test('WebUI stream reports synthesis errors as an event', async (t) => temporary(async (profileDir) => {
  const { origin } = await startFixture(t, profileDir, {
    clientFactory: () => ({ createSpeech: async () => { throw new Error('fixture failure'); } }),
    handlers: { textToSpeech: textToSpeechTool },
  });
  const response = await fetch(`${origin}/api/synthesize/stream`, {
    method: 'POST',
    headers: { 'x-stepaudio-token': 'fixture-token', 'content-type': 'application/json' },
    body: JSON.stringify({ text: '你好', voice: 'cixingnansheng' }),
  });
  assert.equal(response.status, 200);
  const events = (await response.text()).trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(events[0].stage, 'submitting');
  assert.equal(events.at(-1).type, 'error');
  assert.equal(events.at(-1).error.code, 'WEBUI_ERROR');
}));

test('managed WebUI installations reject settings changes', async (t) => temporary(async (profileDir) => {
  const { origin } = await startFixture(t, profileDir, { managed: true });
  const response = await fetch(`${origin}/api/settings`, {
    method: 'POST',
    headers: { 'x-stepaudio-token': 'fixture-token', 'content-type': 'application/json' },
    body: JSON.stringify({ mode: 'openapi', apiKey: 'new-key' }),
  });
  assert.equal(response.status, 409);
  assert.equal((await response.json()).error.code, 'READ_ONLY_SETTINGS');
}));

test('WebUI can set and reset local voice aliases', async (t) => temporary(async (profileDir) => {
  const { origin } = await startFixture(t, profileDir, {
    clientFactory: () => ({
      createSpeech: async () => ({ kind: 'binary', buffer: Buffer.from('fixture-audio') }),
      listClonedVoices: async () => ({ data: [{ id: 'voice-tone-UJipnCO55M', file_id: 'file-1', created_at: 1 }] }),
    }),
    handlers: { textToSpeech: textToSpeechTool, listVoices: listVoicesTool },
  });
  const headers = { 'x-stepaudio-token': 'fixture-token', 'content-type': 'application/json' };
  const saved = await fetch(`${origin}/api/voice-alias`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      voiceId: 'voice-tone-UJipnCO55M',
      name: '小岫最终版',
      description: '温柔、沉稳，适合深夜电台。',
      tags: ['女声', '温柔', '电台'],
    }),
  });
  assert.equal(saved.status, 200);
  const metadata = await saved.json();
  assert.equal(metadata.name, '小岫最终版');
  assert.equal(metadata.description, '温柔、沉稳，适合深夜电台。');
  assert.deepEqual(metadata.tags, ['女声', '温柔', '电台']);
  const voices = await fetch(`${origin}/api/voices?scope=cloned`, { headers });
  assert.equal(voices.status, 200);
  const listed = (await voices.json()).cloned.voices[0];
  assert.equal(listed.name, '小岫最终版');
  assert.equal(listed.description, '温柔、沉稳，适合深夜电台。');
  assert.deepEqual(listed.tags, ['女声', '温柔', '电台']);
  const synthesized = await fetch(`${origin}/api/synthesize`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ text: '你好', voice: '小岫最终版' }),
  });
  assert.equal(synthesized.status, 200);
  assert.equal((await synthesized.json()).voice, 'voice-tone-UJipnCO55M');
  const reset = await fetch(`${origin}/api/voice-alias/voice-tone-UJipnCO55M`, { method: 'DELETE', headers });
  assert.equal(reset.status, 200);
  assert.equal((await reset.json()).removed, true);
}));
