import { randomBytes } from 'node:crypto';
import { constants as fsConstants, promises as fs } from 'node:fs';
import path from 'node:path';
import { parseEnvFile } from '../lib/env-file.js';
import { McpToolError } from '../lib/errors.js';
import { resolveVoiceProfileDir } from '../lib/voice-aliases.js';

const MODES = ['stepplan', 'openapi'];
const FORMATS = ['mp3', 'wav', 'flac', 'opus', 'pcm'];
const MODELS = ['stepaudio-2.5-tts', 'stepaudio-3-tts', 'step-tts-2', 'step-tts-mini'];
const MAX_ENV_BYTES = 128 * 1024;

export function resolveProfileDir(explicit, env = process.env) {
  return explicit ? path.resolve(explicit) : resolveVoiceProfileDir(env);
}

export function profilePaths(profileDir) {
  const root = path.resolve(profileDir);
  return {
    root,
    envFile: path.join(root, 'provider.env'),
    configFile: path.join(root, 'stepaudio', 'config.json'),
    tokenFile: path.join(root, 'webui-token.txt'),
    audioDir: path.join(root, 'audio'),
  };
}

function clean(value, maximum = 4096) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string' || value.length > maximum || /[\u0000-\u001f\u007f]/u.test(value)) {
    throw new McpToolError('设置值格式不正确。', { code: 'INVALID_SETTINGS' });
  }
  return value.trim();
}

function normalizeSettings(input, previous = {}) {
  const mode = clean(input.mode, 32) || previous.mode || 'stepplan';
  if (!MODES.includes(mode)) throw new McpToolError('请选择有效的后端模式。', { code: 'INVALID_SETTINGS' });
  const baseUrl = clean(input.baseUrl ?? input.base_url, 512) || previous.baseUrl || '';
  if (baseUrl && !/^https?:\/\//i.test(baseUrl)) throw new McpToolError('接口地址必须以 http:// 或 https:// 开头。', { code: 'INVALID_SETTINGS' });
  const model = clean(input.model, 160) || previous.model || 'stepaudio-2.5-tts';
  if (!MODELS.includes(model)) throw new McpToolError('请选择受支持的 StepAudio 模型。', { code: 'INVALID_SETTINGS' });
  const responseFormat = (clean(input.responseFormat ?? input.response_format, 16) || previous.responseFormat || 'mp3').toLowerCase();
  if (!FORMATS.includes(responseFormat)) throw new McpToolError('请选择有效的输出格式。', { code: 'INVALID_SETTINGS' });
  const apiKey = clean(input.apiKey, 4096) || previous.apiKey || '';
  if (!apiKey) throw new McpToolError('首次配置需要填写 API Key。', { code: 'INVALID_SETTINGS' });
  return {
    mode,
    baseUrl,
    model,
    apiKey,
    outputDir: clean(input.outputDir ?? input.output_dir, 4096) || previous.outputDir || '',
    voice: clean(input.voice, 160) || previous.voice || '',
    instruction: clean(input.instruction, 500) || previous.instruction || '',
    responseFormat,
  };
}

function envLine(key, value) {
  return value ? `${key}='${value}'` : `${key}=`;
}

async function atomicWrite(file, content, mode = 0o600) {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    await fs.writeFile(temporary, content, { flag: 'wx', mode });
    await fs.rename(temporary, file);
  } finally {
    await fs.rm(temporary, { force: true }).catch(() => undefined);
  }
}

export async function readPrivateSettings(profileDir) {
  const files = profilePaths(profileDir);
  let values = {};
  try {
    const info = await fs.stat(files.envFile);
    if (!info.isFile() || info.size > MAX_ENV_BYTES) return { configured: false, values: {} };
    values = parseEnvFile(await fs.readFile(files.envFile, 'utf8'));
  } catch {
    return { configured: false, values: {} };
  }
  const apiKey = values.STEP_API_KEY || values.STEPFUN_API_KEY || values.DFSC_STEP_PLAN_API_KEY || '';
  return {
    configured: Boolean(apiKey),
    apiKey,
    values: {
      mode: values.STEPAUDIO_MODE || 'stepplan',
      baseUrl: values.STEPAUDIO_BASE_URL || '',
      model: values.STEPAUDIO_MODEL || 'stepaudio-2.5-tts',
      outputDir: values.STEPAUDIO_OUTPUT_DIR || '',
      voice: values.STEPAUDIO_VOICE || '',
      instruction: values.STEPAUDIO_INSTRUCTION || '',
      responseFormat: values.STEPAUDIO_RESPONSE_FORMAT || 'mp3',
    },
  };
}

export async function savePrivateSettings(profileDir, input) {
  const files = profilePaths(profileDir);
  const previous = await readPrivateSettings(profileDir);
  const settings = normalizeSettings(input, { ...previous.values, apiKey: previous.apiKey || '' });
  const content = [
    '# StepAudio private settings. Never commit this file.',
    envLine('STEPAUDIO_MODE', settings.mode),
    envLine('STEPAUDIO_BASE_URL', settings.baseUrl),
    envLine('STEPAUDIO_MODEL', settings.model),
    envLine('STEP_API_KEY', settings.apiKey),
    envLine('STEPAUDIO_OUTPUT_DIR', settings.outputDir),
    envLine('STEPAUDIO_VOICE', settings.voice),
    envLine('STEPAUDIO_INSTRUCTION', settings.instruction),
    envLine('STEPAUDIO_RESPONSE_FORMAT', settings.responseFormat),
    '',
  ].join('\n');
  if (Buffer.byteLength(content) > MAX_ENV_BYTES) throw new McpToolError('设置内容超过大小上限。', { code: 'INVALID_SETTINGS' });
  await atomicWrite(files.envFile, content);
  await atomicWrite(files.configFile, `${JSON.stringify({ schemaVersion: 1, mode: 'independent', envFile: files.envFile }, null, 2)}\n`);
  return readPrivateSettings(profileDir);
}

export async function loadOrCreateToken(profileDir) {
  const file = profilePaths(profileDir).tokenFile;
  try {
    const info = await fs.stat(file);
    if (info.isFile() && info.size > 0 && info.size <= 256) {
      const token = (await fs.readFile(file, 'utf8')).trim();
      if (/^[A-Za-z0-9_-]{32,128}$/u.test(token)) return token;
    }
  } catch { /* Create below. */ }
  const token = randomBytes(32).toString('base64url');
  await atomicWrite(file, `${token}\n`);
  return token;
}

export async function prepareProfile(profileDir) {
  const files = profilePaths(profileDir);
  await fs.mkdir(files.audioDir, { recursive: true, mode: 0o700 });
  await fs.access(files.root, fsConstants.R_OK | fsConstants.W_OK).catch(() => {
    throw new McpToolError('WebUI 配置目录不可读写，请通过 --profile 指定其他目录。', { code: 'CONFIG_ERROR' });
  });
  return files;
}
