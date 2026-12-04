# StepAudio 本地 WebUI 工作台

StepAudio 0.4.0 附带一个可选的本地 WebUI，用于浏览音色、试听、调参合成、播放和下载。它是独立进程，不随 MCP 服务自动启动，也不是 DFSC 插件 WebUI。

## 启动

先构建项目：

```sh
npm run build
npm run webui
```

默认地址：

```text
http://127.0.0.1:8871/?token=<本地 token>
```

启动终端会打印完整地址。默认尝试打开浏览器；无显示环境或需要手动打开时使用 `--no-open`。

常用参数：

```sh
npm run webui -- --port 8871
npm run webui -- --profile D:/private/stepaudio-profile
npm run webui -- --no-open
npm run webui -- --no-token
```

- `--port 0` 使用临时随机端口。
- `--profile` 指定私密配置目录，默认 `~/.dfsc-stepaudio`。
- `--no-token` 仅建议在可信单用户机器上使用；默认启用稳定 token 鉴权。

## 页面

- **音色库**：官方音色与已复刻音色、关键词搜索、范围筛选、试听、带入合成台。
- **合成台**：文本、音色、模型、instruction、语速、音量和输出格式；生成后播放或下载。
- **设置**：后端模式、接口地址、模型、API Key、输出目录和合成默认值。

DFSC 托管安装下，WebUI 读取插件中心保存的独立配置，设置页为只读。Broker 跟随模式没有独立 Key 时，WebUI 不能代替 DFSC 对话完成宿主授权合成。

## 自定义播放器

试听区使用 StepAudio 自己的播放器组件，不依赖浏览器原生控件：

- 播放 / 暂停
- 拖动进度与时间显示
- 静音 / 取消静音
- 音量调节
- 键盘操作
- 音频 Range 请求支持

下载按钮保持独立，始终可下载当前生成的音频。

## 合成进度

上游 TTS 接口在完成后一次性返回音频，没有真实百分比。WebUI 使用流式事件展示可确认的阶段：

1. 提交请求
2. 等待 StepAudio 生成音频
3. 音频已生成
4. 保存文件

过程中显示动态进度条和已耗时，完成后显示总耗时。进度通过 `POST /api/synthesize/stream` 以 NDJSON 返回；原有 `POST /api/synthesize` JSON 接口保持兼容。

## 复刻音色本地信息

在「音色库 → 已复刻」中，每张复刻音色卡都提供「编辑」。可设置本地名称、描述和标签；这些信息只保存在本机 profile 的 `stepaudio/voice-aliases.json`，不会上传或修改官方音色。

保存后：

- WebUI 立即刷新音色卡和搜索索引；
- `list_voices` 返回本地名称、描述和标签，Agent 可据此选择音色；
- Agent 可直接使用名称作为 `text_to_speech.voice`；
- 原始 `voice_id` 仍然可用；
- 无需重启 WebUI 或 MCP；下一次工具调用会重新读取本地元数据；
- 「恢复默认」删除这条本地映射。

## 安全边界

- 只监听 `127.0.0.1`，拒绝跨站 Origin 和非本机 Host。
- API 与音频流默认要求 token；token 保存在私密 profile 中，不写入插件包。
- API Key 只存在 Node 服务端和私密 env 文件，不返回浏览器，也不写入页面源码。
- 静态页面不包含第三方脚本、远程字体或遥测。
- 音频写入 `<profile>/audio`，最多保留最近 50 个 WebUI 生成文件。
- WebUI 不随 MCP 自动启动，不开放 DFSC 顶栏入口，不声明 `desktop` 工作区。

## 验证

```sh
npm run test:webui
npm test
npm run build
```

测试覆盖 token 鉴权、Origin 拒绝、音色列表、合成音频流、私密设置持久化、托管安装只读设置、本地音色元数据、合成分阶段进度和自定义播放器。浏览器验收额外检查三个页面的实际渲染、进度展示、播放器交互与合成闭环。
