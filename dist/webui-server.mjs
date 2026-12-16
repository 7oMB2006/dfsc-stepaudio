#!/usr/bin/env node
var __defProp = Object.defineProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// src/webui/index.js
import { spawn } from "node:child_process";
import { once } from "node:events";

// src/webui/server.js
import { randomBytes as randomBytes3, randomUUID as randomUUID3 } from "node:crypto";
import { createReadStream, promises as fs7 } from "node:fs";
import { createServer } from "node:http";
import path7 from "node:path";
import { fileURLToPath as fileURLToPath3 } from "node:url";

// src/client.js
import { promises as fs } from "node:fs";
import path from "node:path";

// src/lib/errors.js
var McpToolError = class extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = "McpToolError";
    this.code = options.code ?? "TOOL_ERROR";
    this.details = options.details;
  }
};
function apiError(operation, response, bodyText) {
  const snippet = typeof bodyText === "string" && bodyText.length > 0 ? bodyText.slice(0, 500) : "(\u7A7A\u54CD\u5E94\u4F53)";
  return new McpToolError(
    `${operation} \u5931\u8D25\uFF1A\u4E0A\u6E38\u8FD4\u56DE HTTP ${response.status}`,
    { code: "UPSTREAM_HTTP_ERROR", details: { status: response.status, body: snippet } }
  );
}
function networkError(operation, cause) {
  return new McpToolError(
    `${operation} \u5931\u8D25\uFF1A\u65E0\u6CD5\u8FDE\u63A5\u5230\u4E0A\u6E38\u670D\u52A1\uFF08${cause?.message ?? "\u672A\u77E5\u7F51\u7EDC\u9519\u8BEF"}\uFF09`,
    { code: "UPSTREAM_NETWORK_ERROR" }
  );
}

// src/client.js
var StepAudioClient = class {
  constructor(config) {
    this.baseUrl = config.baseUrl;
    this.apiKey = config.apiKey;
  }
  async #request(operation, url, { method = "GET", json: json2, binary = false, form } = {}) {
    const headers = { Authorization: `Bearer ${this.apiKey}` };
    let body;
    if (form) {
      body = form;
    } else if (json2 !== void 0) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(json2);
    }
    let response;
    try {
      response = await fetch(url, { method, headers, body });
    } catch (cause) {
      throw networkError(operation, cause);
    }
    if (!response.ok) {
      const text2 = await response.text().catch(() => "");
      throw apiError(operation, response, text2);
    }
    if (binary) return Buffer.from(await response.arrayBuffer());
    const text = await response.text();
    if (!text) return {};
    try {
      return JSON.parse(text);
    } catch {
      throw new McpToolError(`${operation} \u5931\u8D25\uFF1A\u4E0A\u6E38\u8FD4\u56DE\u4E86\u65E0\u6CD5\u89E3\u6790\u7684\u54CD\u5E94`, {
        code: "UPSTREAM_BAD_RESPONSE",
        details: { snippet: text.slice(0, 200) }
      });
    }
  }
  /**
   * 语音合成。
   * @returns {Promise<{kind: 'binary'|'url', buffer?: Buffer, url?: string, subtitles?: unknown[]}>}
   */
  async createSpeech(params) {
    const { return_url: returnUrl = false, ...rest } = params;
    const result = await this.#request("\u8BED\u97F3\u5408\u6210", `${this.baseUrl}/audio/speech`, {
      method: "POST",
      json: { ...rest, return_url: returnUrl },
      binary: !returnUrl
    });
    if (returnUrl) {
      return { kind: "url", url: result?.data?.url, subtitles: result?.data?.subtitles ?? [] };
    }
    return { kind: "binary", buffer: result };
  }
  /** 官方音色详情（文档标注当前仅支持 model=step-tts-2）。 */
  async systemVoices(model = "step-tts-2") {
    const url = `${this.baseUrl}/audio/system_voices?model=${encodeURIComponent(model)}`;
    return this.#request("\u83B7\u53D6\u5B98\u65B9\u97F3\u8272", url);
  }
  /** 已复刻音色列表。 */
  async listClonedVoices({ limit = 20, order = "desc" } = {}) {
    const url = `${this.baseUrl}/audio/voices?limit=${encodeURIComponent(limit)}&order=${encodeURIComponent(order)}`;
    return this.#request("\u67E5\u8BE2\u5DF2\u590D\u523B\u97F3\u8272", url);
  }
  /** 正式复刻音色，返回 { id, duplicated? }。 */
  async createVoice({ model, file_id: fileId, text }) {
    return this.#request("\u97F3\u8272\u590D\u523B", `${this.baseUrl}/audio/voices`, {
      method: "POST",
      json: { model, file_id: fileId, ...text ? { text } : {} }
    });
  }
  /** 复刻试听，返回 { sample_text, sample_audio(base64), request_id }。 */
  async previewVoice(params) {
    return this.#request("\u590D\u523B\u8BD5\u542C", `${this.baseUrl}/audio/voices/preview`, {
      method: "POST",
      json: params
    });
  }
  /** 上传参考音频（purpose=storage，mp3/wav，复刻用 5–10 秒），返回 File 对象。 */
  async uploadFile(filePath, purpose = "storage") {
    const buffer = await fs.readFile(filePath);
    const form = new FormData();
    form.append("purpose", purpose);
    form.append("file", new Blob([buffer]), path.basename(filePath));
    return this.#request("\u4E0A\u4F20\u53C2\u8003\u97F3\u9891", `${this.baseUrl}/files`, { method: "POST", form });
  }
};

// src/config.js
import path3 from "node:path";
import os2 from "node:os";
import { statSync } from "node:fs";
import { promises as fs3 } from "node:fs";
import { fileURLToPath as fileURLToPath2, pathToFileURL } from "node:url";

// src/lib/env-file.js
function parseEnvFile(text) {
  const result = {};
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === "" || line.startsWith("#")) continue;
    const separator = line.indexOf("=");
    if (separator <= 0) continue;
    const key = line.slice(0, separator).trim();
    if (key === "") continue;
    let value = line.slice(separator + 1).trim();
    if (value.length >= 2) {
      const first = value[0];
      const last = value[value.length - 1];
      if (first === '"' && last === '"' || first === "'" && last === "'") {
        value = value.slice(1, -1);
      }
    }
    result[key] = value;
  }
  return result;
}

