"use strict";

const state = {
  token: sessionStorage.getItem("stepaudio-webui-token") || new URL(location.href).searchParams.get("token") || "",
  status: null,
  voices: [],
  selectedVoice: "",
  synthStartedAt: 0,
  synthTimer: null,
  settings: null,
  settingsBusy: false,
  settingsConflict: false,
};

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

function showTokenPanel(show = true) {
  $("#token-panel").hidden = !show;
  $("#workspace").hidden = show;
  if (show) $("#token-input").focus();
}

function setStatus(message, kind = "") {
  const element = $("#synth-status");
  element.textContent = message;
  element.className = `status ${kind}`;
}

function setVoicesStatus(message, kind = "") {
  const element = $("#voices-status");
  element.textContent = message;
  element.className = `status ${kind}`;
}

async function api(path, options = {}) {
  const headers = { ...(options.headers ?? {}) };
  if (state.token) headers["x-stepaudio-token"] = state.token;
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(path, { ...options, headers });
  if (response.status === 401) {
    state.token = "";
    sessionStorage.removeItem("stepaudio-webui-token");
    showTokenPanel(true);
    throw new Error("WebUI token 无效，请重新输入。");
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(payload.error?.message || `请求失败（${response.status}）`), { code: payload.error?.code });
  return payload;
}

function switchTab(name) {
  $$(".tab").forEach((button) => button.classList.toggle("active", button.dataset.tab === name));
  $$(".tab-panel").forEach((panel) => { panel.hidden = panel.id !== `tab-${name}`; });
  if (name === "settings" && state.settings) void refreshSharedSettings();
}

function voiceName(voice) {
  return voice.name || voice["voice-name"] || voice.voice_id || voice.id || "未命名音色";
}

function voiceDescription(voice) {
  return voice.description || voice["voice-description"] || "暂无描述";
}

function voiceScene(voice) {
  return voice.scene || voice.recommended_scene || "";
}

function formatElapsed(milliseconds) {
  const total = Math.max(0, Math.floor(milliseconds / 1000));
  if (total < 60) return `${total} 秒`;
  return `${Math.floor(total / 60)} 分 ${String(total % 60).padStart(2, "0")} 秒`;
}

