# StepAudio 本地 WebUI 工作台

StepAudio 从 0.4.0 起附带一个可选的本地 WebUI，用于浏览音色、试听、调参合成、播放和下载。WebUI 独立于 MCP 运行，不随 MCP 自动启动。

## 启动

### 从 DFSC 打开（StepAudio 0.4.2 起）

使用支持托管 WebUI 的 DFSC，进入「插件中心 → StepAudio」，点击「打开工作台」（旧版宿主为「打开 WebUI」）。客户端会用自带的 Node.js 按需启动服务，在当前会话的独立插件面板打开，不需要复制 token。也可以用右侧工具栏的齿轮固定 StepAudio。「前端 → 服务设置」（旧版宿主为「WebUI」页）可更改端口、重启和停止；收起右栏保留页面，停止服务则关闭对应面板。更新或卸载插件前先停止服务。

未出现按钮的旧版客户端仍可手动启动。

### DFSC 账户音色

从支持前端授权的 DFSC 打开托管工作台时，页面会请求读取宿主账户音色。授权后可在原音色库中搜索、改本地显示名、选择用于合成；工作台按宿主账户授权范围和原音色 ID 保存偏好，不修改上游音色。未授权或撤销后不显示账户音色，内置目录和独立 API 入口保留。

「DFSC Broker」和「独立 API」是明确不同的合成来源。账户音色的生成试听和合成使用 Broker，每次都由 DFSC 确认所用账户、模型和渠道（例如 Step Plan），不要求独立 Key。工作台内回放本次页面已有的样音不发新请求。Broker 工作台支持 MP3 和 WAV；语气、语速和音量等独立 API 参数在该来源下不提交。不支持的模型或渠道会报错，不切换来源。

支持前端授权的宿主收起右栏时会销毁这个页面；再次打开会重新加载音色，仍有效的只读授权可复用。WebUI 服务无需随页面一起重启。

### 从社区市场安装（0.4.1 起）

在 DFSC 数据目录下的 `step-runtime/plugins/dfsc-stepaudio`（已安装的插件目录）运行：

```sh
node dist/webui-server.mjs
```

只需 PATH 上有 Node.js 20+。市场包包含构建产物和页面资源，不包含 `package.json`，无需运行 npm。

### 从源码运行

在源码仓库根目录运行：

```sh
npm ci
npm run build
npm run webui
```

### 访问和参数

默认地址：

```text
http://127.0.0.1:8871/?token=<本地 token>
```

启动终端会打印完整地址，含本机 token，请勿共享。默认尝试打开浏览器；无显示环境或需要手动打开时使用 `--no-open`。

安装包可以直接传参数；源码中用 `npm run webui -- <参数>` 转发：

```sh
node dist/webui-server.mjs --port 8871
node dist/webui-server.mjs --profile "D:/private/stepaudio-profile"
node dist/webui-server.mjs --no-open
```

- `--port 0` 使用临时随机端口。
- `--profile` 指定私密配置目录，默认 `~/.dfsc-stepaudio`。
- `--no-token` 仅建议在可信单用户机器上使用；默认启用稳定 token 鉴权。

## 页面

- **音色库**：可离线浏览内置官方音色，支持关键词搜索和带入合成台。试听、合成和读取账户复刻音色需配置独立 API。账户音色页会区分未配置、读取失败和账户内无音色，并给出配置入口。
- **合成台**：文本、音色、模型、instruction、语速、音量和输出格式；生成后播放或下载。
- **设置**：后端模式、接口地址、模型、API Key、输出目录和合成默认值。

从 DFSC 打开的 WebUI 与插件中心共用独立 API 配置，可编辑接口、模型和合成默认值。已保存的 Key 不返回页面；更改接口地址或连接模式时需重新输入 Key。手动启动已安装的插件时，独立配置为只读，且没有 DFSC Broker 授权通道。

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

在「音色库 → 账户音色」中，每张复刻音色卡都提供「编辑」。可设置本地名称、描述和标签；这些信息只保存在本机 profile 的 `stepaudio/voice-aliases.json`，不会上传或修改官方音色。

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
- API Key 只在 Node 服务端使用，保存在宿主私密配置或独立模式的私密 env 文件中，不返回浏览器，也不写入页面源码。
- 静态页面不包含第三方脚本、远程字体或遥测。
- 音频写入 `<profile>/audio`，最多保留最近 50 个 WebUI 生成文件。
- WebUI 不随 MCP 自动启动，不开放 DFSC 顶栏入口，不声明 `desktop` 工作区。

## 验证

以下命令只在源码仓库运行：

```sh
npm run test:webui
npm test
npm run build
```

测试覆盖 token 鉴权、Origin 拒绝、音色列表、合成音频流、私密设置持久化、托管安装只读设置、本地音色元数据、合成分阶段进度和自定义播放器。浏览器验收额外检查三个页面的实际渲染、进度展示、播放器交互与合成闭环。