// src/lib/dfsc-config.mjs
import { createHash } from "node:crypto";
import { lstat, open, readdir, realpath } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
var fail = () => {
  throw new Error("Plugin configuration unavailable or changed; save and restart the service.");
};
var hash = (value) => createHash("sha256").update(value).digest("hex");
async function read(root, path8, limit = 256 * 1024) {
  if (!path8 || /[:\\\0]/u.test(path8) || path8.split("/").some((part) => !part || part === ".." || part === ".")) fail();
  let target = resolve(root);
  const canonicalRoot = await realpath(target);
  if (canonicalRoot !== target || (await lstat(target)).isSymbolicLink()) fail();
  for (const part of path8.split("/")) {
    target = join(target, part);
    if ((await lstat(target)).isSymbolicLink()) fail();
  }
  const before = await lstat(target);
  const canonicalTarget = await realpath(target);
  if (canonicalTarget !== target || !before.isFile() || before.size > limit) fail();
  const handle = await open(target, "r");
  try {
    const stat2 = await handle.stat();
    if (before.ino !== stat2.ino || before.dev !== stat2.dev) fail();
    const bytes = Buffer.alloc(before.size + 1);
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
    const after = await lstat(target), held = await handle.stat();
    if (bytesRead !== before.size || before.ino !== after.ino || before.dev !== after.dev || before.mtimeMs !== after.mtimeMs || before.size !== held.size || before.mtimeMs !== held.mtimeMs || await realpath(target) !== canonicalTarget || await realpath(root) !== canonicalRoot) fail();
    let cursor = resolve(root);
    if ((await lstat(cursor)).isSymbolicLink()) fail();
    for (const part of path8.split("/")) {
      cursor = join(cursor, part);
      if ((await lstat(cursor)).isSymbolicLink()) fail();
    }
    return bytes.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}
async function fingerprint(root) {
  const digest = createHash("sha256");
  let count = 0, size = 0;
  async function visit(path8 = "") {
    if ((await lstat(path8 ? join(root, path8) : root)).isSymbolicLink()) fail();
    for (const item of (await readdir(join(root, path8), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      if (++count > 1e4 || item.isSymbolicLink()) fail();
      const child = path8 ? `${path8}/${item.name}` : item.name;
      if (item.isDirectory()) await visit(child);
      else {
        const bytes = await read(root, child, 128 * 1024 * 1024);
        size += bytes.length;
        if (size > 128 * 1024 * 1024) fail();
        digest.update(JSON.stringify([child, bytes.length])).update(bytes);
      }
    }
  }
  await visit();
  return digest.digest("hex");
}
var ConfigurationReader = class {
  constructor(packageUrl) {
    this.directory = resolve(fileURLToPath(packageUrl));
    if (basename(dirname(this.directory)) !== "plugins") fail();
    this.root = dirname(dirname(this.directory));
    this.folder = basename(this.directory);
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/u.test(this.folder)) fail();
  }
  async installation() {
    const receipts = JSON.parse((await read(this.root, "desktop-plugins/installations.json", 1024 * 1024)).toString("utf8"));
    const { id } = JSON.parse((await read(this.directory, "step.plugin.json", 512 * 1024)).toString("utf8"));
    const matches = receipts.installations.filter((item) => item.folder === this.folder && item.id === id && item.state === "installed");
    const receipt = matches[0];
    if (receipts.version !== 1 || matches.length !== 1 || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(receipt.instance) || receipt.fingerprint !== await fingerprint(this.directory)) fail();
    const presentation = JSON.parse((await read(this.directory, "dfsc.plugin.json")).toString("utf8"));
    return { instance: receipt.instance, fingerprint: receipt.fingerprint, webui: presentation.webui };
  }
  async current() {
    try {
      const bindingPath = `desktop-plugins/bindings/${this.folder}.json`;
      const bindingBytes = await read(this.root, bindingPath);
      const binding = JSON.parse(bindingBytes.toString("utf8"));
      if (binding.version !== 1 || binding.revoked || !/^[a-f0-9-]{36}$/u.test(binding.instance) || !/^[a-f0-9]{64}$/u.test(binding.revision)) fail();
      const receipts = JSON.parse((await read(this.root, "desktop-plugins/installations.json", 1024 * 1024)).toString("utf8"));
      const matches = (item) => item.instance === binding.instance && item.folder === this.folder && item.id === binding.id && item.state === "installed" && item.fingerprint === binding.fingerprint;
      if (receipts.version !== 1 || receipts.installations.filter(matches).length !== 1) fail();
      const configPath = `desktop-plugins/settings/${binding.instance}/${binding.revision}.json`;
      const configBytes = await read(this.root, configPath);
      const config = JSON.parse(configBytes.toString("utf8"));
      const manifest = JSON.parse((await read(this.directory, "step.plugin.json", 512 * 1024)).toString("utf8"));
      if (manifest.id !== binding.id || config.version !== 1 || config.instance !== binding.instance || config.id !== binding.id || config.revision !== binding.revision || config.schemaHash !== binding.schemaHash || hash(JSON.stringify(config)) !== binding.contentHash || hash(await read(this.directory, "dfsc.settings.json", 65536)) !== binding.schemaHash || await fingerprint(this.directory) !== binding.fingerprint) fail();
      const rechecked = JSON.parse((await read(this.root, "desktop-plugins/installations.json", 1024 * 1024)).toString("utf8"));
      if (rechecked.version !== 1 || rechecked.installations.filter(matches).length !== 1 || !(await read(this.root, bindingPath)).equals(bindingBytes) || !(await read(this.root, configPath)).equals(configBytes)) fail();
      const stamp = hash(JSON.stringify(binding));
      if (this.stamp && this.stamp !== stamp) fail();
      this.stamp = stamp;
      return { values: config.values, secrets: config.secrets, revision: config.revision, hostSelection: config.hostSelection };
    } catch {
      fail();
    }
  }
};

// src/lib/voice-aliases.js
import { randomUUID } from "node:crypto";
import { promises as fs2 } from "node:fs";
import os from "node:os";
import path2 from "node:path";
var MAX_FILE_BYTES = 128 * 1024;
var MAX_ALIAS_LENGTH = 80;
var MAX_DESCRIPTION_LENGTH = 500;
var MAX_TAGS = 20;
var MAX_TAG_LENGTH = 24;
function resolveVoiceProfileDir(env = process.env) {
  return path2.resolve(env.STEPAUDIO_PROFILE_DIR?.trim() || path2.join(os.homedir(), ".dfsc-stepaudio"));
}
function voiceAliasesPath(profileDir = resolveVoiceProfileDir()) {
  return path2.join(path2.resolve(profileDir), "stepaudio", "voice-aliases.json");
}
function cleanVoiceId(value) {
  if (typeof value !== "string" || !value.trim() || value.length > 200 || /[\u0000-\u001f\u007f]/u.test(value)) {
    throw new McpToolError("\u97F3\u8272 ID \u683C\u5F0F\u4E0D\u6B63\u786E\u3002", { code: "INVALID_VOICE_ID" });
  }
  return value.trim();
}
function cleanAlias(value) {
  if (typeof value !== "string" || !value.trim() || value.length > MAX_ALIAS_LENGTH || /[\u0000-\u001f\u007f]/u.test(value)) {
    throw new McpToolError(`\u97F3\u8272\u540D\u79F0\u9700\u4E3A 1 \u5230 ${MAX_ALIAS_LENGTH} \u4E2A\u5B57\u7B26\uFF0C\u4E14\u4E0D\u80FD\u5305\u542B\u63A7\u5236\u5B57\u7B26\u3002`, { code: "INVALID_VOICE_ALIAS" });
  }
  return value.trim();
}
function cleanDescription(value) {
  if (value === void 0 || value === null) return "";
  if (typeof value !== "string" || value.length > MAX_DESCRIPTION_LENGTH || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value)) {
    throw new McpToolError(`\u97F3\u8272\u63CF\u8FF0\u9700\u4E3A\u6587\u672C\uFF0C\u6700\u591A ${MAX_DESCRIPTION_LENGTH} \u4E2A\u5B57\u7B26\u3002`, { code: "INVALID_VOICE_DESCRIPTION" });
  }
  return value.trim();
}
function cleanTags(value) {
  if (value === void 0 || value === null) return [];
  if (!Array.isArray(value) || value.length > MAX_TAGS) {
    throw new McpToolError(`\u97F3\u8272\u6807\u7B7E\u9700\u4E3A\u6570\u7EC4\uFF0C\u6700\u591A ${MAX_TAGS} \u4E2A\u3002`, { code: "INVALID_VOICE_TAGS" });
  }
  const tags = [], seen = /* @__PURE__ */ new Set();
  for (const item of value) {
    if (typeof item !== "string" || !item.trim() || item.trim().length > MAX_TAG_LENGTH || /[\u0000-\u001f\u007f]/u.test(item)) {
      throw new McpToolError(`\u6BCF\u4E2A\u6807\u7B7E\u9700\u4E3A 1 \u5230 ${MAX_TAG_LENGTH} \u4E2A\u5B57\u7B26\uFF0C\u4E14\u4E0D\u80FD\u5305\u542B\u63A7\u5236\u5B57\u7B26\u3002`, { code: "INVALID_VOICE_TAGS" });
    }
    const tag = item.trim(), key = tag.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      tags.push(tag);
    }
  }
  return tags;
}
function normalizeMetadata(input, previous = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new McpToolError("\u97F3\u8272\u5143\u6570\u636E\u683C\u5F0F\u4E0D\u6B63\u786E\u3002", { code: "INVALID_VOICE_METADATA" });
  }
  const name = input.name === void 0 ? previous.name : cleanAlias(input.name);
  if (!name) throw new McpToolError("\u9996\u6B21\u8BBE\u7F6E\u672C\u5730\u97F3\u8272\u4FE1\u606F\u65F6\u5FC5\u987B\u63D0\u4F9B\u540D\u79F0\u3002", { code: "INVALID_VOICE_ALIAS" });
  return {
    name,
    description: input.description === void 0 ? previous.description ?? "" : cleanDescription(input.description),
    tags: input.tags === void 0 ? previous.tags ?? [] : cleanTags(input.tags)
  };
}
async function atomicWrite(file, value) {
  await fs2.mkdir(path2.dirname(file), { recursive: true, mode: 448 });
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await fs2.writeFile(temporary, `${JSON.stringify(value, null, 2)}
`, { flag: "wx", mode: 384 });
    await fs2.rename(temporary, file);
  } finally {
    await fs2.rm(temporary, { force: true }).catch(() => void 0);
  }
}
async function loadVoiceAliases(profileDir = resolveVoiceProfileDir()) {
  const file = voiceAliasesPath(profileDir);
  let raw;
  try {
    raw = await fs2.readFile(file, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") return /* @__PURE__ */ Object.create(null);
    throw new McpToolError("\u672C\u5730\u97F3\u8272\u540D\u79F0\u6620\u5C04\u65E0\u6CD5\u8BFB\u53D6\u3002", { code: "VOICE_ALIAS_IO_ERROR" });
  }
  if (Buffer.byteLength(raw) > MAX_FILE_BYTES) throw new McpToolError("\u672C\u5730\u97F3\u8272\u540D\u79F0\u6620\u5C04\u8FC7\u5927\u3002", { code: "VOICE_ALIAS_IO_ERROR" });
  try {
    const parsed = JSON.parse(raw);
    if (parsed?.schemaVersion !== 1 || !parsed.aliases || typeof parsed.aliases !== "object" || Array.isArray(parsed.aliases)) throw new Error();
    const aliases = /* @__PURE__ */ Object.create(null);
    for (const [voiceId, metadata] of Object.entries(parsed.aliases)) {
      const id = cleanVoiceId(voiceId);
      aliases[id] = {
        name: cleanAlias(metadata?.name),
        description: cleanDescription(metadata?.description),
        tags: cleanTags(metadata?.tags),
        updatedAt: typeof metadata?.updatedAt === "string" ? metadata.updatedAt : ""
      };
    }
    return aliases;
  } catch {
    throw new McpToolError("\u672C\u5730\u97F3\u8272\u540D\u79F0\u6620\u5C04\u5DF2\u635F\u574F\uFF0C\u8BF7\u4FEE\u590D\u6216\u5220\u9664\u540E\u91CD\u8BD5\u3002", { code: "VOICE_ALIAS_CORRUPT" });
  }
}
async function setVoiceMetadata(voiceId, input, profileDir = resolveVoiceProfileDir()) {
  const id = cleanVoiceId(voiceId), aliases = await loadVoiceAliases(profileDir);
  const metadata = normalizeMetadata(input, aliases[id]);
  const folded = metadata.name.toLowerCase();
  for (const [otherId, other] of Object.entries(aliases)) {
    if (otherId !== id && other.name.toLowerCase() === folded) {
      throw new McpToolError("\u8FD9\u4E2A\u97F3\u8272\u540D\u79F0\u5DF2\u7ECF\u7528\u4E8E\u53E6\u4E00\u4E2A\u97F3\u8272\uFF0C\u8BF7\u6362\u4E00\u4E2A\u540D\u5B57\u3002", { code: "VOICE_ALIAS_CONFLICT" });
    }
  }
  aliases[id] = { ...metadata, updatedAt: (/* @__PURE__ */ new Date()).toISOString() };
  await atomicWrite(voiceAliasesPath(profileDir), { schemaVersion: 1, aliases });
  return aliases[id];
}
async function removeVoiceAlias(voiceId, profileDir = resolveVoiceProfileDir()) {
  const id = cleanVoiceId(voiceId), aliases = await loadVoiceAliases(profileDir);
  if (!aliases[id]) return false;
  delete aliases[id];
  await atomicWrite(voiceAliasesPath(profileDir), { schemaVersion: 1, aliases });
  return true;
}
async function resolveVoiceReference(reference, profileDir = resolveVoiceProfileDir()) {
  const value = typeof reference === "string" ? reference.trim() : "";
  if (!value) return { id: "", name: "", description: "", tags: [] };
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
  return { id: value, name: "", description: "", tags: [] };
}
async function applyVoiceAliases(voices, profileDir = resolveVoiceProfileDir()) {
  const aliases = await loadVoiceAliases(profileDir);
  return voices.map((voice) => {
    const id = voice.id ?? voice.voice_id;
    const metadata = id && aliases[id];
    return {
      ...voice,
      id,
      ...metadata ? {
        name: metadata.name,
        alias_name: metadata.name,
        voice_name: metadata.name,
        description: metadata.description,
        tags: metadata.tags
      } : {}
    };
  });
}

// src/config.js
var MODES = ["stepplan", "openapi"];
var RESPONSE_FORMATS = ["mp3", "wav", "flac", "opus", "pcm"];
var PLACEHOLDER_KEYS = ["DFSC_INDEPENDENT_PLUGIN", "stepaudio-managed-provider-context"];
var DEFAULT_BASE_URLS = {
  // 沿用 Step Plan 登录态额度
  stepplan: "https://api.stepfun.com/step_plan/v1",
  // 开放平台 / 任意 OpenAI 兼容服务
  openapi: "https://api.stepfun.com/v1"
};
var API_KEY_ENV_CANDIDATES = ["STEP_API_KEY", "STEPFUN_API_KEY", "DFSC_STEP_PLAN_API_KEY"];
var PLUGIN_ROOT = path3.resolve(path3.dirname(fileURLToPath2(import.meta.url)), "..");
var MAX_CONFIG_BYTES = 64 * 1024;
var MAX_ENV_FILE_BYTES = 128 * 1024;
function packageUrlFor(pluginRoot) {
  return new URL("./", pathToFileURL(path3.join(path3.resolve(pluginRoot), "package.json")));
}
function firstNonEmpty(source, names) {
  for (const name of names) {
    const value = source?.[name];
    if (typeof value === "string" && value.trim() !== "") return value.trim();
  }
  return void 0;
}
function normalizeMode(raw) {
  const mode = String(raw ?? "stepplan").trim().toLowerCase();
  if (!MODES.includes(mode)) {
    throw new McpToolError(`\u672A\u77E5\u7684\u540E\u7AEF\u6A21\u5F0F "${raw}"\uFF0C\u53EF\u9009\u503C\uFF1A${MODES.join(" / ")}`, { code: "CONFIG_ERROR" });
  }
  return mode;
}
function isInside(root, target) {
  const relative = path3.relative(path3.resolve(root), path3.resolve(target));
  return relative === "" || !relative.startsWith("..") && !path3.isAbsolute(relative);
}
function installedProfileDir(pluginRoot = PLUGIN_ROOT) {
  const parent = path3.dirname(path3.resolve(pluginRoot));
  return path3.basename(parent) === "plugins" ? path3.dirname(parent) : null;
}
function isManagedInstall(pluginRoot = PLUGIN_ROOT) {
  const root = installedProfileDir(pluginRoot);
  if (!root) return false;
  try {
    statSync(path3.join(root, "desktop-plugins"));
    return true;
  } catch {
    return false;
  }
}
function resolveOutputDir(outputDir, managed) {
  if (typeof outputDir === "string" && outputDir.trim() !== "") {
    const resolved = path3.resolve(outputDir.trim());
    if (managed && isInside(PLUGIN_ROOT, resolved)) {
      throw new McpToolError(
        `\u8F93\u51FA\u76EE\u5F55\u4E0D\u80FD\u4F4D\u4E8E\u63D2\u4EF6\u5305\u5185\uFF08\u4F1A\u7834\u574F\u5B89\u88C5\u5B8C\u6574\u6027\u6821\u9A8C\uFF09\uFF1A${resolved}`,
        { code: "CONFIG_ERROR" }
      );
    }
    return resolved;
  }
  return managed ? path3.join(os2.tmpdir(), "dfsc-stepaudio-output") : path3.join(PLUGIN_ROOT, "output");
}
function buildConfig(fields, profileDir = resolveVoiceProfileDir()) {
  const pick = (value) => typeof value === "string" && value.trim() !== "" ? value.trim() : void 0;
  const mode = normalizeMode(pick(fields.mode));
  const baseUrl = (pick(fields.baseUrl) || DEFAULT_BASE_URLS[mode]).replace(/\/+$/, "");
  if (!/^https?:\/\//.test(baseUrl)) {
    throw new McpToolError(`base URL \u4E0D\u5408\u6CD5\uFF08\u9700\u4EE5 http(s):// \u5F00\u5934\uFF09\uFF1A${baseUrl}`, { code: "CONFIG_ERROR" });
  }
  const apiKey = (fields.apiKey ?? "").trim();
  if (apiKey === "") {
    throw new McpToolError("API Key \u4E0D\u80FD\u4E3A\u7A7A", { code: "CONFIG_ERROR" });
  }
  const model = pick(fields.model) || "stepaudio-2.5-tts";
  const responseFormat = (pick(fields.responseFormat) || "mp3").toLowerCase();
  if (!RESPONSE_FORMATS.includes(responseFormat)) {
    throw new McpToolError(
      `\u8F93\u51FA\u683C\u5F0F\u4E0D\u5408\u6CD5\uFF1A${fields.responseFormat}\uFF0C\u53EF\u9009\u503C\uFF1A${RESPONSE_FORMATS.join(" / ")}`,
      { code: "CONFIG_ERROR" }
    );
  }
  return {
    mode,
    baseUrl,
    apiKey,
    model,
    responseFormat,
    outputDir: resolveOutputDir(pick(fields.outputDir), fields.managed === true),
    voice: pick(fields.voice) || "",
    instruction: pick(fields.instruction) || "",
    managed: fields.managed === true,
    revision: fields.revision ?? null,
    pluginRoot: PLUGIN_ROOT,
    profileDir
  };
}
function managedFailure() {
  return new McpToolError(
    "\u5BBF\u4E3B\u914D\u7F6E\u4E0D\u53EF\u7528\u6216\u5DF2\u53D8\u66F4\u3002\u8BF7\u5728 DFSC \u63D2\u4EF6\u4E2D\u5FC3\u91CD\u65B0\u4FDD\u5B58\u672C\u63D2\u4EF6\u914D\u7F6E\uFF0C\u7136\u540E\u91CD\u542F\u670D\u52A1\uFF1B\u6258\u7BA1\u5B89\u88C5\u4E0B\u4E0D\u4F7F\u7528\u73AF\u5883\u53D8\u91CF\u6216\u5916\u90E8\u914D\u7F6E\u6587\u4EF6\u3002",
    { code: "CONFIG_ERROR" }
  );
}
async function loadManagedConfig(pluginRoot) {
  const reader = new ConfigurationReader(packageUrlFor(pluginRoot));
  const bindingPath = path3.join(reader.root, "desktop-plugins", "bindings", `${reader.folder}.json`);
  let hasBinding = false;
  try {
    await fs3.access(bindingPath);
    hasBinding = true;
  } catch {
    hasBinding = false;
  }
  if (!hasBinding) {
    throw new McpToolError(
      "\u5F53\u524D DFSC \u5BBF\u4E3B\u672A\u5BF9\u672C\u63D2\u4EF6\u63D0\u4F9B\u58F0\u660E\u5F0F\u914D\u7F6E\u652F\u6301\uFF08\u672A\u627E\u5230\u914D\u7F6E\u7ED1\u5B9A\uFF09\u3002\u8BF7\u5347\u7EA7\u5230\u652F\u6301\u63D2\u4EF6\u4E2D\u5FC3\u914D\u7F6E\u7684 DFSC \u7248\u672C\uFF1B\u6258\u7BA1\u5B89\u88C5\u4E0B\u4E0D\u4F7F\u7528\u73AF\u5883\u53D8\u91CF\u6216\u5916\u90E8\u914D\u7F6E\u6587\u4EF6\u3002",
      { code: "CONFIG_ERROR" }
    );
  }
  let snapshot;
  try {
    snapshot = await reader.current();
  } catch {
    throw managedFailure();
  }
  const values = snapshot.values ?? {};
  const secrets = snapshot.secrets ?? {};
  const apiKey = typeof secrets.api_key === "string" ? secrets.api_key.trim() : "";
  if (apiKey === "") {
    throw new McpToolError(
      "\u5BBF\u4E3B\u914D\u7F6E\u4E2D\u7F3A\u5C11 API Key\uFF1A\u8BF7\u5728 DFSC \u63D2\u4EF6\u4E2D\u5FC3\u6253\u5F00\u672C\u63D2\u4EF6\u914D\u7F6E\u9875\u586B\u5199\u540E\u4FDD\u5B58\uFF0C\u5E76\u91CD\u542F\u670D\u52A1\u3002",
      { code: "CONFIG_ERROR" }
    );
  }
  const config = buildConfig({
    mode: values.mode,
    baseUrl: values.base_url,
    model: values.model,
    apiKey,
    outputDir: values.output_dir,
    voice: values.voice,
    instruction: values.instruction,
    responseFormat: values.response_format,
    managed: true,
    revision: snapshot.revision
  });
  config.reader = reader;
  config.hostSelection = snapshot.hostSelection;
  return config;
}
function privateConfigCandidates(env = process.env, pluginRoot = PLUGIN_ROOT) {
  const candidates = [];
  if (typeof env.STEPAUDIO_CONFIG_PATH === "string" && env.STEPAUDIO_CONFIG_PATH.trim() !== "") {
    candidates.push(path3.resolve(env.STEPAUDIO_CONFIG_PATH.trim()));
  }
  const profile = typeof env.STEPAUDIO_PROFILE_DIR === "string" && env.STEPAUDIO_PROFILE_DIR.trim() !== "" ? path3.resolve(env.STEPAUDIO_PROFILE_DIR.trim()) : installedProfileDir(pluginRoot);
  if (profile) candidates.push(path3.join(profile, "stepaudio", "config.json"));
  return candidates;
}
async function readBoundedText(filePath, limit, label) {
  let info;
  try {
    info = await fs3.stat(filePath);
  } catch {
    throw new McpToolError(`${label}\u4E0D\u5B58\u5728\uFF1A${filePath}`, { code: "CONFIG_ERROR" });
  }
  if (!info.isFile() || info.size > limit) {
    throw new McpToolError(`${label}\u4E0D\u662F\u53EF\u8BFB\u53D6\u7684\u6587\u4EF6\u6216\u8D85\u8FC7\u5927\u5C0F\u4E0A\u9650\uFF1A${filePath}`, { code: "CONFIG_ERROR" });
  }
  return fs3.readFile(filePath, "utf8");
}
function missingConfigError(placeholderSeen, candidates) {
  const expected = candidates[0] ?? "<profile>/stepaudio/config.json";
  const reason = placeholderSeen ? "\u68C0\u6D4B\u5230\u5360\u4F4D\u7B26\uFF08\u672A\u914D\u7F6E\u72EC\u7ACB Key\uFF09\uFF0C\u4E14\u672A\u627E\u5230\u53EF\u7528\u7684\u79C1\u5BC6\u914D\u7F6E\u3002" : "\u672A\u627E\u5230 API Key \u6216\u79C1\u5BC6\u914D\u7F6E\u3002";
  throw new McpToolError(
    `${reason}\u914D\u7F6E\u65B9\u6CD5\uFF1ADFSC \u5185\u8BF7\u5728\u63D2\u4EF6\u4E2D\u5FC3\u672C\u63D2\u4EF6\u914D\u7F6E\u9875\u586B\u5199\uFF1B\u5176\u4ED6\u573A\u666F\u5C06 provider.example \u590D\u5236\u5230\u63D2\u4EF6\u76EE\u5F55\u4EE5\u5916\u7684\u79C1\u5BC6\u4F4D\u7F6E\u5E76\u586B\u5165 Key\uFF0C\u7136\u540E\u8FD0\u884C node scripts/configure.mjs --profile <\u76EE\u5F55> --mode independent --env-file <\u8BE5\u6587\u4EF6\u7EDD\u5BF9\u8DEF\u5F84>\u3002\u9884\u671F\u914D\u7F6E\u4F4D\u7F6E\uFF1A${expected}\u3002`,
    { code: "CONFIG_ERROR" }
  );
}
async function loadConfig(env = process.env, options = {}) {
  const pluginRoot = options.pluginRoot ?? PLUGIN_ROOT;
  if (isManagedInstall(pluginRoot)) {
    return loadManagedConfig(pluginRoot);
  }
  const directKey = firstNonEmpty(env, API_KEY_ENV_CANDIDATES);
  if (directKey && !PLACEHOLDER_KEYS.includes(directKey)) {
    return buildConfig({
      mode: env.STEPAUDIO_MODE,
      baseUrl: env.STEPAUDIO_BASE_URL,
      model: env.STEPAUDIO_MODEL,
      apiKey: directKey,
      outputDir: env.STEPAUDIO_OUTPUT_DIR,
      voice: env.STEPAUDIO_VOICE,
      instruction: env.STEPAUDIO_INSTRUCTION,
      responseFormat: env.STEPAUDIO_RESPONSE_FORMAT
    }, resolveVoiceProfileDir(env));
  }
  const candidates = privateConfigCandidates(env, pluginRoot);
  const existing = [];
  for (const candidate of candidates) {
    try {
      await fs3.access(candidate);
      existing.push(candidate);
    } catch {
    }
  }
  if (existing.length === 0) {
    throw missingConfigError(PLACEHOLDER_KEYS.includes(directKey ?? ""), candidates);
  }
  const configPath = existing[0];
  const raw = await readBoundedText(configPath, MAX_CONFIG_BYTES, "\u79C1\u5BC6\u914D\u7F6E\u6587\u4EF6");
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new McpToolError(`\u79C1\u5BC6\u914D\u7F6E\u6587\u4EF6\u4E0D\u662F\u5408\u6CD5 JSON\uFF1A${configPath}`, { code: "CONFIG_ERROR" });
  }
  if (parsed?.schemaVersion === 2 && parsed.mode === "dfsc") {
    throw new McpToolError(
      "\u79C1\u5BC6\u914D\u7F6E\u58F0\u660E\u4E86\u8DDF\u968F DFSC \u6A21\u5F0F\uFF08mode=dfsc\uFF09\uFF1A\u672C\u63D2\u4EF6\u4E0D\u8D70\u5BBF\u4E3B\u8D26\u6237\u6865\u63A5\uFF0C\u8BF7\u5728 DFSC \u63D2\u4EF6\u4E2D\u5FC3\u914D\u7F6E\uFF0C\u6216\u6539\u7528\u72EC\u7ACB Key\u3002",
      { code: "CONFIG_ERROR" }
    );
  }
  const independent = parsed?.schemaVersion === 1 || parsed?.schemaVersion === 2 && parsed.mode === "independent";
  if (!independent) {
    throw new McpToolError(
      `\u79C1\u5BC6\u914D\u7F6E\u7684 schemaVersion/mode \u4E0D\u53D7\u652F\u6301\uFF08\u5F53\u524D schemaVersion=${parsed?.schemaVersion}, mode=${parsed?.mode}\uFF09\uFF1A${configPath}`,
      { code: "CONFIG_ERROR" }
    );
  }
  if (typeof parsed.envFile !== "string" || parsed.envFile.trim() === "") {
    throw new McpToolError(`\u79C1\u5BC6\u914D\u7F6E\u7F3A\u5C11 envFile \u5B57\u6BB5\uFF1A${configPath}`, { code: "CONFIG_ERROR" });
  }
  const envFile = path3.resolve(parsed.envFile.trim());
  if (isInside(pluginRoot, envFile)) {
    throw new McpToolError(
      `\u79C1\u5BC6 env \u6587\u4EF6\u5FC5\u987B\u4F4D\u4E8E\u63D2\u4EF6\u76EE\u5F55\u4E4B\u5916\uFF08\u5F53\u524D\u6307\u5411\u63D2\u4EF6\u76EE\u5F55\u5185\uFF09\uFF1A${envFile}`,
      { code: "CONFIG_ERROR" }
    );
  }
  const settings = parseEnvFile(await readBoundedText(envFile, MAX_ENV_FILE_BYTES, "\u79C1\u5BC6 env \u6587\u4EF6"));
  const key = firstNonEmpty(settings, API_KEY_ENV_CANDIDATES);
  if (!key || PLACEHOLDER_KEYS.includes(key)) {
    throw new McpToolError(
      `\u79C1\u5BC6 env \u6587\u4EF6\u672A\u8BBE\u7F6E API Key\uFF08${API_KEY_ENV_CANDIDATES.join(" \u6216 ")}\uFF09\uFF1A${envFile}`,
      { code: "CONFIG_ERROR" }
    );
  }
  return buildConfig({
    mode: settings.STEPAUDIO_MODE,
    baseUrl: settings.STEPAUDIO_BASE_URL,
    model: settings.STEPAUDIO_MODEL,
    apiKey: key,
    outputDir: settings.STEPAUDIO_OUTPUT_DIR,
    voice: settings.STEPAUDIO_VOICE,
    instruction: settings.STEPAUDIO_INSTRUCTION,
    responseFormat: settings.STEPAUDIO_RESPONSE_FORMAT
  }, resolveVoiceProfileDir(env));
}

