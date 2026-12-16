import { randomBytes, randomUUID } from 'node:crypto';
import { createReadStream, promises as fs } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { StepAudioClient } from '../client.js';
import { isManagedInstall, loadConfig } from '../config.js';
import { McpToolError } from '../lib/errors.js';
import { registerDfscLaunch } from './dfsc-launch.js';
import { applyVoiceAliases, atomicWrite, removeVoiceAlias, setVoiceMetadata } from '../lib/voice-aliases.js';
import * as listVoices from '../tools/list-voices.js';
import * as textToSpeech from '../tools/text-to-speech.js';
import {
  loadOrCreateToken,
  prepareProfile,
  profilePaths,
  readPrivateSettings,
  resolveProfileDir,
  savePrivateSettings,
} from './settings-store.js';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.opus': 'audio/opus',
  '.pcm': 'audio/pcm',
};
const MAX_BODY = 64 * 1024;
const STATIC_ASSETS = new Set(['index.html', 'app.js', 'host-voices.js', 'style.css', 'icon.png', 'texture.svg', 'hero-visual.svg']);
const ROOT_MARKERS = [['package.json', 'name'], ['step.plugin.json', 'id']];
const hostVoiceId = value => typeof value === 'string' && /^[\w.-]{1,128}$/u.test(value);

async function hostVoiceSettings(directory, body) {
  const file = path.join(directory, 'preferred-voice.json');
  if (body.action === 'read' && Array.isArray(body.ids) && body.ids.length <= 100 && body.ids.every(hostVoiceId)) {
    const voices = await applyVoiceAliases(body.ids.map(id => ({ id })), directory);
    const preferred = await fs.readFile(file, 'utf8').then(text => JSON.parse(text).id, error => {
      if (error.code !== 'ENOENT') throw error;
    });
    return { voices: voices.filter(voice => voice.alias_name), preferred: body.ids.includes(preferred) ? preferred : '' };
  }
  if (hostVoiceId(body.voiceId)) {
    if (body.action === 'select') { await atomicWrite(file, { id: body.voiceId }); return {}; }
    if (body.action === 'rename') return setVoiceMetadata(body.voiceId, body, directory);
    if (body.action === 'reset') return { removed: await removeVoiceAlias(body.voiceId, directory) };
  }
  throw new McpToolError('无效的本地音色设置。', { code: 'INVALID_ARGS' });
}

async function findPluginRoot(start) {
  let current = path.resolve(start);
  while (true) {
    for (const [file, key] of ROOT_MARKERS) {
      try {
        const manifest = JSON.parse(await fs.readFile(path.join(current, file), 'utf8'));
        if (manifest?.[key] === 'dfsc-stepaudio') return current;
      } catch { /* Keep looking. */ }
    }
    const parent = path.dirname(current);
    if (parent === current) throw new McpToolError('无法定位 StepAudio 插件目录。', { code: 'CONFIG_ERROR' });
    current = parent;
  }
}

function json(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(body);
}

function errorValue(error) {
  if (error instanceof McpToolError) return { code: error.code, message: error.message };
  return { code: 'WEBUI_ERROR', message: '操作失败，请检查本地配置和服务状态。' };
}

async function readJson(req) {
  if (req.headers['content-type'] !== 'application/json') throw new McpToolError('请发送 JSON 请求。', { code: 'INVALID_REQUEST' });
  if (Number(req.headers['content-length']) > MAX_BODY) throw new McpToolError('请求内容过大。', { code: 'INVALID_REQUEST' });
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total <= MAX_BODY) chunks.push(chunk);
  }
  if (total > MAX_BODY) throw new McpToolError('请求内容过大。', { code: 'INVALID_REQUEST' });
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new McpToolError('请求不是合法 JSON。', { code: 'INVALID_REQUEST' }); }
}

function parseToolResult(result) {
  if (result?.isError) throw new McpToolError(result.content?.[0]?.text ?? '工具调用失败。', { code: 'TOOL_ERROR' });
  try { return JSON.parse(result.content[0].text); }
  catch { throw new McpToolError('工具返回了无法解析的数据。', { code: 'TOOL_ERROR' }); }
}