function formatAudioTime(value) {
  const total = Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function updateAudioProgress() {
  const audio = $("#audio-player");
  const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
  const current = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
  $("#audio-current").textContent = formatAudioTime(current);
  $("#audio-duration").textContent = formatAudioTime(duration);
  const seek = $("#audio-seek");
  if (duration > 0) {
    seek.disabled = false;
    seek.value = String(Math.round((current / duration) * 1000));
    seek.style.setProperty("--range-progress", `${(current / duration) * 100}%`);
    seek.setAttribute("aria-valuetext", `${formatAudioTime(current)} / ${formatAudioTime(duration)}`);
  } else {
    seek.disabled = true;
    seek.value = "0";
    seek.style.setProperty("--range-progress", "0%");
    seek.setAttribute("aria-valuetext", "音频加载中");
  }
}

function updateAudioPlaybackState() {
  const audio = $("#audio-player");
  const playing = !audio.paused && !audio.ended;
  $("#audio-controls").dataset.playing = String(playing);
  $("#audio-toggle").setAttribute("aria-label", playing ? "暂停音频" : "播放音频");
}

function updateAudioVolumeState() {
  const audio = $("#audio-player");
  const muted = audio.muted || audio.volume === 0;
  $("#audio-controls").dataset.muted = String(muted);
  $("#audio-mute").setAttribute("aria-label", muted ? "取消静音" : "静音");
  const volume = $("#audio-volume");
  volume.value = String(audio.volume);
  volume.style.setProperty("--range-progress", `${audio.volume * 100}%`);
  volume.setAttribute("aria-valuetext", `${Math.round(audio.volume * 100)}%`);
}

function loadAudioResult(result) {
  const audio = $("#audio-player");
  audio.pause();
  audio.src = result.audioUrl;
  audio.load();
  updateAudioProgress();
  updateAudioPlaybackState();
  updateAudioVolumeState();
}

function updateSynthesisElapsed() {
  if (!state.synthStartedAt) return;
  const elapsed = formatElapsed(Date.now() - state.synthStartedAt);
  $("#synth-progress-time").textContent = elapsed;
  $("#synth-form button[type=submit]").textContent = `正在生成… ${elapsed}`;
}

function setSynthesisProgress(event) {
  $("#synth-progress-label").textContent = event.message;
  $("#synth-progress-track").setAttribute("aria-valuetext", event.message);
  const stages = ["submitting", "waiting", "received", "saving"];
  const active = stages.indexOf(event.stage);
  $$(".progress-steps li").forEach((step, index) => {
    step.classList.toggle("active", index === active);
    step.classList.toggle("done", index < active);
  });
}

function startSynthesisProgress() {
  state.synthStartedAt = Date.now();
  $("#audio-player").pause();
  $("#synth-progress").hidden = false;
  $("#synth-empty").hidden = true;
  $("#synth-result").hidden = true;
  setSynthesisProgress({ stage: "submitting", message: "正在提交合成请求…" });
  updateSynthesisElapsed();
  state.synthTimer = setInterval(updateSynthesisElapsed, 250);
}

function stopSynthesisProgress() {
  if (state.synthTimer) clearInterval(state.synthTimer);
  state.synthTimer = null;
  state.synthStartedAt = 0;
  $("#synth-progress").hidden = true;
}

function renderVoices() {
  const query = $("#voice-search").value.trim().toLowerCase();
  const grid = $("#voice-grid");
  grid.replaceChildren();
  const filtered = state.voices.filter((voice) => {
    const haystack = `${voiceName(voice)} ${voice.id ?? voice.voice_id ?? ""} ${voiceDescription(voice)} ${voiceScene(voice)} ${(voice.tags ?? []).join(" ")}`.toLowerCase();
    return !query || haystack.includes(query);
  });
  $("#voices-empty").hidden = filtered.length > 0;
  for (const voice of filtered) {
    const id = voice.id ?? voice.voice_id;
    const card = document.createElement("article");
    card.className = `voice-card${state.selectedVoice === id ? " selected" : ""}`;
    const head = document.createElement("div");
    head.className = "voice-head";
    const avatar = document.createElement("span");
    avatar.className = "voice-avatar";
    avatar.setAttribute("aria-hidden", "true");
    const seed = [...String(id)].reduce((total, char) => total + char.charCodeAt(0), 0);
    for (let index = 0; index < 4; index += 1) {
      const bar = document.createElement("span");
      bar.style.height = `${7 + ((seed >> (index * 2)) % 15)}px`;
      avatar.append(bar);
    }
    const titleWrap = document.createElement("div");
    titleWrap.className = "voice-title-wrap";
    const title = document.createElement("h3");
    title.textContent = voiceName(voice);
    const code = document.createElement("span");
    code.className = "voice-id";
    code.textContent = id;
    titleWrap.append(title, code);
    head.append(avatar, titleWrap);
    const description = document.createElement("p");
    description.className = "voice-desc";
    description.textContent = voiceDescription(voice);
    const scene = document.createElement("span");
    scene.className = "voice-scene";
    scene.textContent = voiceScene(voice);
    const tags = document.createElement("div");
    tags.className = "voice-tags";
    for (const tag of voice.tags ?? []) {
      const chip = document.createElement("span");
      chip.textContent = tag;
      tags.append(chip);
    }
    const actions = document.createElement("div");
    actions.className = "voice-actions";
    const preview = document.createElement("button");
    preview.type = "button";
    preview.className = "secondary";
    preview.textContent = "试听";
    preview.addEventListener("click", () => previewVoice(id, preview));
    const select = document.createElement("button");
    select.type = "button";
    select.className = "primary";
    select.textContent = "用于合成";
    select.addEventListener("click", () => {
      state.selectedVoice = id;
      $("#synth-voice").value = id;
      renderVoices();
      switchTab("synth");
    });
    actions.append(preview);
    if (voice.kind === "cloned") {
      const rename = document.createElement("button");
      rename.type = "button";
      rename.className = "secondary";
      rename.textContent = "编辑";
      rename.addEventListener("click", () => openAliasDialog(voice));
      actions.append(rename);
    }
    actions.append(select);
    card.append(head, description, scene, tags, actions);
    grid.append(card);
  }
}

async function loadVoices() {
  const button = $("#refresh-voices");
  button.disabled = true;
  try {
    const scope = $("#voice-scope").value;
    const result = await api(`/api/voices?scope=${encodeURIComponent(scope)}`);
    const official = result.official?.voices ?? [];
    const cloned = result.cloned?.voices ?? result.cloned?.data ?? [];
    state.voices = [
      ...official.map((voice) => ({ ...voice, id: voice.id, kind: "official" })),
      ...cloned.map((voice) => ({ ...voice, id: voice.id ?? voice.voice_id, kind: "cloned" })),
    ];
    const select = $("#synth-voice");
    const current = select.value || state.status?.voice || "";
    select.replaceChildren();
    for (const voice of state.voices) {
      const option = document.createElement("option");
      option.value = voice.id;
      option.textContent = `${voiceName(voice)} · ${voice.id}`;
      select.append(option);
    }
    if (current && state.voices.some((voice) => voice.id === current)) select.value = current;
    renderVoices();
    setVoicesStatus("");
  } catch (error) {
    setVoicesStatus(error.message, "error");
  } finally {
    button.disabled = false;
  }
}

async function previewVoice(voice, button) {
  button.disabled = true;
  button.textContent = "生成中…";
  try {
    const result = await api("/api/preview", { method: "POST", body: JSON.stringify({ voice }) });
    const audio = new Audio(result.audioUrl);
    await audio.play();
  } catch (error) {
    setVoicesStatus(error.message, "error");
  } finally {
    button.disabled = false;
    button.textContent = "试听";
  }
}

const settingsFields = {
  mode: "mode", base_url: "base-url", model: "model", voice: "voice",
  instruction: "instruction", response_format: "format",
};
const settingsDefaults = { mode: "stepplan", model: "stepaudio-2.5-tts", response_format: "mp3" };
const savedField = (settings, key) => {
  const value = settings.values[key] ?? settingsDefaults[key] ?? "";
  return ["mode", "response_format"].includes(key) ? (value.trim().toLowerCase() || settingsDefaults[key]) : value;
};
const setting = (id) => $(`#setting-${id}`);
function setSettingsStatus(message, kind = "") {
  $("#settings-status").textContent = message;
  $("#settings-status").className = `status ${kind}`;
}
function sharedDraft() {
  return Object.fromEntries(Object.entries(settingsFields).flatMap(([key, id]) =>
    setting(id).value === savedField(state.settings, key) ? [] : [[key, setting(id).value]]));
}
function syncSettingsControls() {
  const writable = state.status && (!state.status.managed || state.settings?.writable);
  Object.values(settingsFields).forEach(id => { setting(id).disabled = !writable || state.settingsBusy; });
  setting("api-key").disabled = !writable || state.settingsBusy;
  setting("output-dir").disabled = !writable || state.status?.managed || state.settingsBusy;
  $("#settings-form button[type=submit]").disabled = !writable || state.settingsBusy || state.settingsConflict;
  $("#settings-reload").hidden = !state.settingsConflict;
  $("#settings-reload").disabled = state.settingsBusy;
}
function applySharedSettings(value) {
  const previous = state.settings;
  state.settings = value;
  state.settingsConflict = false;
  for (const [key, id] of Object.entries(settingsFields)) setting(id).value = savedField(value, key);
  setting("output-dir").value = value.values.output_dir ?? "";
  setting("api-key").value = "";
  setting("api-key").placeholder = value.hasKey ? "已保存，留空保留" : "输入独立连接的 API Key";
  for (const key of ["model", "response_format"]) {
    const select = $(`#synth-${settingsFields[key]}`);
    const next = savedField(value, key) || settingsDefaults[key];
    if (previous && select.value !== (savedField(previous, key) || settingsDefaults[key])) continue;
    if (![...select.options].some(option => option.value === next)) select.add(new Option(next, next));
    select.value = next;
  }
  const notice = $("#managed-notice");
  notice.hidden = false;
  notice.textContent = value.writable ? "配置与 DFSC 插件中心同步。输出目录在插件中心修改。"
    : "请先在 DFSC 插件中心核对并保存独立连接配置。";
  syncSettingsControls();
}
function settingsConflict() {
  state.settingsConflict = true;
  setSettingsStatus("配置已在插件中心或其他窗口更新。当前草稿已保留。", "error");
  syncSettingsControls();
}
let settingsRead;
async function refreshSharedSettings(discard = false) {
  if (!state.status?.sharedSettings || settingsRead || state.settingsBusy || state.settingsConflict && !discard) return;
  try {
    const status = state.status;
    settingsRead = api("/api/settings");
    const value = await settingsRead;
    if (state.status !== status || state.settingsBusy) return;
    if (state.settings?.revision === value.revision && state.settings?.selection === value.selection
      && state.settings.writable === value.writable && !discard) return;
    if (!discard && state.settings && (setting("api-key").value || Object.keys(sharedDraft()).length)) return settingsConflict();
    applySharedSettings(value);
    if (discard) setSettingsStatus("已载入当前配置。", "ok");
  } catch (error) {
    if (error.code !== "SETTINGS_BUSY") setSettingsStatus(error.message, "error");
  } finally { settingsRead = undefined; }
}

async function loadStatus() {
  const status = await api("/api/status");
  state.status = status;
  if (status.sharedSettings) {
    syncSettingsControls();
    await refreshSharedSettings();
    if (status.configured) await loadVoices();
    else switchTab("settings");
    return;
  }
  state.settings = null;
  state.settingsConflict = false;
  $("#setting-mode").value = status.mode ?? "stepplan";
  $("#setting-base-url").value = status.baseUrl ?? "";
  $("#setting-model").value = status.model ?? "stepaudio-2.5-tts";
  $("#setting-output-dir").value = status.outputDir ?? "";
  $("#setting-voice").value = status.voice ?? "";
  $("#setting-instruction").value = status.instruction ?? "";
  $("#setting-format").value = status.responseFormat ?? "mp3";
  $("#synth-model").value = status.model ?? "stepaudio-2.5-tts";
  $("#synth-format").value = status.responseFormat ?? "mp3";
  $("#managed-notice").hidden = !status.managed;
  syncSettingsControls();
  if (status.configured) await loadVoices();
  else switchTab("settings");
}

async function synthesizeStream(body) {
  const headers = {};
  if (state.token) headers["x-stepaudio-token"] = state.token;
  headers["Content-Type"] = "application/json";
  const response = await fetch("/api/synthesize/stream", { method: "POST", headers, body: JSON.stringify(body) });
  if (response.status === 401) {
    state.token = "";
    sessionStorage.removeItem("stepaudio-webui-token");
    showTokenPanel(true);
    throw new Error("WebUI token 无效，请重新输入。");
  }
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.error?.message || `请求失败（${response.status}）`);
  }
  if (!response.body) throw new Error("当前浏览器不支持流式进度。");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const consume = (line) => {
    if (!line.trim()) return null;
    const event = JSON.parse(line);
    if (event.type === "progress") setSynthesisProgress(event);
    if (event.type === "done") return { ...event.result, elapsedMs: event.elapsedMs };
    if (event.type === "error") throw new Error(event.error?.message || "合成失败。");
    return null;
  };
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newline;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const result = consume(buffer.slice(0, newline));
      buffer = buffer.slice(newline + 1);
      if (result) return result;
    }
  }
  buffer += decoder.decode();
  const result = consume(buffer);
  if (result) return result;
  throw new Error("连接提前关闭，未收到完整合成结果。");
}