// src/webui/dfsc-launch.js
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { pathToFileURL as pathToFileURL2 } from "node:url";
var protocol = "local-ticket-v1";
var opaque = /^[A-Za-z0-9_-]{43}$/u;
var secret = () => randomBytes(32).toString("base64url");
var ticketLifetime = 3e4;
var requestLifetime = 1e4;
var sessionLifetime = 8 * 60 * 60 * 1e3;
var clearExpired = (items, now) => {
  for (const [id, expires] of items) if (expires <= now) items.delete(id);
};
async function registerDfscLaunch(pluginRoot, port, host) {
  const reader = new ConfigurationReader(pathToFileURL2(pluginRoot));
  const identity = await reader.installation();
  const { instance, fingerprint: fingerprint2 } = identity;
  const stillInstalled = async () => {
    const current = await reader.installation();
    return current.instance === instance && current.fingerprint === fingerprint2;
  };
  if (identity.webui?.auth !== protocol || identity.webui.managedEntry !== "dist/webui-server.mjs" || host?.type !== "dfsc-webui-init" || host.instance !== instance || host.fingerprint !== fingerprint2 || typeof host.key !== "string" || !opaque.test(host.key)) throw new Error("Invalid DFSC WebUI launch");
  return createDfscLaunch(Buffer.from(host.key, "base64url"), instance, port, stillInstalled);
}
function createDfscLaunch(key, instance, port, stillInstalled, now = Date.now) {
  const tickets = /* @__PURE__ */ new Map(), sessions = /* @__PURE__ */ new Map(), requests = /* @__PURE__ */ new Map();
  const proof = (...fields) => createHmac("sha256", key).update(JSON.stringify(fields)).digest("base64url");
  return {
    async issue(input) {
      const { nonce, at, proof: signature } = input ?? {};
      const time = now();
      clearExpired(requests, time);
      if (typeof nonce !== "string" || !opaque.test(nonce) || !Number.isSafeInteger(at) || Math.abs(time - at) >= requestLifetime || typeof signature !== "string" || !opaque.test(signature) || requests.size >= 128 || requests.has(nonce) || !timingSafeEqual(Buffer.from(signature), Buffer.from(proof(protocol, "issue", instance, port, nonce, at))))
        return null;
      requests.set(nonce, at + requestLifetime);
      if (!await stillInstalled()) return null;
      clearExpired(tickets, now());
      if (tickets.size >= 64) return null;
      const ticket = secret();
      tickets.set(ticket, now() + ticketLifetime);
      return { ticket, proof: proof(protocol, "issued", nonce, ticket) };
    },
    async redeem(ticket) {
      const expires = tickets.get(ticket);
      tickets.delete(ticket);
      if (!expires || expires <= now() || !await stillInstalled()) return null;
      clearExpired(sessions, now());
      if (sessions.size >= 128) sessions.delete(sessions.keys().next().value);
      const session = secret();
      sessions.set(session, now() + sessionLifetime);
      return { session };
    },
    hasSession(session) {
      return (sessions.get(session) ?? 0) > now();
    }
  };
}

