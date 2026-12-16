# dfsc-StepAudio

DFSC 社区插件：把阶跃自家 **StepAudio TTS** 封装成标准 MCP 服务（stdio 传输，**自包含单文件分发**——开发期使用官方 MCP SDK，发布前打包为 `dist/index.mjs`，用户机器无需任何 npm 依赖，仅需 Node.js 20+）。按 [dfsc-community-plugins](https://github.com/7oMB2006/dfsc-community-plugins) 的插件骨架组织，MCP 声明见 `step.plugin.json`。

提供三个工具：

| 工具 | 作用 |
| --- | --- |
| `text_to_speech` | 文本 → 语音音频，支持全局语境 `instruction` 定调、括号内联指令、语速/音量/采样率控制，音频落盘并返回路径 |
| `list_voices` | 列出官方音色（名称/描述/推荐场景）与已复刻音色 |
| `clone_voice` | 上传参考音频（mp3/wav，5–10 秒）创建正式复刻音色，可选试听样本 |

## 安装（DFSC 市场）

1. DFSC「设置 → 插件 → 市场来源」添加社区市场 `https://github.com/7oMB2006/dfsc-community-plugins.git`（或本地目录）。
2. 在「发现」安装 **dfsc-stepaudio**，按提示重载会话。
3. 安装只复制资源、**不执行 npm install**——本插件分发为自包含单文件 `dist/index.mjs`（官方 MCP SDK 已在开发期打包进去），`node dist/index.mjs` 直接可运行（需要 PATH 上有 Node.js 20+）。

收录前也可本地联调：在 DFSC 的 MCP 配置里指向本目录的 `dist/index.mjs`。

## 配置

### DFSC 内（推荐）：插件中心设置页

在 DFSC 插件中心打开本插件的配置页直接填写，Key 由宿主保管（密码输入、不回显、只存宿主私密目录）：

| 设置项 | 说明 |
| --- | --- |
| 后端模式 | `stepplan` = Step Plan 登录态额度；`openapi` = 开放平台或任意 OpenAI 兼容网关 |
| 接口地址 | 留空按模式默认：`https://api.stepfun.com/step_plan/v1` 或 `https://api.stepfun.com/v1` |
| 默认模型 | `stepaudio-2.5-tts` / `stepaudio-3-tts` / `step-tts-2` / `step-tts-mini` |
| API Key | 必填；按所选渠道计费，不随聊天账户切换 |
| 输出目录 | 音频文件输出目录；留空使用系统临时目录（**请勿指向插件包内目录**） |
| 默认音色 / 默认语境 / 输出格式 | 合成默认值；每次合成时按次指定则优先于默认值 |

保存后按提示重启会话生效。修改已安装实例的配置不需要重装插件。

### 其他 MCP 客户端 / 本地开发：环境变量或 CLI 私密配置

`step.plugin.json` 的 `mcpServers.env` 只放官方哨兵 `DFSC_INDEPENDENT_PLUGIN`（写在宿主注入登录凭据的变量 `STEPFUN_API_KEY` 上，阻止自动注入）。非 DFSC 场景按以下顺序解析配置：

1. 环境变量直填（`STEP_API_KEY` / `STEPFUN_API_KEY` / `DFSC_STEP_PLAN_API_KEY`；哨兵值视为未配置）
2. 插件目录外的 CLI 私密配置：`STEPAUDIO_CONFIG_PATH`，或安装布局下的 `<step-runtime>/stepaudio/config.json`（`STEPAUDIO_PROFILE_DIR` 可覆盖 profile 位置）
3. 都不可用 → 返回带操作指引的配置错误

```powershell
# 复制模板到插件目录以外的私密位置并填入 Key，再登记
copy provider.example <私密目录>\provider.env
node scripts\configure.mjs --profile <私密目录> --mode independent --env-file <私密目录>\provider.env
node scripts\configure.mjs --profile <私密目录> --check
```

私密 env 文件支持的键见 `provider.example`。**env 文件指向插件目录内会被拒绝**（市场快照会公开插件目录）。

### 托管安装的行为边界

被 DFSC 安装后（位于 `<step-runtime>/plugins/dfsc-stepaudio`）：**只读宿主设置**，环境变量与 CLI 私密配置一律不参与；设置在插件中心被变更或撤销后，运行中的进程对后续调用返回“请重启服务”，不会静默使用旧配置或回退到其他来源。

### 跟随宿主模式（零 Key 合成）

DFSC 1.0+（v018 运行时，1.0.0 起正式搭载）提供受限官方账户 TTS broker。宿主注入启动上下文后，插件按上下文分配来源，**失败不静默互切**：

| 来源分配 | 合成 | 列音色 / 复刻 |
| --- | --- | --- |
| 旧版整套跟随宿主 | `text_to_speech` 走 broker，用官方 Step 账户，**无需 Key**；首次合成等待宿主授权 | 不可用（broker 无音色管理入口） |
| 混合来源（`independentTools`） | 语音合成行选择 Step Plan / 开放平台 API 时走 broker，零 Key | 走插件独立配置，需 API Key |
| 独立配置 | 用设置页/环境变量的 API Key 直连 | 可用 |

`independentTools` 让宿主把模型行与插件自有工具分别分配来源；即使独立能力集合为空，列音色/复刻仍可使用独立配置。未分配模型行的 `text_to_speech` 会明确拒绝，不借用其他来源。

跟随模式只支持 `text` / `voice` / `response_format`（mp3/wav/pcm）三个入参，单次 ≤1000 字符，音频写入宿主数据目录；`model`/`instruction`/`speed` 等入参被忽略并在结果中声明。老宿主（无 broker）自动按独立模式运行，行为与 0.2.0 一致。细节见 [docs/dfsc-integration.md](docs/dfsc-integration.md)。

## 工具参数要点

### text_to_speech

- `text`（必填，≤1000 字符）：括号 `()` 内内容作为指令处理、不发音
- `voice`（必填）：官方音色 ID 或复刻音色 ID，用 `list_voices` 查
- `instruction`：全局自然语言指导，`stepaudio-2.5-tts` ≤200 字符、`stepaudio-3-tts` ≤500 字符
- `response_format`：`mp3`/`wav`/`flac`/`opus`/`pcm`，默认 `mp3`
- `speed`（0.5–2）、`volume`（0.1–2）、`sample_rate`（8000–48000）
- `output_path`：指定输出文件；缺省写入 `STEPAUDIO_OUTPUT_DIR`（默认 `<插件目录>/output`）
- `return_url`：`true` 时不落盘，返回上游 URL（12 小时有效）与字幕（如有）

### list_voices

- `scope`：`official`（默认）/ `cloned` / `all`；`limit`、`order` 控制已复刻音色分页
- 官方音色优先调上游 `system_voices`，不可用时回退内置目录 `data/system-voices.json`

### clone_voice

- `audio_path` 或 `file_id` 二选一：前者自动上传（purpose=storage）
- `text`：参考音频转写，建议传入；`preview` + `sample_text`：生成试听样本
- 返回 `voice_id`（可直接作为 `text_to_speech` 的 `voice`）

### 复刻音色本地信息

在 WebUI 的「已复刻」音色卡上点「编辑」，可以给 `voice_id` 设置本地名称、描述和标签，例如把 `voice-tone-UJipnCO55M` 命名为「小岫最终版」，并添加「女声」「温柔」「电台」等标签。

- 元数据保存在本机 profile 的 `stepaudio/voice-aliases.json`，不会修改官方资产。
- `list_voices` 会返回本地名称、描述和标签，Agent 可据此选择音色。
- Agent 可以直接说“用小岫最终版音色合成”，也可以继续传原始 `voice_id`。
- 修改后无需重启：WebUI 保存时会立即刷新列表，MCP 下一次工具调用会重新读取本地元数据。
- 「恢复默认」会删除这条本地映射。

## 本地 WebUI 工作台

从 0.4.0 起附带可选的本地 WebUI，用于浏览 39 个官方音色、试听对比、调节语气、合成、播放和下载。它是独立进程，不随 MCP 自动启动，也不占用 DFSC 顶栏入口。

从 0.4.2 起，支持托管 WebUI 的 DFSC 可在「插件中心 → StepAudio」点击「打开工作台」（旧版宿主为「打开 WebUI」），按需启动并在会话右栏打开。「前端 → 服务设置」可管理端口、重启和停止。未提供托管入口的旧版 DFSC 仍可按下方方式手动启动。

**从社区市场安装（0.4.1 起）**：在 DFSC 数据目录下的 `step-runtime/plugins/dfsc-stepaudio`（已安装的插件目录）打开终端，运行随包入口。市场包没有 `package.json`，无需 npm 或重新构建。

```sh
node dist/webui-server.mjs
```

**从源码运行**：在源码仓库根目录安装开发依赖、构建并启动。

```sh
npm ci
npm run build
npm run webui
```

手动启动后打开终端打印的 `http://127.0.0.1:8871/?token=...` 地址。该地址含本机 token，请勿共享；API Key 不返回浏览器。从 DFSC 内打开时，WebUI 设置与插件中心共用独立 API 配置；手动启动不获得修改该配置的权限。0.4.5 保留独立 MCP；正式 DFSC `v1.0.5` 不提供托管 WebUI。包含 DFSC #320 且提供相应前端能力的构建支持工作台内的 Broker 试听、合成和账户音色偏好，详情见 [WebUI 说明](docs/webui.md)。

- 音色库：搜索、筛选、试听、带入合成台
- 合成台：文本、音色、模型、instruction、语速、音量、格式；分阶段进度与耗时展示
- 试听区：自定义播放器，支持播放/暂停、拖动、静音、音量和键盘操作
- 设置：独立模式连接与默认合成参数；DFSC 托管安装为只读

常用参数：`--port 8871`、`--profile <私密目录>`、`--no-open`、`--no-token`。完整说明见 [docs/webui.md](docs/webui.md)。

## 开发

作者路线：**官方 MCP SDK 开发 → esbuild 自包含打包 → 提交 `dist/` 产物 → 市场安装 → 插件目录外预置配置 → 预留更新**（宿主已支持检查式更新并保留配置）。

```sh
npm install      # 仅开发依赖：@modelcontextprotocol/sdk 与 esbuild（用户机器不需要）
npm test         # pretest 自动构建，再跑 Node 测试
npm run build    # 单独构建 MCP 和 WebUI 两个入口
npm run smoke    # stdio 冒烟（启动 dist 产物）：initialize → tools/list → 错误路径
node scripts/make-icon.mjs   # 重新生成 icon.png
```

`dist/index.mjs` 是**提交进仓库的分发产物**（市场安装不执行 `npm install`，`.gitignore` 明确不忽略它）；改完 `src/` 必须重新 build 并提交，协议测试与冒烟都只认 dist 产物。

## 本机试用

需要 2026-11-09 之后构建的 DFSC 宿主（插件中心声明式配置能力）。

**重要**：添加市场源前先执行 `npm run stage` 导出干净发布目录（默认 `../dfsc-stepaudio-package`，仅含 git 跟踪的 52 个文件，不含 `test/`）。宿主对本地目录市场源可能整目录拷贝，直接指向仓库工作目录会把 `node_modules`/`.git` 一起拷进快照（实测 3725 文件/37MB），导致官方 reader 每次整包指纹从 30ms 恶化到 8 秒级、会话加载变慢。修改代码并提交后需重新 stage。

然后在 DFSC 中：**插件 → 市场来源 → 添加市场 → 本地目录**，选择导出目录；随后在「发现」安装 dfsc-stepaudio，重载会话，插件中心填 API Key 即可使用。

真机验收（17 项闸门）可用 `node scripts/acceptance-host.mjs` 对本地构建的宿主自动执行，需先用 `docs/host-build.md` 的方法构建宿主并通过 `HOST_DIR` 指定。真实 Key 端到端验证：`STEP_API_KEY=<key> node scripts/verify-real-api.mjs`。

目录结构、市场收录流程与宿主兼容边界见 [docs/dfsc-integration.md](docs/dfsc-integration.md)。

## 文件、网络与费用

- 语音合成会把输入文本和合成参数发送到所选服务。走 Broker 时使用 DFSC 已授权的账户与渠道；独立直连使用插件配置的端点和凭据，可能消耗套餐额度或产生按量费用。
- 可选本地 WebUI 只监听 `127.0.0.1`，默认使用 token 鉴权；私密配置、token 和生成音频位于插件目录外的 profile 中。WebUI 不随 MCP 自动启动。
- 音色复刻走独立连接。传入 `audio_path` 时，插件会读取该路径指向的本地参考音频并上传至所配置的服务；传入 `file_id` 时，使用服务端已有的文件，不再次读取或上传本地音频。请只提交有权使用并上传的音频。正式复刻可能收费。
- `text_to_speech` 的 `output_path` 可以覆盖默认输出位置。插件会创建所需父目录，并可能覆盖同名文件。托管安装不允许将输出指向插件包内；默认输出目录不是文件访问边界，插件以当前系统用户权限读写。

## 路线图

- ~~跟随 DFSC 模式：待宿主提供 StepAudio 桥接后实现~~ → **已实现**（0.3.0，见「跟随宿主模式」一节）
- 流式合成（WebSocket `/realtime/audio` 或 SSE）
- `voice_label`（情绪/风格/语言标签，step-tts 系列）
- ~~配套技能（音色选择与 instruction 写法指引）~~
- ~~本地 WebUI 工作台（音色库、试听、合成台、设置）~~ → **已实现（0.4.0）**
- 后续：复刻工作流、Music/Gen 接入、批量与历史。

## 参考

- [StepAudio 2.5 TTS 文档](https://platform.stepfun.com/docs/zh/guides/models/stepaudio-2.5-tts) · [语音合成 API](https://platform.stepfun.com/docs/zh/api-reference/audio/create-audio) · [音色复刻 API](https://platform.stepfun.com/docs/zh/api-reference/audio/create-voice) · [Step Plan 语音接入](https://platform.stepfun.com/docs/zh/step-plan/integrations/audio-api)
- [DFSC 社区插件市场](https://github.com/7oMB2006/dfsc-community-plugins)