async function synthesize(event) {
  event.preventDefault();
  const button = $("#synth-form button[type=submit]");
  button.disabled = true;
  startSynthesisProgress();
  setStatus("正在调用 StepAudio，请稍候。");
  try {
    const result = await synthesizeStream({
      text: $("#synth-text").value,
      voice: $("#synth-voice").value,
      model: $("#synth-model").value,
      instruction: $("#synth-instruction").value,
      response_format: $("#synth-format").value,
      speed: Number($("#synth-speed").value),
      volume: Number($("#synth-volume").value),
    });
    $("#synth-empty").hidden = true;
    $("#synth-result").hidden = false;
    loadAudioResult(result);
    $("#result-voice").textContent = result.voice_name || result.voice || "—";
    $("#result-model").textContent = result.model ?? "—";
    $("#result-size").textContent = result.bytes ? `${(result.bytes / 1024).toFixed(1)} KB` : "";
    const download = $("#download-link");
    download.href = result.audioUrl;
    download.download = `stepaudio-${Date.now()}.${result.response_format ?? "mp3"}`;
    setStatus(`生成完成 · 用时 ${formatElapsed(result.elapsedMs ?? 0)}`, "ok");
  } catch (error) {
    $("#synth-empty").hidden = false;
    setStatus(error.message, "error");
  } finally {
    stopSynthesisProgress();
    button.disabled = false;
    button.textContent = "生成语音";
  }
}