export async function createWebUiServer(options = {}) {
  const pluginRoot = options.pluginRoot ?? await findPluginRoot(path.dirname(fileURLToPath(import.meta.url)));
  const profileDir = resolveProfileDir(options.profileDir, options.env ?? process.env);
  const files = await prepareProfile(profileDir);
  const token = options.managedLaunch ? undefined : options.token ?? await loadOrCreateToken(profileDir);
  const managed = options.managed ?? isManagedInstall(pluginRoot);
  const configLoader = options.configLoader ?? (() => loadConfig({ ...(options.env ?? process.env), STEPAUDIO_PROFILE_DIR: profileDir }, { pluginRoot }));
  const clientFactory = options.clientFactory ?? ((config) => new StepAudioClient(config));
  const handlers = options.handlers ?? { textToSpeech, listVoices };
  const audio = new Map();
  let hostVoiceWrites = Promise.resolve();
  let config = null;
  let client = null;
  let configError = null;
  let actualPort = options.port ?? 8871;
  let launch = null;

  const reloadConfig = async () => {
    try {
      config = await configLoader();
      config = { ...config, profileDir };
      client = clientFactory(config);
      configError = null;
    } catch (error) {
      config = null;
      client = null;
      configError = error instanceof Error ? error.message : String(error);
    }
  };
  await reloadConfig();

  const status = () => {
    if (configError || !config) {
      return {
        configured: false,
        managed,
        authRequired: token !== '',
        profileDir,
        error: configError,
        defaults: { mode: 'stepplan', baseUrl: '', model: 'stepaudio-2.5-tts', outputDir: '', voice: '', instruction: '', responseFormat: 'mp3' },
        capabilities: { synthesis: false, voiceList: true, accountVoices: false },
      };
    }
    return {
      configured: true,
      managed,
      authRequired: token !== '',
      profileDir,
      mode: config.mode,
      baseUrl: config.baseUrl,
      model: config.model,
      outputDir: config.outputDir,
      voice: config.voice,
      instruction: config.instruction,
      responseFormat: config.responseFormat,
      revision: config.revision,
      capabilities: { synthesis: true, voiceList: true, accountVoices: true },
      notice: managed ? 'WebUI 使用 DFSC 保存的独立配置；Broker 跟随模式请在 DFSC 对话中使用。' : '',
    };
  };

  const context = async () => {
    if (options.sharedSettings) await reloadConfig();
    if (configError || !config || !client) throw new McpToolError(configError || 'WebUI 尚未配置。', { code: 'CONFIG_ERROR' });
    if (managed && config.reader && !options.sharedSettings) {
      const snapshot = await config.reader.current().catch(() => null);
      if (snapshot?.revision !== config.revision) throw new McpToolError('配置已在插件中心变更，请重启 WebUI。', { code: 'STALE_CONFIG' });
    }
    return { client, config, pluginRoot };
  };
  const voiceCatalog = async (scope) => {
    if (!['official', 'cloned', 'all'].includes(scope))
      throw new McpToolError('未知的音色范围。', { code: 'INVALID_ARGS' });
    let ctx;
    try { ctx = await context(); }
    catch (error) {
      if (!(error instanceof McpToolError) || !['CONFIG_ERROR', 'STALE_CONFIG'].includes(error.code)) throw error;
      return {
        ...(scope !== 'cloned' ? { official: await listVoices.listOfficialOffline(pluginRoot, profileDir) } : {}),
        ...(scope !== 'official' ? { cloned: { source: error.code === 'STALE_CONFIG' ? 'stale-config' : 'not-configured', voices: [] } } : {}),
      };
    }
    const unavailable = () => ({ source: 'error', voices: [] });
    try {
      const result = parseToolResult(await handlers.listVoices.handler({ scope }, ctx));
      if (result.cloned?.source === 'error') result.cloned = unavailable();
      return result;
    } catch (error) {
      if (scope === 'official') throw error;
      return { cloned: unavailable(),
        ...(scope === 'all' ? { official: await listVoices.listOfficialOffline(pluginRoot, profileDir) } : {}) };
    }
  };
  const hasSharedSettings = req => managed && options.sharedSettings
    && launch?.hasSession(req.headers['x-stepaudio-token']) === true;

  const authenticated = (req) => {
    if (token === '') return true;
    const header = req.headers['x-stepaudio-token'];
    const query = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams.get('token');
    const supplied = typeof header === 'string' ? header : query;
    return typeof supplied === 'string' && (supplied === token || launch?.hasSession(supplied) === true);
  };

  const sameOrigin = (req, res) => {
    const host = req.headers.host;
    const origin = req.headers.origin;
    if (host !== `127.0.0.1:${actualPort}` || (origin !== undefined && origin !== `http://127.0.0.1:${actualPort}`) || req.headers['sec-fetch-site'] === 'cross-site') {
      json(res, 403, { error: { code: 'ORIGIN_REJECTED', message: '仅允许从本机 WebUI 地址访问。' } });
      return false;
    }
    return true;
  };

  const serveStatic = async (req, res) => {
    const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    const name = pathname === '/' ? 'index.html' : pathname === '/icon.png' ? 'icon.png' : pathname.slice(1);
    if (!STATIC_ASSETS.has(name)) {
      json(res, 404, { error: { code: 'NOT_FOUND', message: '页面不存在。' } });
      return;
    }
    const file = name === 'icon.png' ? path.join(pluginRoot, 'icon.png') : path.join(pluginRoot, 'webui', name);
    try {
      const data = await fs.readFile(file);
      res.writeHead(200, { 'Content-Type': MIME[path.extname(name)] ?? 'application/octet-stream', 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
      res.end(data);
    } catch {
      json(res, 404, { error: { code: 'NOT_FOUND', message: '页面资源不存在。' } });
    }
  };

  const synthesize = async (args, preview, onProgress) => {
    const ctx = { ...(await context()), ...(onProgress ? { onProgress } : {}) };
    const format = String(args.response_format ?? ctx.config.responseFormat ?? 'mp3').toLowerCase();
    if (!Object.hasOwn(MIME, `.${format}`)) throw new McpToolError('不支持的输出格式。', { code: 'INVALID_ARGS' });
    const id = randomUUID();
    const file = path.join(files.audioDir, `${id}.${format}`);
    const payload = parseToolResult(await handlers.textToSpeech.handler({
      ...args,
      output_path: file,
      return_url: false,
      ...(preview ? { text: String(args.text ?? '你好，这里是 StepAudio 语音工作台。').slice(0, 1000) } : {}),
    }, ctx));
    if (payload.kind !== 'file') throw new McpToolError('合成未返回音频文件。', { code: 'UPSTREAM_BAD_RESPONSE' });
    const grant = randomBytes(32).toString('base64url');
    audio.set(id, { file, format, grant });
    if (audio.size > 50) {
      const [oldestId, oldest] = audio.entries().next().value;
      audio.delete(oldestId);
      await fs.rm(oldest.file, { force: true }).catch(() => undefined);
    }
    return { ...payload, id, audioUrl: `/api/audio/${id}?play=${grant}` };
  };

  const server = createServer({ requestTimeout: 30_000, headersTimeout: 10_000 }, (req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const { pathname } = url;
      if (!sameOrigin(req, res)) return;
      if (req.method === 'GET' && (pathname === '/' || STATIC_ASSETS.has(pathname.slice(1)))) return serveStatic(req, res);
      if (req.method === 'POST' && pathname.startsWith('/.well-known/dfsc-webui/')) {
        let value;
        if (launch && pathname === '/.well-known/dfsc-webui/issue' && !req.headers.origin && !req.headers['sec-fetch-site'])
          value = await launch.issue(await readJson(req));
        if (launch && pathname === '/.well-known/dfsc-webui/redeem' && req.headers.origin === `http://127.0.0.1:${actualPort}`)
          value = await launch.redeem((await readJson(req)).ticket);
        return value ? json(res, 200, value) : json(res, 401, { error: { code: 'LAUNCH_REJECTED' } });
      }
      const isAudio = req.method === 'GET' && pathname.startsWith('/api/audio/');
      const grant = isAudio ? audio.get(pathname.slice('/api/audio/'.length))?.grant : undefined;
      if (!(grant && grant === url.searchParams.get('play')) && !authenticated(req))
        return json(res, 401, { error: { code: 'UNAUTHORIZED', message: '缺少或无效的 WebUI token。' } });
      if (req.method === 'GET' && pathname === '/api/status') {
        if (hasSharedSettings(req)) await reloadConfig();
        return json(res, 200, { ...status(), sharedSettings: Boolean(hasSharedSettings(req)) });
      }
      if (req.method === 'GET' && pathname === '/api/settings' && hasSharedSettings(req))
        return json(res, 200, await options.sharedSettings());
      if (req.method === 'GET' && pathname === '/api/voices') {
        return json(res, 200, await voiceCatalog(url.searchParams.get('scope') ?? 'all'));
      }
      if (req.method === 'POST' && pathname === '/api/host-voice-settings') {
        if (!launch?.hasSession(req.headers['x-stepaudio-token'])
          || req.headers.origin !== `http://127.0.0.1:${actualPort}`)
          throw new McpToolError('请从 DFSC 打开音色工作台。', { code: 'READ_ONLY_SETTINGS' });
        const body = await readJson(req);
        if (typeof body?.scope !== 'string' || !/^[a-f0-9]{64}$/u.test(body.scope))
          throw new McpToolError('无效的音色账户范围。', { code: 'INVALID_ARGS' });
        const operation = hostVoiceWrites.then(() => hostVoiceSettings(path.join(profileDir, 'host-voices', body.scope), body));
        hostVoiceWrites = operation.then(() => {}, () => {});
        return json(res, 200, await operation);
      }
      if (req.method === 'POST' && pathname === '/api/voice-alias') {
        const body = await readJson(req);
        const metadata = await setVoiceMetadata(body.voiceId, {
          name: body.name,
          description: body.description,
          tags: body.tags,
        }, profileDir);
        return json(res, 200, { voiceId: body.voiceId, ...metadata });
      }
      if (req.method === 'DELETE' && pathname.startsWith('/api/voice-alias/')) {
        const voiceId = decodeURIComponent(pathname.slice('/api/voice-alias/'.length));
        const removed = await removeVoiceAlias(voiceId, profileDir);
        return json(res, 200, { voiceId, removed });
      }
      if (req.method === 'POST' && pathname === '/api/preview') {
        const body = await readJson(req);
        return json(res, 200, await synthesize(body, true));
      }
      if (req.method === 'POST' && pathname === '/api/synthesize/stream') {
        const body = await readJson(req);
        const startedAt = Date.now();
        res.writeHead(200, {
          'Content-Type': 'application/x-ndjson; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'X-Accel-Buffering': 'no',
        });
        res.flushHeaders();
        const send = (event) => {
          if (!res.destroyed && !res.writableEnded) res.write(`${JSON.stringify({ ...event, elapsedMs: Date.now() - startedAt })}\n`);
        };
        send({ type: 'progress', stage: 'submitting', message: '正在提交合成请求…' });
        try {
          const result = await synthesize(body, false, (progress) => send({ type: 'progress', ...progress }));
          send({ type: 'done', result });
        } catch (error) {
          send({ type: 'error', error: errorValue(error) });
        } finally {
          if (!res.writableEnded) res.end();
        }
        return;
      }
      if (req.method === 'POST' && pathname === '/api/synthesize') {
        const body = await readJson(req);
        return json(res, 200, await synthesize(body, false));
      }
      if (req.method === 'POST' && pathname === '/api/settings') {
        if (managed) {
          if (!hasSharedSettings(req) || req.headers.origin !== `http://127.0.0.1:${actualPort}`)
            throw new McpToolError('请从 DFSC 打开 WebUI 后编辑配置。', { code: 'READ_ONLY_SETTINGS' });
          const settings = await options.sharedSettings(await readJson(req));
          await reloadConfig();
          return json(res, 200, settings);
        }
        const body = await readJson(req);
        await savePrivateSettings(profileDir, body);
        await reloadConfig();
        return json(res, 200, status());
      }
      if (req.method === 'GET' && pathname.startsWith('/api/audio/')) {
        const id = pathname.slice('/api/audio/'.length);
        const item = audio.get(id);
        if (!item) throw new McpToolError('音频不存在或已过期。', { code: 'NOT_FOUND' });
        const info = await fs.stat(item.file);
        const baseHeaders = {
          'Content-Type': MIME[`.${item.format}`],
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'Accept-Ranges': 'bytes',
        };
        const range = req.headers.range;
        if (range) {
          const match = /^bytes=(\d*)-(\d*)$/.exec(range);
          if (!match || (!match[1] && !match[2])) {
            res.writeHead(416, { ...baseHeaders, 'Content-Range': `bytes */${info.size}` });
            res.end();
            return;
          }
          const start = match[1] ? Number(match[1]) : Math.max(0, info.size - Number(match[2]));
          const end = match[1] && match[2] ? Math.min(Number(match[2]), info.size - 1) : info.size - 1;
          if (start >= info.size || start > end) {
            res.writeHead(416, { ...baseHeaders, 'Content-Range': `bytes */${info.size}` });
            res.end();
            return;
          }
          res.writeHead(206, {
            ...baseHeaders,
            'Content-Length': end - start + 1,
            'Content-Range': `bytes ${start}-${end}/${info.size}`,
          });
          createReadStream(item.file, { start, end }).pipe(res);
          return;
        }
        res.writeHead(200, { ...baseHeaders, 'Content-Length': info.size });
        createReadStream(item.file).pipe(res);
        return;
      }
      json(res, 404, { error: { code: 'NOT_FOUND', message: '接口不存在。' } });
    })().catch((error) => {
      if (!res.headersSent) json(res, error instanceof McpToolError && ['READ_ONLY_SETTINGS', 'SETTINGS_CONFLICT', 'SETTINGS_BUSY'].includes(error.code)
        ? 409 : 400, { error: errorValue(error) });
      else res.destroy();
    });
  });

  return {
    server,
    token,
    profileDir,
    managed,
    status,
    async listen(port = actualPort) {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', () => { server.off('error', reject); resolve(); });
      });
      actualPort = server.address().port;
      if (options.managedLaunch) {
        try { launch = await registerDfscLaunch(pluginRoot, actualPort, options.managedLaunch); }
        catch (error) { await this.close(); throw error; }
      }
      const address = `http://127.0.0.1:${actualPort}/`;
      return token === undefined ? address : `${address}?token=${encodeURIComponent(token)}`;
    },
    close() {
      return new Promise((resolve) => server.close(resolve));
    },
  };
}
