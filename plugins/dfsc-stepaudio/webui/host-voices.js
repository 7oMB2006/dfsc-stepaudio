const permission = "account.voices";

export function createHostVoiceCatalog(bridge, onChange, requestId = () => crypto.randomUUID()) {
  if (bridge?.version !== 1 || !["context", "invoke", "cancel", "subscribe"].every(key => typeof bridge[key] === "function")) {
    return null;
  }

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
    const context = await bridge.context();
    if (closed) return;
    if (!context?.ok || context.value?.version !== 1 ||
        !context.value.permissions?.some(item => item.permission === permission)) {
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
    onChange(voices.map(({ id, name }) => ({ id, name, kind: "host" })), "");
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