async function saveSettings(event) {
  event.preventDefault();
  if (state.settingsBusy || state.settingsConflict || state.status?.managed && !state.settings?.writable) return;
  state.settingsBusy = true;
  syncSettingsControls();
  try {
    if (state.settings) {
      await settingsRead?.catch(() => {});
      const values = sharedDraft();
      const apiKey = setting("api-key").value;
      if (!Object.keys(values).length && !apiKey) { setSettingsStatus("没有未保存的修改。"); return; }
      const saved = await api("/api/settings", { method: "POST", body: JSON.stringify({
        revision: state.settings.revision, selection: state.settings.selection, values, ...(apiKey ? { apiKey } : {}),
      }) });
      const connectionChanged = apiKey || ["mode", "base_url", "model"].some(key => Object.hasOwn(values, key));
      applySharedSettings(saved);
      if (connectionChanged || !state.status?.configured) {
        void loadStatus().catch(error => setSettingsStatus(`已保存，但无法刷新页面：${error.message}`, "error"));
      }
      setSettingsStatus(connectionChanged
        ? "设置已保存。WebUI 已使用新连接；已有 MCP 会话需重启才能使用新连接。"
        : "设置已保存。", "ok");
      return;
    }
    await api("/api/settings", {
      method: "POST",
      body: JSON.stringify({
        mode: $("#setting-mode").value,
        baseUrl: $("#setting-base-url").value,
        model: $("#setting-model").value,
        apiKey: $("#setting-api-key").value,
        outputDir: $("#setting-output-dir").value,
        voice: $("#setting-voice").value,
        instruction: $("#setting-instruction").value,
        responseFormat: $("#setting-format").value,
      }),
    });
    $("#setting-api-key").value = "";
    setSettingsStatus("设置已保存。", "ok");
    await loadStatus();
  } catch (error) {
    if (error.code === "SETTINGS_CONFLICT") settingsConflict();
    else setSettingsStatus(error.message, "error");
  } finally {
    state.settingsBusy = false;
    syncSettingsControls();
  }
}

