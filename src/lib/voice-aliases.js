import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { McpToolError } from './errors.js';

const MAX_FILE_BYTES = 128 * 1024;
const MAX_ALIAS_LENGTH = 80;
const MAX_DESCRIPTION_LENGTH = 500;
const MAX_TAGS = 20;
const MAX_TAG_LENGTH = 24;

export function resolveVoiceProfileDir(env = process.env) {
  return path.resolve(env.STEPAUDIO_PROFILE_DIR?.trim() || path.join(os.homedir(), '.dfsc-stepaudio'));
}

export function voiceAliasesPath(profileDir = resolveVoiceProfileDir()) {
  return path.join(path.resolve(profileDir), 'stepaudio', 'voice-aliases.json');
}

function cleanVoiceId(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 200 || /[\u0000-\u001f\u007f]/u.test(value)) {
    throw new McpToolError('音色 ID 格式不正确。', { code: 'INVALID_VOICE_ID' });
  }
  return value.trim();
}

function cleanAlias(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > MAX_ALIAS_LENGTH || /[\u0000-\u001f\u007f]/u.test(value)) {
    throw new McpToolError(`音色名称需为 1 到 ${MAX_ALIAS_LENGTH} 个字符，且不能包含控制字符。`, { code: 'INVALID_VOICE_ALIAS' });
  }
  return value.trim();
}

function cleanDescription(value) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string' || value.length > MAX_DESCRIPTION_LENGTH || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value)) {
    throw new McpToolError(`音色描述需为文本，最多 ${MAX_DESCRIPTION_LENGTH} 个字符。`, { code: 'INVALID_VOICE_DESCRIPTION' });
  }
  return value.trim();
}

function cleanTags(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > MAX_TAGS) {
    throw new McpToolError(`音色标签需为数组，最多 ${MAX_TAGS} 个。`, { code: 'INVALID_VOICE_TAGS' });
  }
  const tags = [], seen = new Set();
  for (const item of value) {
    if (typeof item !== 'string' || !item.trim() || item.trim().length > MAX_TAG_LENGTH || /[\u0000-\u001f\u007f]/u.test(item)) {
      throw new McpToolError(`每个标签需为 1 到 ${MAX_TAG_LENGTH} 个字符，且不能包含控制字符。`, { code: 'INVALID_VOICE_TAGS' });
    }
    const tag = item.trim(), key = tag.toLowerCase();
    if (!seen.has(key)) { seen.add(key); tags.push(tag); }
  }
  return tags;
}

function normalizeMetadata(input, previous = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new McpToolError('音色元数据格式不正确。', { code: 'INVALID_VOICE_METADATA' });
  }
  const name = input.name === undefined ? previous.name : cleanAlias(input.name);
  if (!name) throw new McpToolError('首次设置本地音色信息时必须提供名称。', { code: 'INVALID_VOICE_ALIAS' });
  return {
    name,
    description: input.description === undefined ? (previous.description ?? '') : cleanDescription(input.description),
    tags: input.tags === undefined ? (previous.tags ?? []) : cleanTags(input.tags),
  };
}

export async function atomicWrite(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
    await fs.rename(temporary, file);
  } finally {
    await fs.rm(temporary, { force: true }).catch(() => undefined);
  }
}

export async function loadVoiceAliases(profileDir = resolveVoiceProfileDir()) {
  const file = voiceAliasesPath(profileDir);
  let raw;
  try { raw = await fs.readFile(file, 'utf8'); }
  catch (error) {
    if (error?.code === 'ENOENT') return Object.create(null);
    throw new McpToolError('本地音色名称映射无法读取。', { code: 'VOICE_ALIAS_IO_ERROR' });
  }
  if (Buffer.byteLength(raw) > MAX_FILE_BYTES) throw new McpToolError('本地音色名称映射过大。', { code: 'VOICE_ALIAS_IO_ERROR' });
  try {
    const parsed = JSON.parse(raw);
    if (parsed?.schemaVersion !== 1 || !parsed.aliases || typeof parsed.aliases !== 'object' || Array.isArray(parsed.aliases)) throw new Error();
    const aliases = Object.create(null);
    for (const [voiceId, metadata] of Object.entries(parsed.aliases)) {
      const id = cleanVoiceId(voiceId);
      aliases[id] = {
        name: cleanAlias(metadata?.name),
        description: cleanDescription(metadata?.description),
        tags: cleanTags(metadata?.tags),
        updatedAt: typeof metadata?.updatedAt === 'string' ? metadata.updatedAt : '',
      };
    }
    return aliases;
  } catch {
    throw new McpToolError('本地音色名称映射已损坏，请修复或删除后重试。', { code: 'VOICE_ALIAS_CORRUPT' });
  }
}

export async function setVoiceMetadata(voiceId, input, profileDir = resolveVoiceProfileDir()) {
  const id = cleanVoiceId(voiceId), aliases = await loadVoiceAliases(profileDir);
  const metadata = normalizeMetadata(input, aliases[id]);
  const folded = metadata.name.toLowerCase();
  for (const [otherId, other] of Object.entries(aliases)) {
    if (otherId !== id && other.name.toLowerCase() === folded) {
      throw new McpToolError('这个音色名称已经用于另一个音色，请换一个名字。', { code: 'VOICE_ALIAS_CONFLICT' });
    }
  }
  aliases[id] = { ...metadata, updatedAt: new Date().toISOString() };
  await atomicWrite(voiceAliasesPath(profileDir), { schemaVersion: 1, aliases });
  return aliases[id];
}

export async function setVoiceAlias(voiceId, name, profileDir = resolveVoiceProfileDir()) {
  return setVoiceMetadata(voiceId, { name }, profileDir);
}

export async function removeVoiceAlias(voiceId, profileDir = resolveVoiceProfileDir()) {
  const id = cleanVoiceId(voiceId), aliases = await loadVoiceAliases(profileDir);
  if (!aliases[id]) return false;
  delete aliases[id];
  await atomicWrite(voiceAliasesPath(profileDir), { schemaVersion: 1, aliases });
  return true;
}

export async function resolveVoiceReference(reference, profileDir = resolveVoiceProfileDir()) {
  const value = typeof reference === 'string' ? reference.trim() : '';
  if (!value) return { id: '', name: '', description: '', tags: [] };
  const aliases = await loadVoiceAliases(profileDir);
  if (aliases[value]) {
    const { name, description, tags } = aliases[value];
    return { id: value, name, description, tags };
  }
  const folded = value.toLowerCase();
  for (const [id, metadata] of Object.entries(aliases)) {
    if (metadata.name.toLowerCase() === folded) {
      return { id, name: metadata.name, description: metadata.description, tags: metadata.tags };
    }
  }
  return { id: value, name: '', description: '', tags: [] };
}

export async function applyVoiceAliases(voices, profileDir = resolveVoiceProfileDir()) {
  const aliases = await loadVoiceAliases(profileDir);
  return voices.map((voice) => {
    const id = voice.id ?? voice.voice_id;
    const metadata = id && aliases[id];
    return {
      ...voice,
      id,
      ...(metadata ? {
        name: metadata.name,
        alias_name: metadata.name,
        voice_name: metadata.name,
        description: metadata.description,
        tags: metadata.tags,
      } : {}),
    };
  });
}