// src/tools/list-voices.js
var list_voices_exports = {};
__export(list_voices_exports, {
  definition: () => definition,
  handler: () => handler,
  listOfficialOffline: () => listOfficialOffline
});
import { promises as fs4 } from "node:fs";
import path4 from "node:path";

// src/tools/shared.js
function cleanParams(obj) {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== void 0 && v !== null));
}
function textResult(payload) {
  return { content: [{ type: "text", text: JSON.stringify(payload, null, 2) }] };
}

// src/tools/list-voices.js
async function loadLocalCatalog(pluginRoot) {
  const raw = await fs4.readFile(path4.join(pluginRoot, "data", "system-voices.json"), "utf8");
  const parsed = JSON.parse(raw);
  return parsed.voices.map((id) => ({
    id,
    name: parsed["voices-details"]?.[id]?.["voice-name"] ?? "",
    description: parsed["voices-details"]?.[id]?.["voice-description"] ?? "",
    scene: parsed["voices-details"]?.[id]?.recommended_scene ?? ""
  }));
}
async function listOfficialOffline(pluginRoot, profileDir) {
  return { source: "local-catalog", voices: await applyVoiceAliases(await loadLocalCatalog(pluginRoot), profileDir) };
}
async function listOfficial(client, pluginRoot, profileDir) {
  try {
    const result = await client.systemVoices("step-tts-2");
    const details = result["voices-details"] ?? {};
    return {
      source: "api",
      voices: await applyVoiceAliases(result.voices.map((id) => ({
        id,
        name: details[id]?.["voice-name"] ?? "",
        description: details[id]?.["voice-description"] ?? "",
        scene: details[id]?.recommended_scene ?? ""
      })), profileDir)
    };
  } catch {
    return listOfficialOffline(pluginRoot, profileDir);
  }
}
async function listCloned(client, { limit, order }, profileDir) {
  const result = await client.listClonedVoices({ limit, order });
  return { source: "api", voices: await applyVoiceAliases(result.data ?? [], profileDir) };
}
var definition = {
  name: "list_voices",
  description: "\u5217\u51FA\u53EF\u7528\u97F3\u8272\uFF1A\u5B98\u65B9\u97F3\u8272\uFF08\u542B\u540D\u79F0/\u63CF\u8FF0/\u63A8\u8350\u573A\u666F\uFF09\u548C\u5DF2\u590D\u523B\u97F3\u8272\u3002\u5DF2\u590D\u523B\u97F3\u8272\u4F1A\u5E26\u4E0A\u7528\u6237\u5728\u672C\u673A\u914D\u7F6E\u7684\u540D\u79F0\u3001\u63CF\u8FF0\u548C\u6807\u7B7E\uFF0C\u53EF\u76F4\u63A5\u7528\u4E8E text_to_speech\u3002\u5B98\u65B9\u97F3\u8272\u4F18\u5148\u8D70\u4E0A\u6E38\u63A5\u53E3\uFF0C\u4E0D\u53EF\u7528\u65F6\u56DE\u9000\u5230\u5185\u7F6E\u76EE\u5F55\u3002",
  inputSchema: {
    type: "object",
    properties: {
      scope: {
        type: "string",
        enum: ["official", "cloned", "all"],
        description: "official=\u4EC5\u5B98\u65B9\u97F3\u8272\uFF08\u9ED8\u8BA4\uFF09\uFF1Bcloned=\u4EC5\u5DF2\u590D\u523B\u97F3\u8272\uFF1Ball=\u4E24\u8005\u3002"
      },
      limit: { type: "integer", description: "\u5DF2\u590D\u523B\u97F3\u8272\u5206\u9875\u6570\u91CF\uFF0C1~100\uFF0C\u9ED8\u8BA4 20\u3002" },
      order: { type: "string", enum: ["asc", "desc"], description: "\u5DF2\u590D\u523B\u97F3\u8272\u6309\u521B\u5EFA\u65F6\u95F4\u6392\u5E8F\uFF0C\u9ED8\u8BA4 desc\u3002" }
    }
  }
};
async function handler(args, ctx) {
  const { client } = ctx;
  const scope = args.scope ?? "official";
  const page = cleanParams({ limit: args.limit, order: args.order });
  const pluginRoot = ctx.config.pluginRoot;
  const profileDir = ctx.config.profileDir;
  if (scope === "cloned") {
    return textResult({ cloned: await listCloned(client, page, profileDir) });
  }
  if (scope === "all") {
    const [official, cloned] = await Promise.all([
      listOfficial(client, pluginRoot, profileDir),
      listCloned(client, page, profileDir).catch((error) => ({ source: "error", error: error.message }))
    ]);
    return textResult({ official, cloned });
  }
  return textResult({ official: await listOfficial(client, pluginRoot, profileDir) });
}

// src/tools/text-to-speech.js
var text_to_speech_exports = {};
__export(text_to_speech_exports, {
  definition: () => definition2,
  handler: () => handler2
});
import { stat } from "node:fs/promises";

