const permission = "account.voices";

function supportsBridge(bridge) {
  return bridge?.version === 1 &&
    ["context", "invoke", "cancel", "subscribe"].every(key => typeof bridge[key] === "function");
}

async function declaresPermission(bridge, name) {
  const context = await bridge.context();
  return context?.ok === true && context.value?.version === 1 &&
    Array.isArray(context.value.permissions) && context.value.permissions.some(item => item?.permission === name);
}

export async function hostOffersSpeech(bridge) {
  if (!supportsBridge(bridge)) return false;
  try { return await declaresPermission(bridge, "model.tts"); }
  catch { return false; }
}

export function createHostVoiceCatalog(bridge, onChange, requestId = () => crypto.randomUUID()) {
  if (!supportsBridge(bridge)) return null;

  let closed = false;
  let pending;
  let hasLoaded = false;
  let unsubscribe;
  function close() {
    if (closed) return;
    closed = true;
    unsubscribe?.();
    if (pending?.id) void Promise.resolve().then(() => bridge.cancel(pending.id)).catch(() => {});
    onChange([], "STALE_CONTEXT");
  }
  unsubscribe = bridge.subscribe(event => {
    if (event?.status === "invalidated") close();
  });
  if (closed) unsubscribe?.();

  async function read(operation) {
    const available = await declaresPermission(bridge, permission);
    if (closed) return;
    if (!available) {
      onChange([], "UNAVAILABLE");
      return;
    }
    operation.id = requestId();
    const result = await bridge.invoke(operation.id, permission, {});
    if (closed) return;
    const voices = result?.value?.voices;
    if (!result?.ok || !Array.isArray(voices)) {
      onChange([], result?.error ?? "UNAVAILABLE");
      return;
    }
    hasLoaded = true;
    const { voiceScope, channel, region } = result.value;
    onChange(voices.map(({ id, name }) => ({ id, name, kind: "host" })), "",
      { scope: voiceScope, channel, region });
  }
  function load(refresh = false) {
    if (closed || (hasLoaded && !refresh)) return;
    if (!pending) {
      const operation = {};
      pending = operation;
      operation.result = read(operation).catch(() => {
        if (!closed) onChange([], "UNAVAILABLE");
      }).finally(() => { pending = undefined; });
    }
    return pending.result;
  }
  return { load, close };
}

const errors = {
  DENIED: "宿主未授权，未发送合成请求。可重新打开工作台再申请。",
  CANCELLED: "已取消。若服务端已接收请求，额度以服务端记录为准。",
  STALE_CONTEXT: "宿主授权或账户已失效，请重新打开工作台。",
  UNAVAILABLE: "该账户、模型或当前会话无法通过 DFSC Broker 合成。",
  INVALID_REQUEST: "请检查音色、文本长度和输出格式。",
  BUSY: "已有合成请求正在处理。",
  TIMEOUT: "宿主请求超时，未自动重试。",
  PROVIDER_FAILED: "服务端未返回有效合成结果，未自动重试。",
};

export function createHostSpeech(bridge, id = () => crypto.randomUUID()) {
  let pending, closed = false;
  return {
    get busy() { return pending !== undefined; },
    async speak(model, parameters) {
      if (closed) throw new Error(errors.STALE_CONTEXT);
      if (pending) throw new Error(errors.BUSY);
      const request = { id: id(), cancelled: false };
      pending = request;
      try {
        const response = await bridge.invoke(request.id, "model.tts", { model, parameters });
        if (closed || request.cancelled) throw new Error(errors[closed ? "STALE_CONTEXT" : "CANCELLED"]);
        if (!response?.ok) throw new Error(errors[response?.error] ?? errors.UNAVAILABLE);
        const { type, data, mimeType } = response.value ?? {};
        if (type !== "audio" || typeof data !== "string" || !data
          || mimeType !== { mp3: "audio/mpeg", wav: "audio/wav" }[parameters.format])
          throw new Error(errors.PROVIDER_FAILED);
        const bytes = Uint8Array.from(atob(data), character => character.charCodeAt(0));
        return { bytes: bytes.length, audio: new Blob([bytes], { type: mimeType }) };
      } finally { pending = undefined; }
    },
    cancel() {
      if (!pending || pending.cancelled) return;
      pending.cancelled = true;
      const { id } = pending;
      void Promise.resolve().then(() => bridge.cancel(id)).catch(() => {});
    },
    close() {
      closed = true;
      this.cancel();
    },
  };
}