function openAliasDialog(voice) {
  $("#alias-voice-id").value = voice.id;
  $("#alias-name").value = voice.alias_name || voice.name || voice.id;
  $("#alias-description").value = voice.description || "";
  $("#alias-tags").value = (voice.tags ?? []).join(", ");
  $("#alias-status").textContent = "";
  $("#alias-status").className = "status";
  $("#alias-dialog").showModal();
}

function closeAliasDialog() {
  $("#alias-dialog").close();
}

async function saveAlias(event) {
  event.preventDefault();
  const voiceId = $("#alias-voice-id").value;
  const name = $("#alias-name").value.trim();
  const description = $("#alias-description").value.trim();
  const tags = $("#alias-tags").value.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean);
  const button = $("#alias-form button[type=submit]");
  button.disabled = true;
  try {
    await api("/api/voice-alias", { method: "POST", body: JSON.stringify({ voiceId, name, description, tags }) });
    await loadVoices();
    closeAliasDialog();
  } catch (error) {
    $("#alias-status").textContent = error.message;
    $("#alias-status").className = "status error";
  } finally {
    button.disabled = false;
  }
}

async function resetAlias() {
  const voiceId = $("#alias-voice-id").value;
  const button = $("#alias-reset");
  button.disabled = true;
  try {
    await api(`/api/voice-alias/${encodeURIComponent(voiceId)}`, { method: "DELETE" });
    await loadVoices();
    closeAliasDialog();
  } catch (error) {
    $("#alias-status").textContent = error.message;
    $("#alias-status").className = "status error";
  } finally {
    button.disabled = false;
  }
}

$("#token-form").addEventListener("submit", (event) => {
  event.preventDefault();
  state.token = $("#token-input").value.trim();
  sessionStorage.setItem("stepaudio-webui-token", state.token);
  showTokenPanel(false);
  loadStatus().catch((error) => setStatus(error.message, "error"));
});