// src/lib/fs-utils.js
import { promises as fs5 } from "node:fs";
import path5 from "node:path";
var FORMAT_EXTENSIONS = {
  mp3: "mp3",
  wav: "wav",
  flac: "flac",
  opus: "opus",
  pcm: "pcm"
};
function defaultFileName(format) {
  const ext = FORMAT_EXTENSIONS[format] ?? "mp3";
  const stamp = (/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-");
  return `tts-${stamp}.${ext}`;
}
function resolveOutputPath(outputDir, outputPath, format) {
  const target = outputPath ? path5.resolve(outputPath) : path5.join(path5.resolve(outputDir), defaultFileName(format));
  return target;
}
function assertOutputOutsidePackage(filePath, pluginRoot, managed) {
  if (!managed) return filePath;
  const root = path5.resolve(pluginRoot);
  const target = path5.resolve(filePath);
  const relative = path5.relative(root, target);
  if (relative === "" || !relative.startsWith("..") && !path5.isAbsolute(relative)) {
    throw new McpToolError(
      `\u8F93\u51FA\u8DEF\u5F84\u4E0D\u80FD\u4F4D\u4E8E\u63D2\u4EF6\u5305\u5185\uFF08\u4F1A\u7834\u574F\u5B89\u88C5\u5B8C\u6574\u6027\u6821\u9A8C\uFF09\uFF1A${target}`,
      { code: "INVALID_ARGS" }
    );
  }
  return target;
}
async function ensureDirFor(filePath) {
  await fs5.mkdir(path5.dirname(filePath), { recursive: true });
}
async function writeBuffer(filePath, buffer) {
  await ensureDirFor(filePath);
  await fs5.writeFile(filePath, buffer);
  return filePath;
}

// src/lib/host-client/protocol.mjs
import { randomUUID as randomUUID2 } from "node:crypto";
var CAPABILITIES = Object.freeze(["model.text", "model.video", "model.asr", "model.tts", "model.image"]);
var LIMITS = Object.freeze({
  manifest: 65536,
  launch: 16384,
  request: 32 * 1024 * 1024,
  text: 2 * 1024 * 1024,
  response: 24 * 1024 * 1024,
  audio: 16 * 1024 * 1024,
  image: 10 * 1024 * 1024,
  lease: 30 * 60 * 1e3,
  provider: 18e4,
  confirmation: 6e4,
  queue: 3e4,
  perPluginConcurrency: 2,
  globalConcurrency: 8
});
var ERROR_CODES = Object.freeze([
  "HOST_UNAVAILABLE",
  "UNSUPPORTED_VERSION",
  "INVALID_REQUEST",
  "CAPABILITY_UNAVAILABLE",
  "AUTHORIZATION_REQUIRED",
  "DENIED",
  "STALE_CONTEXT",
  "CANCELLED",
  "TIMEOUT",
  "TOO_LARGE",
  "PROVIDER_FAILED",
  "BUSY",
  "CLOSED"
]);
var HostClientError = class extends Error {
  constructor(code) {
    const safe = ERROR_CODES.includes(code) ? code : "HOST_UNAVAILABLE";
    super(`dfsc-host:${safe}`);
    this.name = "HostClientError";
    this.code = safe;
  }
};
var newRequestId = () => randomUUID2();

// src/tools/text-to-speech.js
var RESPONSE_FORMATS2 = ["mp3", "wav", "flac", "opus", "pcm"];
var SAMPLE_RATES = [8e3, 16e3, 22050, 24e3, 48e3];
var INSTRUCTION_LIMITS = {
  "stepaudio-2.5-tts": 200,
  "stepaudio-3-tts": 500
};
var FOLLOW_FORMATS = { mp3: "audio/mpeg", wav: "audio/wav", pcm: "audio/pcm" };
var FOLLOW_IGNORED = ["model", "instruction", "speed", "volume", "sample_rate", "return_url"];
var HOST_ERROR_HINTS = {
  DENIED: "\u5BBF\u4E3B\u6388\u6743\u88AB\u62D2\u7EDD",
  STALE_CONTEXT: "\u5BBF\u4E3B\u4E0A\u4E0B\u6587\u5DF2\u5931\u6548\uFF0C\u8BF7\u91CD\u542F\u76F8\u5173\u4F1A\u8BDD",
  CAPABILITY_UNAVAILABLE: "\u5BBF\u4E3B TTS \u80FD\u529B\u5F53\u524D\u4E0D\u53EF\u7528",
  AUTHORIZATION_REQUIRED: "\u9700\u8981\u5BBF\u4E3B\u6388\u6743\u540E\u624D\u80FD\u5408\u6210",
  BUSY: "\u5BBF\u4E3B\u4EFB\u52A1\u5DF2\u6EE1\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5",
  TIMEOUT: "\u5BBF\u4E3B\u4EFB\u52A1\u8D85\u65F6",
  CANCELLED: "\u5408\u6210\u5DF2\u53D6\u6D88",
  TOO_LARGE: "\u97F3\u9891\u8D85\u51FA\u5BBF\u4E3B\u5927\u5C0F\u4E0A\u9650",
  PROVIDER_FAILED: "\u4E0A\u6E38\u5408\u6210\u5931\u8D25"
};
function hostError(error) {
  const code = error instanceof HostClientError ? error.code : "HOST_UNAVAILABLE";
  const hint = HOST_ERROR_HINTS[code];
  return new McpToolError(hint ? `\u5BBF\u4E3B TTS \u8C03\u7528\u5931\u8D25\uFF1A${hint}\uFF08${code}\uFF09` : `\u5BBF\u4E3B TTS \u8C03\u7528\u5931\u8D25\uFF1A${code}`, { code });
}
async function reportProgress(ctx, stage, message) {
  if (typeof ctx.onProgress !== "function") return;
  try {
    await ctx.onProgress({ stage, message });
  } catch {
  }
}
async function synthesizeViaHost(args, ctx) {
  const text = String(args.text ?? "");
  if (text.trim() === "") throw new McpToolError("text \u4E0D\u80FD\u4E3A\u7A7A", { code: "INVALID_ARGS" });
  if (text.length > 1e3) {
    throw new McpToolError(`text \u8D85\u957F\uFF1A${text.length} \u5B57\u7B26\uFF0C\u4E0A\u9650 1000`, { code: "INVALID_ARGS" });
  }
  const requestedVoice = String(args.voice ?? "").trim();
  if (requestedVoice === "") {
    throw new McpToolError("\u8DDF\u968F\u6A21\u5F0F\u4E0B\u8BF7\u6309\u6B21\u6307\u5B9A voice\uFF08\u97F3\u8272 ID \u6216\u672C\u5730\u522B\u540D\uFF1B\u53EF\u5728\u72EC\u7ACB\u6A21\u5F0F\u4E0B\u7528 list_voices \u67E5\u8BE2\uFF09", {
      code: "INVALID_ARGS"
    });
  }
  const resolvedVoice = await resolveVoiceReference(requestedVoice, ctx.config?.profileDir);
  const voice = resolvedVoice.id;
  const format = String(args.response_format ?? "mp3").toLowerCase();
  if (!Object.hasOwn(FOLLOW_FORMATS, format)) {
    throw new McpToolError(`\u8DDF\u968F\u6A21\u5F0F\u4EC5\u652F\u6301 mp3/wav/pcm\uFF0C\u5F53\u524D\u4E3A ${format}`, { code: "INVALID_ARGS" });
  }
  const ignored = FOLLOW_IGNORED.filter((key) => args[key] !== void 0);
  const host = ctx.host;
  let context;
  try {
    context = await host.context();
  } catch (error) {
    throw hostError(error);
  }
  const tts = context.capabilities.find((item) => item.id === "model.tts");
  if (!tts?.available) {
    throw hostError(new HostClientError(tts?.reason ?? "CAPABILITY_UNAVAILABLE"));
  }
  const filePath = assertOutputOutsidePackage(
    resolveOutputPath(host.dataDirectory, args.output_path, format),
    ctx.pluginRoot,
    true
  );
  let result;
  try {
    await reportProgress(ctx, "waiting", "\u6B63\u5728\u7B49\u5F85\u5BBF\u4E3B\u751F\u6210\u97F3\u9891\u2026");
    result = await host.invoke({
      requestId: newRequestId(),
      revision: context.revision,
      capability: "model.tts",
      input: { text, voice, format }
    });
  } catch (error) {
    throw hostError(error);
  }
  await reportProgress(ctx, "received", "\u97F3\u9891\u5DF2\u751F\u6210\uFF0C\u6B63\u5728\u51C6\u5907\u4FDD\u5B58\u2026");
  const buffer = Buffer.from(result.data, "base64");
  await reportProgress(ctx, "saving", "\u6B63\u5728\u4FDD\u5B58\u97F3\u9891\u6587\u4EF6\u2026");
  await writeBuffer(filePath, buffer);
  const { size } = await stat(filePath);
  return textResult({
    kind: "file",
    file: filePath,
    bytes: size,
    response_format: format,
    mime_type: result.mimeType,
    voice,
    voice_name: resolvedVoice.name || void 0,
    model: tts.model,
    channel: tts.channel,
    region: tts.region,
    mode: "follow",
    ...ignored.length > 0 ? { follow_ignored: ignored } : {}
  });
}
var definition2 = {
  name: "text_to_speech",
  description: "\u628A\u6587\u672C\u5408\u6210\u4E3A\u8BED\u97F3\u97F3\u9891\uFF08\u9636\u8DC3 StepAudio TTS\uFF09\u3002\u652F\u6301\u5168\u5C40\u8BED\u5883 instruction \u5B9A\u8C03\u3001\u62EC\u53F7\u5185\u8054\u6307\u4EE4\u3001\u8BED\u901F/\u97F3\u91CF/\u91C7\u6837\u7387\u63A7\u5236\u3002\u97F3\u9891\u5199\u5165\u6587\u4EF6\u5E76\u8FD4\u56DE\u7EDD\u5BF9\u8DEF\u5F84\u3002\u5BBF\u4E3B\u8DDF\u968F\u6A21\u5F0F\u4E0B\u4EC5\u4F7F\u7528 text/voice/response_format\uFF08mp3/wav/pcm\uFF09\uFF0C\u97F3\u9891\u5199\u5165\u5BBF\u4E3B\u6570\u636E\u76EE\u5F55\uFF0C\u9996\u6B21\u5408\u6210\u9700\u5BBF\u4E3B\u6388\u6743\u3002",
  inputSchema: {
    type: "object",
    properties: {
      text: { type: "string", description: "\u8981\u5408\u6210\u7684\u6587\u672C\uFF0C\u6700\u5927 1000 \u5B57\u7B26\u3002\u62EC\u53F7 () \u5185\u5185\u5BB9\u4F5C\u4E3A\u6307\u4EE4\u5904\u7406\u3001\u4E0D\u53D1\u97F3\u3002" },
      voice: { type: "string", description: "\u97F3\u8272 ID \u6216\u672C\u5730\u522B\u540D\uFF08\u4F8B\u5982\u201C\u5C0F\u5CAB\u6700\u7EC8\u7248\u201D\uFF09\uFF1B\u53EF\u7528 list_voices \u67E5\u8BE2\u3002\u7F3A\u7701\u65F6\u4F7F\u7528\u914D\u7F6E\u4E2D\u7684\u9ED8\u8BA4\u97F3\u8272\u3002" },
      model: { type: "string", description: "\u6A21\u578B\uFF0C\u5982 stepaudio-2.5-tts / stepaudio-3-tts / step-tts-2 / step-tts-mini\uFF1B\u7F3A\u7701\u7528\u914D\u7F6E\u503C\u3002" },
      instruction: { type: "string", description: "\u5168\u5C40\u81EA\u7136\u8BED\u8A00\u6307\u5BFC\uFF08\u60C5\u7EEA\u57FA\u8C03\u3001\u4EBA\u8BBE\uFF09\uFF0Cstepaudio-2.5-tts \u4E0A\u9650 200 \u5B57\u7B26\uFF1B\u7F3A\u7701\u7528\u914D\u7F6E\u503C\u3002" },
      response_format: { type: "string", enum: RESPONSE_FORMATS2, description: "\u97F3\u9891\u683C\u5F0F\uFF0C\u7F3A\u7701\u7528\u914D\u7F6E\u503C\uFF08\u9ED8\u8BA4 mp3\uFF09\u3002" },
      speed: { type: "number", description: "\u8BED\u901F 0.5~2\uFF0C\u9ED8\u8BA4 1.0\u3002" },
      volume: { type: "number", description: "\u97F3\u91CF 0.1~2.0\uFF0C\u9ED8\u8BA4 1.0\u3002" },
      sample_rate: { type: "integer", enum: SAMPLE_RATES, description: "\u91C7\u6837\u7387\uFF0C\u9ED8\u8BA4 24000\u3002" },
      output_path: { type: "string", description: "\u8F93\u51FA\u6587\u4EF6\u8DEF\u5F84\uFF08\u7EDD\u5BF9\u6216\u76F8\u5BF9\uFF09\uFF1B\u7F3A\u7701\u5199\u5165\u63D2\u4EF6 output \u76EE\u5F55\u3002" },
      return_url: { type: "boolean", description: "true \u65F6\u4E0D\u843D\u76D8\uFF0C\u8FD4\u56DE\u4E0A\u6E38\u6587\u4EF6 URL\uFF0812 \u5C0F\u65F6\u6709\u6548\uFF09\u4E0E\u5B57\u5E55\uFF08\u5982\u6709\uFF09\u3002" }
    },
    required: ["text"]
  }
};
async function handler2(args, ctx) {
  if (ctx.follow) return synthesizeViaHost(args, ctx);
  const { client, config } = ctx;
  const text = String(args.text ?? "");
  if (text.trim() === "") throw new McpToolError("text \u4E0D\u80FD\u4E3A\u7A7A", { code: "INVALID_ARGS" });
  if (text.length > 1e3) {
    throw new McpToolError(`text \u8D85\u957F\uFF1A${text.length} \u5B57\u7B26\uFF0C\u4E0A\u9650 1000`, { code: "INVALID_ARGS" });
  }
  const requestedVoice = (String(args.voice ?? "").trim() || config.voice || "").trim();
  if (requestedVoice === "") {
    throw new McpToolError("voice \u4E0D\u80FD\u4E3A\u7A7A\uFF1A\u8BF7\u6309\u6B21\u6307\u5B9A\u97F3\u8272 ID \u6216\u672C\u5730\u522B\u540D\uFF0C\u6216\u5728\u914D\u7F6E\u4E2D\u8BBE\u7F6E\u9ED8\u8BA4\u97F3\u8272", { code: "INVALID_ARGS" });
  }
  const resolvedVoice = await resolveVoiceReference(requestedVoice, ctx.config?.profileDir);
  const voice = resolvedVoice.id;
  const model = args.model ?? config.model;
  const instruction = args.instruction ?? config.instruction;
  if (instruction !== void 0 && instruction !== "") {
    const limit = INSTRUCTION_LIMITS[model];
    if (limit !== void 0 && instruction.length > limit) {
      throw new McpToolError(`instruction \u8D85\u957F\uFF1A${instruction.length} \u5B57\u7B26\uFF0C\u6A21\u578B ${model} \u4E0A\u9650 ${limit}`, {
        code: "INVALID_ARGS"
      });
    }
  }
  const responseFormat = (args.response_format ?? config.responseFormat ?? "mp3").toLowerCase();
  const returnUrl = args.return_url === true;
  const params = cleanParams({
    model,
    voice,
    input: text,
    instruction,
    response_format: responseFormat,
    speed: args.speed,
    volume: args.volume,
    sample_rate: args.sample_rate,
    return_url: returnUrl
  });
  const filePath = assertOutputOutsidePackage(
    resolveOutputPath(config.outputDir, args.output_path, responseFormat),
    config.pluginRoot,
    config.managed
  );
  await reportProgress(ctx, "waiting", "\u6B63\u5728\u7B49\u5F85 StepAudio \u751F\u6210\u97F3\u9891\u2026");
  const result = await client.createSpeech(params);
  await reportProgress(ctx, "received", "\u97F3\u9891\u5DF2\u751F\u6210\uFF0C\u6B63\u5728\u51C6\u5907\u4FDD\u5B58\u2026");
  if (result.kind === "url") {
    return textResult({
      kind: "url",
      url: result.url,
      model,
      voice,
      response_format: responseFormat,
      subtitles: result.subtitles
    });
  }
  await reportProgress(ctx, "saving", "\u6B63\u5728\u4FDD\u5B58\u97F3\u9891\u6587\u4EF6\u2026");
  await writeBuffer(filePath, result.buffer);
  const { size } = await stat(filePath);
  return textResult({
    kind: "file",
    file: filePath,
    bytes: size,
    response_format: responseFormat,
    model,
    voice,
    voice_name: resolvedVoice.name || void 0
  });
}

// src/webui/settings-store.js
import { randomBytes as randomBytes2 } from "node:crypto";
import { constants as fsConstants, promises as fs6 } from "node:fs";
import path6 from "node:path";
var MODES2 = ["stepplan", "openapi"];
var FORMATS = ["mp3", "wav", "flac", "opus", "pcm"];
var MODELS = ["stepaudio-2.5-tts", "stepaudio-3-tts", "step-tts-2", "step-tts-mini"];
var MAX_ENV_BYTES = 128 * 1024;
function resolveProfileDir(explicit, env = process.env) {
  return explicit ? path6.resolve(explicit) : resolveVoiceProfileDir(env);
}
function profilePaths(profileDir) {
  const root = path6.resolve(profileDir);
  return {
    root,
    envFile: path6.join(root, "provider.env"),
    configFile: path6.join(root, "stepaudio", "config.json"),
    tokenFile: path6.join(root, "webui-token.txt"),
    audioDir: path6.join(root, "audio")
  };
}
function clean(value, maximum = 4096) {
  if (value === void 0 || value === null) return "";
  if (typeof value !== "string" || value.length > maximum || /[\u0000-\u001f\u007f]/u.test(value)) {
    throw new McpToolError("\u8BBE\u7F6E\u503C\u683C\u5F0F\u4E0D\u6B63\u786E\u3002", { code: "INVALID_SETTINGS" });
  }
  return value.trim();
}
function normalizeSettings(input, previous = {}) {
  const mode = clean(input.mode, 32) || previous.mode || "stepplan";
  if (!MODES2.includes(mode)) throw new McpToolError("\u8BF7\u9009\u62E9\u6709\u6548\u7684\u540E\u7AEF\u6A21\u5F0F\u3002", { code: "INVALID_SETTINGS" });
  const baseUrl = clean(input.baseUrl ?? input.base_url, 512) || previous.baseUrl || "";
  if (baseUrl && !/^https?:\/\//i.test(baseUrl)) throw new McpToolError("\u63A5\u53E3\u5730\u5740\u5FC5\u987B\u4EE5 http:// \u6216 https:// \u5F00\u5934\u3002", { code: "INVALID_SETTINGS" });
  const model = clean(input.model, 160) || previous.model || "stepaudio-2.5-tts";
  if (!MODELS.includes(model)) throw new McpToolError("\u8BF7\u9009\u62E9\u53D7\u652F\u6301\u7684 StepAudio \u6A21\u578B\u3002", { code: "INVALID_SETTINGS" });
  const responseFormat = (clean(input.responseFormat ?? input.response_format, 16) || previous.responseFormat || "mp3").toLowerCase();
  if (!FORMATS.includes(responseFormat)) throw new McpToolError("\u8BF7\u9009\u62E9\u6709\u6548\u7684\u8F93\u51FA\u683C\u5F0F\u3002", { code: "INVALID_SETTINGS" });
  const apiKey = clean(input.apiKey, 4096) || previous.apiKey || "";
  if (!apiKey) throw new McpToolError("\u9996\u6B21\u914D\u7F6E\u9700\u8981\u586B\u5199 API Key\u3002", { code: "INVALID_SETTINGS" });
  return {
    mode,
    baseUrl,
    model,
    apiKey,
    outputDir: clean(input.outputDir ?? input.output_dir, 4096) || previous.outputDir || "",
    voice: clean(input.voice, 160) || previous.voice || "",
    instruction: clean(input.instruction, 500) || previous.instruction || "",
    responseFormat
  };
}
function envLine(key, value) {
  return value ? `${key}='${value}'` : `${key}=`;
}
async function atomicWrite2(file, content, mode = 384) {
  await fs6.mkdir(path6.dirname(file), { recursive: true, mode: 448 });
  const temporary = `${file}.${process.pid}.${randomBytes2(6).toString("hex")}.tmp`;
  try {
    await fs6.writeFile(temporary, content, { flag: "wx", mode });
    await fs6.rename(temporary, file);
  } finally {
    await fs6.rm(temporary, { force: true }).catch(() => void 0);
  }
}
async function readPrivateSettings(profileDir) {
  const files = profilePaths(profileDir);
  let values = {};
  try {
    const info = await fs6.stat(files.envFile);
    if (!info.isFile() || info.size > MAX_ENV_BYTES) return { configured: false, values: {} };
    values = parseEnvFile(await fs6.readFile(files.envFile, "utf8"));
  } catch {
    return { configured: false, values: {} };
  }
  const apiKey = values.STEP_API_KEY || values.STEPFUN_API_KEY || values.DFSC_STEP_PLAN_API_KEY || "";
  return {
    configured: Boolean(apiKey),
    apiKey,
    values: {
      mode: values.STEPAUDIO_MODE || "stepplan",
      baseUrl: values.STEPAUDIO_BASE_URL || "",
      model: values.STEPAUDIO_MODEL || "stepaudio-2.5-tts",
      outputDir: values.STEPAUDIO_OUTPUT_DIR || "",
      voice: values.STEPAUDIO_VOICE || "",
      instruction: values.STEPAUDIO_INSTRUCTION || "",
      responseFormat: values.STEPAUDIO_RESPONSE_FORMAT || "mp3"
    }
  };
}
async function savePrivateSettings(profileDir, input) {
  const files = profilePaths(profileDir);
  const previous = await readPrivateSettings(profileDir);
  const settings = normalizeSettings(input, { ...previous.values, apiKey: previous.apiKey || "" });
  const content = [
    "# StepAudio private settings. Never commit this file.",
    envLine("STEPAUDIO_MODE", settings.mode),
    envLine("STEPAUDIO_BASE_URL", settings.baseUrl),
    envLine("STEPAUDIO_MODEL", settings.model),
    envLine("STEP_API_KEY", settings.apiKey),
    envLine("STEPAUDIO_OUTPUT_DIR", settings.outputDir),
    envLine("STEPAUDIO_VOICE", settings.voice),
    envLine("STEPAUDIO_INSTRUCTION", settings.instruction),
    envLine("STEPAUDIO_RESPONSE_FORMAT", settings.responseFormat),
    ""
  ].join("\n");
  if (Buffer.byteLength(content) > MAX_ENV_BYTES) throw new McpToolError("\u8BBE\u7F6E\u5185\u5BB9\u8D85\u8FC7\u5927\u5C0F\u4E0A\u9650\u3002", { code: "INVALID_SETTINGS" });
  await atomicWrite2(files.envFile, content);
  await atomicWrite2(files.configFile, `${JSON.stringify({ schemaVersion: 1, mode: "independent", envFile: files.envFile }, null, 2)}
`);
  return readPrivateSettings(profileDir);
}
async function loadOrCreateToken(profileDir) {
  const file = profilePaths(profileDir).tokenFile;
  try {
    const info = await fs6.stat(file);
    if (info.isFile() && info.size > 0 && info.size <= 256) {
      const token2 = (await fs6.readFile(file, "utf8")).trim();
      if (/^[A-Za-z0-9_-]{32,128}$/u.test(token2)) return token2;
    }
  } catch {
  }
  const token = randomBytes2(32).toString("base64url");
  await atomicWrite2(file, `${token}
`);
  return token;
}
async function prepareProfile(profileDir) {
  const files = profilePaths(profileDir);
  await fs6.mkdir(files.audioDir, { recursive: true, mode: 448 });
  await fs6.access(files.root, fsConstants.R_OK | fsConstants.W_OK).catch(() => {
    throw new McpToolError("WebUI \u914D\u7F6E\u76EE\u5F55\u4E0D\u53EF\u8BFB\u5199\uFF0C\u8BF7\u901A\u8FC7 --profile \u6307\u5B9A\u5176\u4ED6\u76EE\u5F55\u3002", { code: "CONFIG_ERROR" });
  });
  return files;
}

// src/webui/server.js
var MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".flac": "audio/flac",
  ".opus": "audio/opus",
  ".pcm": "audio/pcm"
};
var MAX_BODY = 64 * 1024;
var STATIC_ASSETS = /* @__PURE__ */ new Set(["index.html", "app.js", "host-voices.js", "style.css", "icon.png", "texture.svg", "hero-visual.svg"]);
var ROOT_MARKERS = [["package.json", "name"], ["step.plugin.json", "id"]];
var hostVoiceId = (value) => typeof value === "string" && /^[\w.-]{1,128}$/u.test(value);
async function hostVoiceSettings(directory, body) {
  const file = path7.join(directory, "preferred-voice.json");
  if (body.action === "read" && Array.isArray(body.ids) && body.ids.length <= 100 && body.ids.every(hostVoiceId)) {
    const voices = await applyVoiceAliases(body.ids.map((id) => ({ id })), directory);
    const preferred = await fs7.readFile(file, "utf8").then((text) => JSON.parse(text).id, (error) => {
      if (error.code !== "ENOENT") throw error;
    });
    return { voices: voices.filter((voice) => voice.alias_name), preferred: body.ids.includes(preferred) ? preferred : "" };
  }
  if (hostVoiceId(body.voiceId)) {
    if (body.action === "select") {
      await atomicWrite(file, { id: body.voiceId });
      return {};
    }
    if (body.action === "rename") return setVoiceMetadata(body.voiceId, body, directory);
    if (body.action === "reset") return { removed: await removeVoiceAlias(body.voiceId, directory) };
  }
  throw new McpToolError("\u65E0\u6548\u7684\u672C\u5730\u97F3\u8272\u8BBE\u7F6E\u3002", { code: "INVALID_ARGS" });
}
async function findPluginRoot(start) {
  let current = path7.resolve(start);
  while (true) {
    for (const [file, key] of ROOT_MARKERS) {
      try {
        const manifest = JSON.parse(await fs7.readFile(path7.join(current, file), "utf8"));
        if (manifest?.[key] === "dfsc-stepaudio") return current;
      } catch {
      }
    }
    const parent = path7.dirname(current);
    if (parent === current) throw new McpToolError("\u65E0\u6CD5\u5B9A\u4F4D StepAudio \u63D2\u4EF6\u76EE\u5F55\u3002", { code: "CONFIG_ERROR" });
    current = parent;
  }
}
function json(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  res.end(body);
}
function errorValue(error) {
  if (error instanceof McpToolError) return { code: error.code, message: error.message };
  return { code: "WEBUI_ERROR", message: "\u64CD\u4F5C\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5\u672C\u5730\u914D\u7F6E\u548C\u670D\u52A1\u72B6\u6001\u3002" };
}
async function readJson(req) {
  if (req.headers["content-type"] !== "application/json") throw new McpToolError("\u8BF7\u53D1\u9001 JSON \u8BF7\u6C42\u3002", { code: "INVALID_REQUEST" });
  if (Number(req.headers["content-length"]) > MAX_BODY) throw new McpToolError("\u8BF7\u6C42\u5185\u5BB9\u8FC7\u5927\u3002", { code: "INVALID_REQUEST" });
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total <= MAX_BODY) chunks.push(chunk);
  }
  if (total > MAX_BODY) throw new McpToolError("\u8BF7\u6C42\u5185\u5BB9\u8FC7\u5927\u3002", { code: "INVALID_REQUEST" });
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new McpToolError("\u8BF7\u6C42\u4E0D\u662F\u5408\u6CD5 JSON\u3002", { code: "INVALID_REQUEST" });
  }
}
function parseToolResult(result) {
  if (result?.isError) throw new McpToolError(result.content?.[0]?.text ?? "\u5DE5\u5177\u8C03\u7528\u5931\u8D25\u3002", { code: "TOOL_ERROR" });
  try {
    return JSON.parse(result.content[0].text);
  } catch {
    throw new McpToolError("\u5DE5\u5177\u8FD4\u56DE\u4E86\u65E0\u6CD5\u89E3\u6790\u7684\u6570\u636E\u3002", { code: "TOOL_ERROR" });
  }
}
async function createWebUiServer(options = {}) {
  const pluginRoot = options.pluginRoot ?? await findPluginRoot(path7.dirname(fileURLToPath3(import.meta.url)));
  const profileDir = resolveProfileDir(options.profileDir, options.env ?? process.env);
  const files = await prepareProfile(profileDir);
  const token = options.managedLaunch ? void 0 : options.token ?? await loadOrCreateToken(profileDir);
  const managed = options.managed ?? isManagedInstall(pluginRoot);
  const configLoader = options.configLoader ?? (() => loadConfig({ ...options.env ?? process.env, STEPAUDIO_PROFILE_DIR: profileDir }, { pluginRoot }));
  const clientFactory = options.clientFactory ?? ((config2) => new StepAudioClient(config2));
  const handlers = options.handlers ?? { textToSpeech: text_to_speech_exports, listVoices: list_voices_exports };
  const audio = /* @__PURE__ */ new Map();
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
        authRequired: token !== "",
        profileDir,
        error: configError,
        defaults: { mode: "stepplan", baseUrl: "", model: "stepaudio-2.5-tts", outputDir: "", voice: "", instruction: "", responseFormat: "mp3" },
        capabilities: { synthesis: false, voiceList: true, accountVoices: false }
      };
    }
    return {
      configured: true,
      managed,
      authRequired: token !== "",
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
      notice: managed ? "WebUI \u4F7F\u7528 DFSC \u4FDD\u5B58\u7684\u72EC\u7ACB\u914D\u7F6E\uFF1BBroker \u8DDF\u968F\u6A21\u5F0F\u8BF7\u5728 DFSC \u5BF9\u8BDD\u4E2D\u4F7F\u7528\u3002" : ""
    };
  };
  const context = async () => {
    if (options.sharedSettings) await reloadConfig();
    if (configError || !config || !client) throw new McpToolError(configError || "WebUI \u5C1A\u672A\u914D\u7F6E\u3002", { code: "CONFIG_ERROR" });
    if (managed && config.reader && !options.sharedSettings) {
      const snapshot = await config.reader.current().catch(() => null);
      if (snapshot?.revision !== config.revision) throw new McpToolError("\u914D\u7F6E\u5DF2\u5728\u63D2\u4EF6\u4E2D\u5FC3\u53D8\u66F4\uFF0C\u8BF7\u91CD\u542F WebUI\u3002", { code: "STALE_CONFIG" });
    }
    return { client, config, pluginRoot };
  };
  const voiceCatalog = async (scope) => {
    if (!["official", "cloned", "all"].includes(scope))
      throw new McpToolError("\u672A\u77E5\u7684\u97F3\u8272\u8303\u56F4\u3002", { code: "INVALID_ARGS" });
    let ctx;
    try {
      ctx = await context();
    } catch (error) {
      if (!(error instanceof McpToolError) || !["CONFIG_ERROR", "STALE_CONFIG"].includes(error.code)) throw error;
      return {
        ...scope !== "cloned" ? { official: await listOfficialOffline(pluginRoot, profileDir) } : {},
        ...scope !== "official" ? { cloned: { source: error.code === "STALE_CONFIG" ? "stale-config" : "not-configured", voices: [] } } : {}
      };
    }
    const unavailable = () => ({ source: "error", voices: [] });
    try {
      const result = parseToolResult(await handlers.listVoices.handler({ scope }, ctx));
      if (result.cloned?.source === "error") result.cloned = unavailable();
      return result;
    } catch (error) {
      if (scope === "official") throw error;
      return {
        cloned: unavailable(),
        ...scope === "all" ? { official: await listOfficialOffline(pluginRoot, profileDir) } : {}
      };
    }
  };
  const hasSharedSettings = (req) => managed && options.sharedSettings && launch?.hasSession(req.headers["x-stepaudio-token"]) === true;
  const authenticated = (req) => {
    if (token === "") return true;
    const header = req.headers["x-stepaudio-token"];
    const query = new URL(req.url ?? "/", "http://127.0.0.1").searchParams.get("token");
    const supplied = typeof header === "string" ? header : query;
    return typeof supplied === "string" && (supplied === token || launch?.hasSession(supplied) === true);
  };
  const sameOrigin = (req, res) => {
    const host = req.headers.host;
    const origin = req.headers.origin;
    if (host !== `127.0.0.1:${actualPort}` || origin !== void 0 && origin !== `http://127.0.0.1:${actualPort}` || req.headers["sec-fetch-site"] === "cross-site") {
      json(res, 403, { error: { code: "ORIGIN_REJECTED", message: "\u4EC5\u5141\u8BB8\u4ECE\u672C\u673A WebUI \u5730\u5740\u8BBF\u95EE\u3002" } });
      return false;
    }
    return true;
  };
  const serveStatic = async (req, res) => {
    const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    const name = pathname === "/" ? "index.html" : pathname === "/icon.png" ? "icon.png" : pathname.slice(1);
    if (!STATIC_ASSETS.has(name)) {
      json(res, 404, { error: { code: "NOT_FOUND", message: "\u9875\u9762\u4E0D\u5B58\u5728\u3002" } });
      return;
    }
    const file = name === "icon.png" ? path7.join(pluginRoot, "icon.png") : path7.join(pluginRoot, "webui", name);
    try {
      const data = await fs7.readFile(file);
      res.writeHead(200, {
        "Content-Type": MIME[path7.extname(name)] ?? "application/octet-stream",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer"
      });
      res.end(data);
    } catch {
      json(res, 404, { error: { code: "NOT_FOUND", message: "\u9875\u9762\u8D44\u6E90\u4E0D\u5B58\u5728\u3002" } });
    }
  };
  const synthesize = async (args, preview, onProgress) => {
    const ctx = { ...await context(), ...onProgress ? { onProgress } : {} };
    const format = String(args.response_format ?? ctx.config.responseFormat ?? "mp3").toLowerCase();
    if (!Object.hasOwn(MIME, `.${format}`)) throw new McpToolError("\u4E0D\u652F\u6301\u7684\u8F93\u51FA\u683C\u5F0F\u3002", { code: "INVALID_ARGS" });
    const id = randomUUID3();
    const file = path7.join(files.audioDir, `${id}.${format}`);
    const payload = parseToolResult(await handlers.textToSpeech.handler({
      ...args,
      output_path: file,
      return_url: false,
      ...preview ? { text: String(args.text ?? "\u4F60\u597D\uFF0C\u8FD9\u91CC\u662F StepAudio \u8BED\u97F3\u5DE5\u4F5C\u53F0\u3002").slice(0, 1e3) } : {}
    }, ctx));
    if (payload.kind !== "file") throw new McpToolError("\u5408\u6210\u672A\u8FD4\u56DE\u97F3\u9891\u6587\u4EF6\u3002", { code: "UPSTREAM_BAD_RESPONSE" });
    const grant = randomBytes3(32).toString("base64url");
    audio.set(id, { file, format, grant });
    if (audio.size > 50) {
      const [oldestId, oldest] = audio.entries().next().value;
      audio.delete(oldestId);
      await fs7.rm(oldest.file, { force: true }).catch(() => void 0);
    }
    return { ...payload, id, audioUrl: `/api/audio/${id}?play=${grant}` };
  };
  const server = createServer({ requestTimeout: 3e4, headersTimeout: 1e4 }, (req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const { pathname } = url;
      if (!sameOrigin(req, res)) return;
      if (req.method === "GET" && (pathname === "/" || STATIC_ASSETS.has(pathname.slice(1)))) return serveStatic(req, res);
      if (req.method === "POST" && pathname.startsWith("/.well-known/dfsc-webui/")) {
        let value;
        if (launch && pathname === "/.well-known/dfsc-webui/issue" && !req.headers.origin && !req.headers["sec-fetch-site"])
          value = await launch.issue(await readJson(req));
        if (launch && pathname === "/.well-known/dfsc-webui/redeem" && req.headers.origin === `http://127.0.0.1:${actualPort}`)
          value = await launch.redeem((await readJson(req)).ticket);
        return value ? json(res, 200, value) : json(res, 401, { error: { code: "LAUNCH_REJECTED" } });
      }
      const isAudio = req.method === "GET" && pathname.startsWith("/api/audio/");
      const grant = isAudio ? audio.get(pathname.slice("/api/audio/".length))?.grant : void 0;
      if (!(grant && grant === url.searchParams.get("play")) && !authenticated(req))
        return json(res, 401, { error: { code: "UNAUTHORIZED", message: "\u7F3A\u5C11\u6216\u65E0\u6548\u7684 WebUI token\u3002" } });
      if (req.method === "GET" && pathname === "/api/status") {
        if (hasSharedSettings(req)) await reloadConfig();
        return json(res, 200, { ...status(), sharedSettings: Boolean(hasSharedSettings(req)) });
      }
      if (req.method === "GET" && pathname === "/api/settings" && hasSharedSettings(req))
        return json(res, 200, await options.sharedSettings());
      if (req.method === "GET" && pathname === "/api/voices") {
        return json(res, 200, await voiceCatalog(url.searchParams.get("scope") ?? "all"));
      }
      if (req.method === "POST" && pathname === "/api/host-voice-settings") {
        if (!launch?.hasSession(req.headers["x-stepaudio-token"]) || req.headers.origin !== `http://127.0.0.1:${actualPort}`)
          throw new McpToolError("\u8BF7\u4ECE DFSC \u6253\u5F00\u97F3\u8272\u5DE5\u4F5C\u53F0\u3002", { code: "READ_ONLY_SETTINGS" });
        const body = await readJson(req);
        if (typeof body?.scope !== "string" || !/^[a-f0-9]{64}$/u.test(body.scope))
          throw new McpToolError("\u65E0\u6548\u7684\u97F3\u8272\u8D26\u6237\u8303\u56F4\u3002", { code: "INVALID_ARGS" });
        const operation = hostVoiceWrites.then(() => hostVoiceSettings(path7.join(profileDir, "host-voices", body.scope), body));
        hostVoiceWrites = operation.then(() => {
        }, () => {
        });
        return json(res, 200, await operation);
      }
      if (req.method === "POST" && pathname === "/api/voice-alias") {
        const body = await readJson(req);
        const metadata = await setVoiceMetadata(body.voiceId, {
          name: body.name,
          description: body.description,
          tags: body.tags
        }, profileDir);
        return json(res, 200, { voiceId: body.voiceId, ...metadata });
      }
      if (req.method === "DELETE" && pathname.startsWith("/api/voice-alias/")) {
        const voiceId = decodeURIComponent(pathname.slice("/api/voice-alias/".length));
        const removed = await removeVoiceAlias(voiceId, profileDir);
        return json(res, 200, { voiceId, removed });
      }
      if (req.method === "POST" && pathname === "/api/preview") {
        const body = await readJson(req);
        return json(res, 200, await synthesize(body, true));
      }
      if (req.method === "POST" && pathname === "/api/synthesize/stream") {
        const body = await readJson(req);
        const startedAt = Date.now();
        res.writeHead(200, {
          "Content-Type": "application/x-ndjson; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          "X-Accel-Buffering": "no"
        });
        res.flushHeaders();
        const send = (event) => {
          if (!res.destroyed && !res.writableEnded) res.write(`${JSON.stringify({ ...event, elapsedMs: Date.now() - startedAt })}
`);
        };
        send({ type: "progress", stage: "submitting", message: "\u6B63\u5728\u63D0\u4EA4\u5408\u6210\u8BF7\u6C42\u2026" });
        try {
          const result = await synthesize(body, false, (progress) => send({ type: "progress", ...progress }));
          send({ type: "done", result });
        } catch (error) {
          send({ type: "error", error: errorValue(error) });
        } finally {
          if (!res.writableEnded) res.end();
        }
        return;
      }
      if (req.method === "POST" && pathname === "/api/synthesize") {
        const body = await readJson(req);
        return json(res, 200, await synthesize(body, false));
      }
      if (req.method === "POST" && pathname === "/api/settings") {
        if (managed) {
          if (!hasSharedSettings(req) || req.headers.origin !== `http://127.0.0.1:${actualPort}`)
            throw new McpToolError("\u8BF7\u4ECE DFSC \u6253\u5F00 WebUI \u540E\u7F16\u8F91\u914D\u7F6E\u3002", { code: "READ_ONLY_SETTINGS" });
          const settings = await options.sharedSettings(await readJson(req));
          await reloadConfig();
          return json(res, 200, settings);
        }
        const body = await readJson(req);
        await savePrivateSettings(profileDir, body);
        await reloadConfig();
        return json(res, 200, status());
      }
      if (req.method === "GET" && pathname.startsWith("/api/audio/")) {
        const id = pathname.slice("/api/audio/".length);
        const item = audio.get(id);
        if (!item) throw new McpToolError("\u97F3\u9891\u4E0D\u5B58\u5728\u6216\u5DF2\u8FC7\u671F\u3002", { code: "NOT_FOUND" });
        const info = await fs7.stat(item.file);
        const baseHeaders = {
          "Content-Type": MIME[`.${item.format}`],
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          "Accept-Ranges": "bytes"
        };
        const range = req.headers.range;
        if (range) {
          const match = /^bytes=(\d*)-(\d*)$/.exec(range);
          if (!match || !match[1] && !match[2]) {
            res.writeHead(416, { ...baseHeaders, "Content-Range": `bytes */${info.size}` });
            res.end();
            return;
          }
          const start = match[1] ? Number(match[1]) : Math.max(0, info.size - Number(match[2]));
          const end = match[1] && match[2] ? Math.min(Number(match[2]), info.size - 1) : info.size - 1;
          if (start >= info.size || start > end) {
            res.writeHead(416, { ...baseHeaders, "Content-Range": `bytes */${info.size}` });
            res.end();
            return;
          }
          res.writeHead(206, {
            ...baseHeaders,
            "Content-Length": end - start + 1,
            "Content-Range": `bytes ${start}-${end}/${info.size}`
          });
          createReadStream(item.file, { start, end }).pipe(res);
          return;
        }
        res.writeHead(200, { ...baseHeaders, "Content-Length": info.size });
        createReadStream(item.file).pipe(res);
        return;
      }
      json(res, 404, { error: { code: "NOT_FOUND", message: "\u63A5\u53E3\u4E0D\u5B58\u5728\u3002" } });
    })().catch((error) => {
      if (!res.headersSent) json(res, error instanceof McpToolError && ["READ_ONLY_SETTINGS", "SETTINGS_CONFLICT", "SETTINGS_BUSY"].includes(error.code) ? 409 : 400, { error: errorValue(error) });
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
      await new Promise((resolve2, reject) => {
        server.once("error", reject);
        server.listen(port, "127.0.0.1", () => {
          server.off("error", reject);
          resolve2();
        });
      });
      actualPort = server.address().port;
      if (options.managedLaunch) {
        try {
          launch = await registerDfscLaunch(pluginRoot, actualPort, options.managedLaunch);
        } catch (error) {
          await this.close();
          throw error;
        }
      }
      const address = `http://127.0.0.1:${actualPort}/`;
      return token === void 0 ? address : `${address}?token=${encodeURIComponent(token)}`;
    },
    close() {
      return new Promise((resolve2) => server.close(resolve2));
    }
  };
}

