import { McpToolError } from '../lib/errors.js';

const messages = {
  'read-only': ['READ_ONLY_SETTINGS', '请先在 DFSC 插件中心保存独立连接配置。'],
  'stale-configuration': ['SETTINGS_CONFLICT', '配置已在另一端更新，当前草稿未保存。'],
  'webui-key-required': ['KEY_REQUIRED', '更改接口地址或连接模式时，请重新填写该接口的 API Key。'],
  'invalid-configuration': ['INVALID_SETTINGS', '设置无效，请检查填写的接口地址和默认值。'],
  busy: ['SETTINGS_BUSY', '插件配置正在处理，请稍后重试。'],
};

export function managedSettings(channel) {
  let id = 0, pending;
  const queue = [];
  const settle = (callback) => {
    if (!pending) return;
    const request = pending;
    pending = undefined;
    clearTimeout(request.timer);
    callback(request);
    start();
  };
  const unavailable = () => new McpToolError('暂时无法读取 DFSC 插件配置，请稍后重试。', { code: 'SETTINGS_UNAVAILABLE' });
  const start = () => {
    if (pending) return;
    if (!channel.connected) {
      for (const request of queue.splice(0)) request.reject(unavailable());
      return;
    }
    const next = queue.shift();
    if (!next) return;
    const { body, resolve, reject } = next;
    const requestId = ++id;
    const failed = () => { if (id === requestId) settle(request => request.reject(unavailable())); };
    pending = { resolve, reject, timer: setTimeout(failed, 15_000) };
    channel.send({ type: 'dfsc-webui-settings', id, ...(body === undefined ? {} : { body }) }, error => { if (error) failed(); });
  };
  channel.on('message', message => {
    if (!pending || message?.type !== 'dfsc-webui-settings-result' || message.id !== id) return;
    settle(({ resolve, reject }) => {
      if (message.data) resolve(message.data);
      else {
        const [code, text] = messages[message.error] ?? [];
        reject(code ? new McpToolError(text, { code }) : unavailable());
      }
    });
  });
  return (body) => new Promise((resolve, reject) => {
    if (queue.length >= 4) return reject(new McpToolError(messages.busy[1], { code: messages.busy[0] }));
    queue.push({ body, resolve, reject });
    start();
  });
}