$$(".tab").forEach((button) => button.addEventListener("click", () => switchTab(button.dataset.tab)));
$("#refresh-voices").addEventListener("click", loadVoices);
$("#voice-scope").addEventListener("change", loadVoices);
$("#voice-search").addEventListener("input", renderVoices);
$("#synth-form").addEventListener("submit", synthesize);
$("#settings-form").addEventListener("submit", saveSettings);
$("#settings-reload").addEventListener("click", () => void refreshSharedSettings(true));
window.setInterval(() => {
  if (!document.hidden && $("#token-panel").hidden && !$("#tab-settings").hidden) void refreshSharedSettings();
}, 4000);
$("#alias-form").addEventListener("submit", saveAlias);
$("#alias-reset").addEventListener("click", resetAlias);
$("#alias-close").addEventListener("click", closeAliasDialog);
$("#synth-text").addEventListener("input", () => { $("#text-count").textContent = $("#synth-text").value.length; });
$("#synth-speed").addEventListener("input", () => { $("#speed-value").textContent = Number($("#synth-speed").value).toFixed(2); });
$("#synth-volume").addEventListener("input", () => { $("#volume-value").textContent = Number($("#synth-volume").value).toFixed(2); });

$("#audio-toggle").addEventListener("click", async () => {
  const audio = $("#audio-player");
  if (!audio.getAttribute("src")) return;
  try {
    if (audio.paused) await audio.play();
    else audio.pause();
  } catch {
    setStatus("音频播放失败，请重试或下载。", "error");
  }
});
$("#audio-seek").addEventListener("input", (event) => {
  const audio = $("#audio-player");
  if (!Number.isFinite(audio.duration) || audio.duration <= 0) return;
  audio.currentTime = (Number(event.target.value) / 1000) * audio.duration;
  updateAudioProgress();
});
$("#audio-mute").addEventListener("click", () => {
  const audio = $("#audio-player");
  audio.muted = !audio.muted;
  updateAudioVolumeState();
});
$("#audio-volume").addEventListener("input", (event) => {
  const audio = $("#audio-player");
  audio.volume = Number(event.target.value);
  if (audio.volume > 0) audio.muted = false;
  updateAudioVolumeState();
});
for (const event of ["loadedmetadata", "durationchange", "timeupdate"]) $("#audio-player").addEventListener(event, updateAudioProgress);
for (const event of ["play", "pause", "ended"]) $("#audio-player").addEventListener(event, updateAudioPlaybackState);
$("#audio-player").addEventListener("volumechange", updateAudioVolumeState);
$("#audio-player").addEventListener("error", () => {
  if ($("#audio-player").getAttribute("src")) setStatus("音频加载失败，请重新生成或下载。", "error");
});
updateAudioVolumeState();

async function acceptDfscTicket() {
  const url = new URL(location.href);
  const fragment = new URLSearchParams(url.hash.slice(1));
  if (!fragment.has('dfsc-ticket')) return false;
  const ticket = fragment.get('dfsc-ticket');
  url.hash = '';
  history.replaceState(null, '', url);
  try {
    const response = await fetch('/.well-known/dfsc-webui/redeem', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ticket }),
    });
    if (!response.ok) return false;
    const { session } = await response.json();
    if (typeof session !== 'string' || !/^[A-Za-z0-9_-]{43}$/u.test(session)) return false;
    state.token = session;
    sessionStorage.setItem("stepaudio-webui-token", session);
    return true;
  } catch { return false; }
}

async function boot() {
  await acceptDfscTicket();
  const url = new URL(location.href);
  if (url.searchParams.has("token")) {
    state.token = url.searchParams.get("token") || "";
    sessionStorage.setItem("stepaudio-webui-token", state.token);
    url.searchParams.delete("token");
    history.replaceState(null, "", url);
  }
  try {
    await api("/api/status");
    showTokenPanel(false);
    await loadStatus();
  } catch {
    showTokenPanel(true);
  }
}

window.addEventListener('hashchange', async () => {
  if (await acceptDfscTicket() && !$("#token-panel").hidden) {
    try { await loadStatus(); showTokenPanel(false); }
    catch { showTokenPanel(true); }
  }
});
boot();