// src/webui/managed-settings.js
var messages = {
  "read-only": ["READ_ONLY_SETTINGS", "\u8BF7\u5148\u5728 DFSC \u63D2\u4EF6\u4E2D\u5FC3\u4FDD\u5B58\u72EC\u7ACB\u8FDE\u63A5\u914D\u7F6E\u3002"],
  "stale-configuration": ["SETTINGS_CONFLICT", "\u914D\u7F6E\u5DF2\u5728\u53E6\u4E00\u7AEF\u66F4\u65B0\uFF0C\u5F53\u524D\u8349\u7A3F\u672A\u4FDD\u5B58\u3002"],
  "webui-key-required": ["KEY_REQUIRED", "\u66F4\u6539\u63A5\u53E3\u5730\u5740\u6216\u8FDE\u63A5\u6A21\u5F0F\u65F6\uFF0C\u8BF7\u91CD\u65B0\u586B\u5199\u8BE5\u63A5\u53E3\u7684 API Key\u3002"],
  "invalid-configuration": ["INVALID_SETTINGS", "\u8BBE\u7F6E\u65E0\u6548\uFF0C\u8BF7\u68C0\u67E5\u586B\u5199\u7684\u63A5\u53E3\u5730\u5740\u548C\u9ED8\u8BA4\u503C\u3002"],
  busy: ["SETTINGS_BUSY", "\u63D2\u4EF6\u914D\u7F6E\u6B63\u5728\u5904\u7406\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\u3002"]
};
function managedSettings(channel) {
  let id = 0, pending;
  const queue = [];
  const settle = (callback) => {
    if (!pending) return;
    const request = pending;
    pending = void 0;
    clearTimeout(request.timer);
    callback(request);
    start();
  };
  const unavailable = () => new McpToolError("\u6682\u65F6\u65E0\u6CD5\u8BFB\u53D6 DFSC \u63D2\u4EF6\u914D\u7F6E\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\u3002", { code: "SETTINGS_UNAVAILABLE" });
  const start = () => {
    if (pending) return;
    if (!channel.connected) {
      for (const request of queue.splice(0)) request.reject(unavailable());
      return;
    }
    const next = queue.shift();
    if (!next) return;
    const { body, resolve: resolve2, reject } = next;
    const requestId = ++id;
    const failed = () => {
      if (id === requestId) settle((request) => request.reject(unavailable()));
    };
    pending = { resolve: resolve2, reject, timer: setTimeout(failed, 15e3) };
    channel.send({ type: "dfsc-webui-settings", id, ...body === void 0 ? {} : { body } }, (error) => {
      if (error) failed();
    });
  };
  channel.on("message", (message) => {
    if (!pending || message?.type !== "dfsc-webui-settings-result" || message.id !== id) return;
    settle(({ resolve: resolve2, reject }) => {
      if (message.data) resolve2(message.data);
      else {
        const [code, text] = messages[message.error] ?? [];
        reject(code ? new McpToolError(text, { code }) : unavailable());
      }
    });
  });
  return (body) => new Promise((resolve2, reject) => {
    if (queue.length >= 4) return reject(new McpToolError(messages.busy[1], { code: messages.busy[0] }));
    queue.push({ body, resolve: resolve2, reject });
    start();
  });
}

// src/webui/index.js
function parseArgs(argv) {
  const options = { port: 8871, profile: void 0, open: true, token: true };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--no-open") {
      options.open = false;
      continue;
    }
    if (argument === "--no-token") {
      options.token = false;
      continue;
    }
    if (argument === "--dfsc-managed") {
      options.dfscManaged = true;
      continue;
    }
    const [flag, inline] = argument.includes("=") ? splitOnce(argument, "=") : [argument, void 0];
    const value = inline ?? argv[index += 1];
    if (value === void 0) throw new Error(`\u53C2\u6570 ${flag} \u7F3A\u5C11\u53D6\u503C`);
    if (flag === "--port") options.port = Number(value);
    else if (flag === "--profile") options.profile = value;
    else throw new Error(`\u672A\u77E5\u53C2\u6570\uFF1A${flag}`);
  }
  if (!Number.isInteger(options.port) || options.port < 0 || options.port > 65535) throw new Error("--port \u5FC5\u987B\u662F 0 \u5230 65535 \u7684\u6574\u6570");
  return options;
}
function splitOnce(text, separator) {
  const index = text.indexOf(separator);
  return [text.slice(0, index), text.slice(index + 1)];
}
function openBrowser(url) {
  const command = process.platform === "win32" ? "cmd" : process.platform === "darwin" ? "open" : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
  try {
    const child = spawn(command, args, { detached: true, stdio: "ignore", windowsHide: true });
    child.on("error", () => void 0);
    child.unref();
  } catch {
  }
}
async function main() {
  const options = parseArgs(process.argv.slice(2));
  let managedLaunch;
  if (options.dfscManaged) {
    if (!process.connected || !process.send || !options.profile || !options.token || options.port === 0)
      throw new Error("Invalid managed WebUI invocation");
    process.once("disconnect", () => process.exit(0));
    const [message] = await once(process, "message", { signal: AbortSignal.timeout(5e3) });
    if (!message || message.type !== "dfsc-webui-init") throw new Error("Invalid managed WebUI initialization");
    managedLaunch = message;
  }
  const app = await createWebUiServer({
    port: options.port,
    profileDir: options.profile,
    managedLaunch,
    sharedSettings: managedLaunch?.settings === "stepaudio-settings-v1" ? managedSettings(process) : void 0,
    ...options.token ? {} : { token: "" }
  });
  const url = await app.listen(options.port);
  if (managedLaunch) {
    process.send({ type: "dfsc-webui-ready", port: options.port });
    return;
  }
  const displayUrl = options.token ? url : url.split("?")[0];
  process.stdout.write(`StepAudio WebUI: ${displayUrl}
`);
  process.stdout.write(`Private profile: ${app.profileDir}
`);
  if (options.token) process.stdout.write("Token is stored locally; keep the URL private.\n");
  if (options.open) openBrowser(displayUrl);
  const close = async () => {
    await app.close();
    process.exit(0);
  };
  process.on("SIGINT", close);
  process.on("SIGTERM", close);
}
main().catch((error) => {
  if (process.connected && process.argv.includes("--dfsc-managed")) {
    process.send(
      { type: error?.code === "EADDRINUSE" ? "dfsc-webui-port-in-use" : "dfsc-webui-start-failed" },
      () => process.exit(1)
    );
    return;
  }
  process.stderr.write(`StepAudio WebUI: ${error instanceof Error ? error.message : String(error)}
`);
  process.exitCode = 1;
});
