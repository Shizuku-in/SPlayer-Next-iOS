# iOS 支持架构设计

本文描述 iOS 目标架构与分阶段验收方式。首版目标是锁屏后连续播放本地、NCM 和流媒体歌曲，回到前台时界面与实际播放进度一致。

- 复用 Vue 3、TypeScript 数据源协议和 Rust 音频引擎，Swift 负责系统集成
- 在现有仓库原位扩展，保留桌面构建和目录结构，方便持续同步上游 `dev`
- 首版使用单个 App Target，提供可重签的侧载包。自签、AltStore、SideStore 和 TrollStore 的兼容性分别验证

## iOS 界面规范（必须遵循）

**iOS 必须沿用 SPlayer 桌面端原版视觉设计。仅允许为移动端调整排版、触控交互和平台特有设计。** 以仓库当前桌面端的默认主题、舒适歌曲列表和经典播放器为准。新增样式时与对应的桌面样式对齐。

- **视觉还原**必须复用标志、字标、字体、主题色板、封面取色、默认图片和图标。字号层级、圆角、边框、阴影、按钮、选中与播放状态、歌词高亮和动效与原版一致。优先共享组件和样式，依赖桌面环境的组件只替换平台逻辑
- **移动适配**允许将侧栏改为底部导航、播放栏收成 MiniPlayer、封面和歌词分屏切换。安全区、横竖屏、手势、触控热区、系统路由选择器和锁屏控件按 iOS 适配。平台特有页面沿用同类桌面组件的风格
- **提交前**对照桌面原版检查资料库、歌曲行、播放栏、全屏播放器及歌词中受影响的部分。覆盖浅色、深色、小屏和缺省封面。实际操作展开、收起、暂停、切歌和歌词切换，核对动效与系统「减弱动态效果」下的表现。说明必要的平台差异，桌面样式更新时同步检查 iOS

桌面对照入口为 `src/utils/palette.ts`、`src/styles/transitions.css`、`src/components/ui/{SLogo,SButton}.vue`、`src/components/list/SongList.vue`、`src/components/player/PlayerBar.vue` 和 `src/components/player/FullPlayer/layouts/standard/`。

在仓库根目录运行 `pnpm dev:ios-web`，打开 <http://127.0.0.1:5175/>。预览复用移动界面和播放控制器，可切换屏幕尺寸与深浅色。曲库与播放进度为离线模拟，刷新后重置。音频、账号和系统控件需在 iOS 上验证。

## 真机安装与测试

日常推送只打真机包。原生代码、工程配置、图标和工具链未变时复用未签名应用，每次重新构建并替换界面与业务包。涉及 iOS 的 PR 额外运行核心与模拟器测试。工作流合入默认分支后，也可手动勾选 `full_checks` 运行完整验证。

从 GitHub Actions 的 iOS 工作流下载 `SPlayer-unsigned.ipa`，重签后安装到 iOS 16 或更高版本。沿用验证版的应用标识。覆盖安装时保持签名团队和重签后的标识一致。

- 将音乐和同名歌词拷入「文件 → 我的 iPhone → SPlayer」，在资料库刷新。点底部播放栏打开播放页，点封面显示歌词，点歌词跳转。播放页底栏中间切换音频输出，下载在收藏旁
- 从右上角配置 NCM 会话，或在「设置 → 流媒体服务器」添加服务器。凭据保存在本机钥匙串。首次在前台打开「流媒体」并允许局域网访问
- 本机收藏、歌单和最近播放独立保存，NCM 操作同步到账号。冷启动恢复上次队列和位置，默认暂停。WebView 重建只同步状态
- 执行文末的真机验收。模拟器启动测试只覆盖空资料库、原生账号页和队列入口

### Phase 2 验收

- **在线音乐** 在搜索页切换 NCM、QM、KG。账号页支持 NCM 临时网页登录或手动会话，QM、KG 使用 Cookie。播放上报默认关闭，NCM 开启后需要完整网页会话。验证切换账号后旧请求不会覆盖新登录
- **外部目录** 在「资料库 → 外部目录」授权一个文件夹。播放时移除授权应停止播放，重新选择原路径后核对收藏和队列。测试系统撤权、云端未下载的文件和过期书签
- **离线音乐** 在播放页点下载，选择下载到本机或临时缓存。断网后从「资料库 → 下载」播放，清空缓存后下载应保留。缓存默认上限 256 MiB，按写入顺序淘汰。下载使用内置音源，流媒体获取原文件，试听片段不保存
- **音质与手势** 无线局域网默认高品，蜂窝默认标准，可在账号页调整。切换网络后从下一首生效。左右滑动封面或迷你播放栏切歌，上滑播放栏展开，下滑封面收起
- **插件** 账号页可启用一个本地 LX 脚本。仅支持 `musicUrl`，手动授权请求和媒体域名，播放地址还须属于内置媒体域名。脚本上限 512 KiB，独立运行时堆上限 16 MiB，单次取链最多 4 秒、6 次请求。验证超时、内存超限及未授权请求会回退到内置音源，暂停和切歌仍可用

### Phase 2.5 界面验收

- 对照桌面经典播放器，检查播放栏歌词、长标题滚动、封面淡入与暂停缩放、按钮切换和逐字高亮。竖屏点封面切换歌词，宽屏横置时左右并排，隐藏歌词后封面居中
- 缓慢上下拖动、短滑松手和中途取消，确认页面跟手且不会误切歌。开启「减弱动态效果」后确认保留点词跳转，关闭位移、缩放与滚动标题
- 真机确认前台手动切歌、收藏与切换播放模式有系统触感，自动连播不触发。断网搜索后重试，核对后台返回的进度、歌词与高亮

### Phase 2.6 音乐探索验收

- 对照桌面首页、搜索、歌手和合集页。检查问候、统计、推荐卡片、继续聆听、加载与空状态，离线时仍可打开资料库
- 在 NCM、QM、KG 搜索单曲、专辑、歌手和歌单，翻页后进入详情，再返回原分类与位置。快速切换平台或账号时不显示旧请求结果
- 从首页进入歌单或每日推荐，播放后从歌曲菜单或播放器进入歌手，再打开专辑。检查播放全部、下一首播放、加入队列和本机收藏

### Phase 2.7 我的音乐验收

- 在「资料库 → 我的音乐」登录 NCM，核对喜欢、创建与收藏的歌单、专辑、歌手和云盘。用测试歌单验证新建、重命名、增删歌曲和删除确认，切换账号后不能沿用旧列表操作
- 本机收藏与 NCM 喜欢分开。歌曲菜单可操作在线喜欢与歌单，云盘支持按歌曲、歌手或专辑筛选、播放和确认删除。新建的 NCM 歌单默认私密
- 在本机和外部目录按专辑、歌手或文件夹浏览。切换授权目录时保持播放，撤销当前歌曲的目录授权时停止。流媒体分别检查单曲、专辑、歌手与歌单
- 播放统计从此版本起记录实际播放次数、时长与近 90 天足迹，最常听按最近播放的 500 首不同歌曲排序。暂停、恢复和拖动进度不重复计次

### Phase 2.8 播放体验验收

- 在播放器右上角「…」打开播放设置，切换经典默认、全屏封面、全屏歌词和 AM 风格，对照桌面端检查横竖屏、切歌动效和减弱动态效果
- 在 NCM、QM、KG 搜索并预览歌词，确认后点词跳转，再恢复自动匹配。偏移每次调整 500 毫秒，正值提前，范围 ±60 秒。保留最近调整的 200 首歌的匹配信息与偏移，不保存歌词正文
- 在线音质仅对当前歌曲生效，手动切换绕过下载与缓存，实际音质取决于音源和账号权限。检查进度、暂停状态和播放次数不变
- 切换均衡器预设，调整十段频带、前级、音量均衡和音调。重启后核对布局、音效与每首歌的歌词设置
- 定时关闭可设 1 至 1440 分钟。锁屏验证到点立即暂停或播完本曲后停止，不能自动切歌。应用不退出，重启后计时清除

### Phase 2.9 设置与下载验收

- 从右上角齿轮打开设置。切换主题、布局、歌词字号、播放栏歌词和操作触感，重启后核对偏好。跟随系统时切换深浅色应即时生效
- 从歌曲菜单或播放器连续添加下载。在「资料库 → 下载」查看进度，测试暂停、继续、取消、失败重试及禁用蜂窝下载。队列最多 50 项，串行执行。重启后未完成任务暂停，继续时从头下载
- 分别核对下载和临时缓存占用。切换下载音质不影响播放音质。缩小缓存上限或清空缓存后，已下载歌曲仍可离线播放
- 在原生页面验证 LX 插件停用、重新授权和删除。保存多个流媒体服务器，切换或断开时隔离旧队列与离线文件。断开保留凭据，删除需确认

### Phase 2.10 列表、队列与搜索验收

- 长按歌曲进入多选，检查全选、反选、取消和批量加入本机收藏、本机歌单、下载或播放队列。在线搜索仅操作已加载的结果，其余列表的全选覆盖未翻到的分页。按歌名、歌手、专辑、时长排序并在列表内筛选，操作应命中选中的歌曲
- 在播放页直接展开队列，自动定位当前曲目。用长队列验证虚拟滚动、拖动跟手、重复歌曲排序与清空确认，收起后保留原页面和位置
- 检查最近 20 个搜索词的复用、单条删除和清空。输入时联想歌曲、歌手、专辑与歌单，快速切换关键词、分类及平台，核对过渡动效与过期结果隔离

### Phase 2.11 播放可靠性验收

- 在「设置 → 播放音源」切换预载、试听和自动跳过。预载与试听默认关闭。开启预载后，本地文件提前解码，在线曲目在剩余播放时间进入 20 秒时取链。切换音质、账号或队列后核对交接
- 下载或缓存损坏时按顺序尝试其余文件、已启用的 LX 插件和内置音源。链接失效或断流时同曲最多重新取链一次，从确认进度恢复，播放次数不增加
- 默认在单曲不可用 1 秒后跳过，连续失败满 5 首或一轮队列即停。断网、输出故障或目录撤权时保留当前曲目。锁屏测试等待期间暂停、快速切歌和旧曲事件迟到
- 播放页顶部不显示标题，底部用图标切换歌词、音频输出与倍速。核对双击不放大，进度拖动与歌词滚动正常

### Phase 2.12 歌词验收

- 从「设置」或播放页「…」进入「歌词设置」。切换默认引擎和 AMLL，检查字号、翻译、逐行与逐词音译、注音和播放栏逐字高亮。暂停、变速、横竖屏切换及后台返回后核对偏移和点词跳转
- 本地预览用「醒来的海」检查逐字 TTML，「未命名录音」检查无歌词。在线 TTML 默认关闭，开启后仅按 NCM、QM 的当前歌曲 ID 自动查询，错版保留原词。手动搜索、预览、确认及恢复自动匹配时核对当前曲目
- 打开「… → 复制歌词」，核对选行、反选、翻译与署名。复制原文应保留时间标记，切歌后旧选择失效

## 核心验证入口

在仓库根目录安装依赖后执行。

- **0A** 运行 `cargo check --locked -p audio-engine --no-default-features`。独立调用方使用 `audio_engine::playback::Playback`，桌面仍默认开启 `napi-binding`
- **0B** 用「文件」将至少两首歌拷入「我的 iPhone」下的「SPlayer」（验证版为「SPlayer Probe」），扫描并播放，再验证锁屏连播、打断和路由切换
- **0C** 在 Linux 上运行 `pnpm test:ios`，用真实业务包验证旧库迁移、NCM 搜索、流媒体列表和查询取消。HTTP 使用本地测试响应，不需要账号。随后运行 `bash scripts/test-pipewire.sh --ios` 验证本地连播、打断恢复、队列持久化、在线协议取链和解码、账号续期、离线播放、目录撤权和插件隔离。线上服务和真机表现需单独验证

## 进程与职责

**前后台始终由 `ios-core` 管理播放队列和播放意图。** 系统可以挂起或回收 WebContent 进程，播放控制无需移交。

```text
WebContent 进程
  Vue + Pinia + lyric-dom / AMLL
        ↕ window.api（命令、快照与事件）
App 进程
  Swift Bridge ───────────┐
  MPRemoteCommandCenter ──┴─→ ios-core / PlaybackController
                                  ↕ RuntimeHost
                              Rust 音频引擎、网络、存储
                              Swift 音频会话、锁屏信息、文件授权
```

`ios-core.bundle.js` 在 App 进程内的 `rquickjs` 工作线程运行，`PlaybackController` 是其播放入口。Rust 引擎提供实际播放状态、位置和曲目交接结果。Swift 将 `MPRemoteCommandCenter` 的命令送到同一入口，并根据已确认的状态更新 `MPNowPlayingInfoCenter`。

[后台音频模式](https://developer.apple.com/documentation/avfoundation/configuring-your-app-for-media-playback)支持锁屏播放。暂停、长时间断流或内存压力下，系统仍可能挂起或终止 App，不能依赖定时器常驻。

## 播放控制与恢复

### 从桌面端复用什么

| 现有实现                                                         | iOS 处理                                                                   |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `src/core/player/{events,index}.ts`                              | 提取曲终、单曲循环、随机重排、失败恢复和预载交接规则，由核心执行           |
| `src/stores/queue.ts`、`src/core/player/candidate.ts`            | 复用队列项与候选计算，核心保存实际顺序和洗牌前顺序                         |
| `src/services/{audioSource,nextTrackPreloader}.ts`               | 分离 Pinia、提示和 `window.api` 依赖，把音质、账号状态和可用数据源显式传入 |
| `src/services/playback.ts`                                       | 保留界面播放时间插值，供歌词和进度条使用                                   |
| `electron/main/services/{streaming/playback,neteaseScrobble}.ts` | 复用播放会话与上报规则，统一由引擎事件驱动                                 |

### 命令与快照

- **队列**由核心串行修改。每项使用独立的 `entryId`，允许同一首歌重复入队，保留 `PlaybackQueueItem` 的来源上下文。增删、移动、洗牌和模式变化递增 `queueRevision`。基于旧版本的编辑被拒绝，界面重新拉取快照
- **切歌**时取消与新目标冲突的取链和预载任务。异步结果提交前核对目标项、操作代次和最新暂停意图。按 `playbackGeneration` 过滤引擎事件，过渡完成后忽略上一曲迟到的 `ended`
- **预载**在当前曲播放期间进行。交接前检查候选、媒体身份、音质和 `refreshAt`，匹配时复用预载槽位。遇到 `sourceError` 时按错误类型从已确认的进度恢复，限制重试次数。无可用音源时停止并保留失败原因，避免整队循环重试
- **统计**从实际播放开始，每轮只结算一次。单曲循环开启新一轮，暂停续播和同曲换源保留本轮进度。预载、取消和失败的加载不记播放历史
- **快照**包含队列版本、当前队列项、播放模式、引擎代次、状态、位置、时长和倍速。长队列按同一版本分页读取。TypeScript 与 Bridge 使用毫秒，Rust 播放接口使用秒，在宿主边界转换

### 启动与重连

- **App 冷启动**时，核心从 SQLite 恢复队列、当前项、模式和最近进度，按用户设置决定是否播放。播放前重新解析音源。队列修改、切歌、暂停和进入后台时保存检查点，播放期间低频更新进度
- **界面重连**时，先订阅并暂存状态变更，再获取带序号的快照。只应用快照之后的变更，序号不连续时重新同步。可丢弃的进度和 FFT 帧不参与排序。WebContent 被回收时，Swift 通过 `webViewWebContentProcessDidTerminate` 重载页面，沿用同一重连流程

iOS 启动入口跳过桌面 `initPlayer()` 中的 IndexedDB 队列恢复、索引回写、预载监听和 `installPlayStats()`，也跳过 `src/main.ts` 的 `restoreLastTrack()`。重建界面不得触发重新加载歌曲或重复上报。

## Rust 音频引擎

### 先分离播放 API 与 NAPI

在 `native/audio-engine/` 内增加平台无关的播放接口，供桌面 NAPI 和 `native/ios-runtime/` 共用。

1. 将 `src/bindings/player/` 中的加载、Seek、预载、取消、设备重建和代次校验移入共享实现。将 `InnerPlayer::stream_info()` 返回的 `JsAudioStreamInfo` 改为核心类型，绑定层负责转换
2. 将 `napi`、`napi-derive`、`napi-build` 设为可选依赖，桌面默认开启 `napi-binding`。同步门控 `build.rs` 的 `napi_build::setup()`、`mod bindings` 和 `pub use bindings::*`
3. 保留 `cdylib` 并增加 `rlib`。iOS 宿主以 `default-features = false` 引用引擎，将播放、扫描和标签接口封装到 Rust 静态库，向 Swift 暴露 C ABI

### 输出与音频会话

仓库锁定的 [CPAL 0.18.2](https://github.com/RustAudio/cpal/releases/tag/v0.18.2) 已支持 iOS CoreAudio。优先在真机验证现有输出链路。

```text
本地文件 / HttpAudioSource → FFmpeg → 重采样与 DSP → PCM 缓冲
    → TransitionSource → 增益与静音处理 → CPAL → CoreAudio
```

- Swift 配置 `AVAudioSession` 的 `.playback` 类别和 `UIBackgroundModes = audio`，开始播放时激活会话。使用系统媒体音量和 `AVRoutePickerView`
- 打断开始时记录播放意图并暂停。仅在系统允许、打断前正在播放且用户未暂停或切歌时恢复。验证 CPAL 的自动恢复与 Swift 通知不会重复启动输出
- 耳机断开立即暂停。切换蓝牙、AirPlay 或车机后核对实际输出采样率与声道数，格式变化时重建输出并作废不兼容的预载缓冲
- 若 CPAL 无法满足真机要求，再实现 `AVAudioEngine` + `AVAudioSourceNode` 后端。沿用 `TransitionSource` 的 `begin_callback()`、曲目交接与 FFT 采样，按[协商的 PCM 布局](https://developer.apple.com/documentation/avfaudio/avaudioformat)填充缓冲。实时回调只消费预备好的样本，欠载补零，禁止阻塞、分配内存或调用 JS

## TypeScript 与宿主接口

### 按服务选择依赖

`ios/runtime/` 独立注册 iOS 支持的命令，按需引入 `electron/main/apis/`、流媒体适配器、歌词匹配、数据库迁移和查询。保留上游目录，纯逻辑需要跨端共用时再提取到 `shared/`。

桌面 `ipc/player.ts` 同时依赖托盘、窗口、媒体控制和预载服务。预载又通过 AutoMix 和歌曲缓存引入 `node:child_process`、`node:stream`。iOS 构建从业务入口排除这些桌面依赖，仅隐藏界面入口无法切断依赖链。

- 用 `ios/shims/` 适配路径、日志、配置和必要的 Node API。以解析后的模块路径匹配，覆盖 `./host-process` 等相对导入和 `zlib`、`node:zlib` 等不同写法
- CI 检查最终依赖图。未适配的 Node 内置模块、Electron、桌面 Worker 或 `.node` 进入产物时构建失败，并打印引入链
- 在真实 JS Runtime 中加载产物，验证 `Buffer`、URL、文本编码、定时器、`fetch`、`AbortSignal.timeout()`、`AbortSignal.any()`、`performance.now()` 及所需的 `Intl` 能力

### RuntimeHost

优先用 `rquickjs` 在 Linux 上验证业务包和 Rust 宿主，保留 `JavaScriptCore` 备选。两者都需要适配 Node API。包体、启动时间和内存以同一设备、同一播放场景的实测值为准。

核心工作线程独占 JS 运行时，处理命令、定时器和 Promise 任务。网络、解码、扫描和批量数据库操作由原生层异步执行，结果通过消息返回核心线程。取消请求时中止底层任务并丢弃迟到结果。分别设置线程栈和 [QuickJS 栈上限](https://docs.rs/rquickjs/latest/rquickjs/struct.Runtime.html#method.set_max_stack_size)，用实际业务包验证。

仅向可信核心注入 `__splayerHost`，按以下接口提供能力。

| 接口             | 职责                                                                                                      |
| ---------------- | --------------------------------------------------------------------------------------------------------- |
| `http`           | 原生 HTTP 请求、代理、超时、取消和流式落盘                                                                |
| `crypto`、`zlib` | 适配现有数据源所用的加密、随机数与压缩接口，使用桌面测试样例核对结果                                      |
| `fs`             | 沙盒路径解析、原子写入、目录扫描和外部文件授权                                                            |
| `sqlite`         | `rusqlite` 承接迁移与查询，覆盖 `get/all/run`、`pluck/iterate`、`pragma`、`exec`、事务及 `folder_visible` |
| `audio`          | 播放、预载、Seek、EQ、倍速、FFT、封面和标签                                                               |
| `opencc`         | 复用 `ferrous-opencc` 转换能力，隔离桌面 NAPI 绑定                                                        |
| `platform`       | Swift 提供 Keychain、音频会话、锁屏元数据、文件选择与受限的网页会话操作                                   |

保留桌面 SQLite 表结构与迁移逻辑。`better-sqlite3` 兼容接口仅同步执行短查询和短事务。大曲库同步分批写入暂存区，成功后一次发布，取消或失败时保留旧快照。后台查询使用隐藏目录配置快照实现 `folder_visible`，避免跨线程同步回调 JS。

### WebView Bridge 与移动端

iOS 复用 `shared/types/` 中的接口类型，在 `ios/bridge/` 独立实现 `window.api` 和订阅清理。桌面 preload 初始化依赖 `process`、`os` 和 `@electron-toolkit/preload`。iOS 在 Vue 启动前安装 Bridge，替换 `src/bootstrap.ts` 的窗口就绪握手，隔离设备枚举、快捷键和 `window.electron` 等桌面调用。

- Swift 校验 WebView 实例、[主框架和来源](https://developer.apple.com/documentation/webkit/wkframeinfo)，按白名单分发命令并校验参数。登录页和隐藏网页使用独立配置，不注入业务 Bridge
- 请求绑定页面会话和请求 ID。页面销毁时释放订阅、取消页面查询，已提交的播放操作继续执行。封面通过 `WKURLSchemeHandler` 处理 `cache://` 和 `streaming-cover://`，只允许读取当前曲目或已发布的列表项，鉴权留在核心
- `window.api.system.platform` 扩展为支持 `ios`。`MobileLayout.vue` 适配底部导航、MiniPlayer 与安全区。逐字歌词复用桌面 `DefaultLyrics.vue` 和 `PlayerBarLyric.vue`。核心触控区域至少为 `44 × 44 pt`
- 小封面使用 300 px 缩略图。原生端向可见页面提供当前封面的 64 × 64 取色样本，桌面取色算法无需跨域读取像素。仅展开播放页时使用静态封面模糊背景。界面隐藏时停止动画、FFT 计算与高频 UI 推送，核心继续消费播放进度和状态事件

## 数据源与存储

### 账号与在线音乐

- **凭据**覆盖流媒体密码、`database/sessions.ts` 中的 NCM / QM / KG 会话和其他登录令牌。凭据或其加密密钥存入 Keychain，数据库只存引用或密文。仅后台必需项评估使用 [AfterFirstUnlockThisDeviceOnly](https://developer.apple.com/documentation/security/ksecattraccessibleafterfirstunlockthisdeviceonly)。锁屏无法访问时保留原凭据，解锁后重试
- **NCM** 的 `song_url` 默认使用 `xeapi`。后台取链独立于 WebView。启用播放上报时，`legacy` 模式的 `scrobble` 使用网页会话，所需网页环境不可用时跳过并记录原因，不阻塞切歌。需要网页脚本的功能在独立、非持久化的 WebView 中运行
- **QM / KG** 复用协议模块，分别验证搜索、登录续期、取链和链接过期后的恢复
- **流媒体**复用 Subsonic / Navidrome、Jellyfin / Emby 适配器，沿用 `streaming://` 身份占位符。核心校验 `serverId`、`originalId` 和 `serverRevision`，后者对应服务器的 `mediaRevision`。账号或地址变化时隔离旧缓存、下载和预载。每次实际播放独立上报，预载和下载不上报
- **局域网**配置 `NSLocalNetworkUsageDescription`，用户在前台测试服务器连接时触发授权。首次访问发生在后台且权限未定时，系统会拒绝请求。授权和拒绝路径需按 [Apple TN3179](https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy) 在真机验证

### 本地音乐

配置和数据库放在 `Library/Application Support/SPlayer`，可再生成的缓存放在 `Library/Caches`。用户导入的音乐保存在 `Documents`，按需通过 `UIFileSharingEnabled` 和 `LSSupportsOpeningDocumentsInPlace` 开放给「文件」App。

桌面扫描器按文件路径生成曲目 ID。[应用更新可能改变沙盒绝对路径](https://developer.apple.com/library/archive/technotes/tn2285/_index.html)，因此 iOS 使用稳定的目录 ID 和相对路径生成曲目身份，CUE 分轨额外保留分轨标识。队列、歌单与扫描索引使用同一身份，实际读写时才解析绝对路径。

外部目录通过 `UIDocumentPickerViewController` 选择，目录 ID 关联[安全作用域书签](https://developer.apple.com/documentation/uikit/providing-access-to-directories)。扫描、预载和解码期间保持授权，最后一个使用者释放后结束访问。书签过期时尝试更新，授权撤销时提示重新选择，保留原曲目关联。

### 插件

复用 `lx-shim.ts` 的 LX 兼容逻辑，原生宿主校验授权域名、请求和播放地址。每个活跃插件按需创建独立 [Runtime](https://docs.rs/rquickjs/latest/rquickjs/struct.Runtime.html)，限制并发数、堆内存和执行时间。多个 [Context](https://docs.rs/rquickjs/latest/rquickjs/struct.Context.html) 共用同一 Runtime 时共享资源上限。

插件任务与播放控制分开调度，只能通过授权接口发起请求。超时或内存超限时取消宿主请求、销毁对应 Runtime，验证核心仍能切歌。同进程隔离无法防护原生崩溃。

## 目录与构建

```text
src/                     共享组件、移动布局与 iOS 启动入口
shared/                  跨端类型与纯业务规则
native/audio-engine/     共享播放 API、输出和桌面 NAPI 绑定
native/ios-runtime/      Rust 静态库、JS Runtime 与宿主实现
ios/runtime/             业务包入口、播放控制和构建脚本
ios/shims/               平台依赖适配
ios/bridge/              移动端 window.api 与消息协议
ios/App/                 XcodeGen 工程与 Swift 系统集成
```

在装有 Xcode 和 XcodeGen 的 Mac 上运行 `rustup target add aarch64-apple-ios aarch64-apple-ios-sim` 和 `bash ios/build.sh`。脚本生成 XCFramework，分别链接真机和模拟器目标，仅将真机应用打包到 `ios/build/SPlayer-unsigned.ipa`。只需真机包时运行 `bash ios/build.sh device`。也可用 Xcode 打开 `ios/App/SPlayerProbe.xcodeproj`，选择签名团队后运行。

## 实施顺序与验收

2.12 已覆盖基础播放与恢复、探索、资料库、设置、列表管理和歌词。2.13 至 2.16 按阶段补齐和验收。

| 阶段              | 交付与验收                                                                                                                                                           |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0A · Rust 解耦    | Linux 运行 `cargo check -p audio-engine --no-default-features`，独立 Rust 调用方验证加载、Seek、取消和预载。桌面运行 `pnpm test:native` 与 `pnpm build:native --dev` |
| 0B · 真机音频     | 完成双目标链接。用本地音乐验证锁屏连播、耳机拔出、来电期间手动暂停、蓝牙路由切换，再决定是否新增输出后端                                                             |
| 0C · 业务包       | 可与 0B 并行。在 Linux 的 `rquickjs` 中跑通数据库迁移、NCM 搜索与取链，验证超时、取消和迟到响应                                                                      |
| 1 · 首版侧载      | 接入移动布局、歌词、锁屏控制、Keychain、封面协议、NCM、流媒体和沙盒本地播放。真机完成下列首版验收                                                                    |
| 2 · 多音源接入    | 补齐 QM、KG、NCM 网页功能、外部目录、插件、下载与缓存、蜂窝音质和手势。验证授权撤销及插件超限时的播放行为                                                            |
| 2.5 · 界面与动效  | 对齐桌面经典播放器、歌词与播放栏，适配横屏、跟手拖动、触感和减弱动态效果                                                                                             |
| 2.6 · 音乐探索    | 首页推荐、分类搜索与分页、歌单、歌手及专辑详情、歌曲菜单和返回定位                                                                                                   |
| 2.7 · 我的音乐    | 在线喜欢与收藏、歌单管理、云盘、播放统计、本地目录与流媒体分类                                                                                                       |
| 2.8 · 播放体验    | 播放器布局、歌词匹配与偏移、音质切换、音效和定时关闭                                                                                                                 |
| 2.9 · 设置与下载  | 设置中心、偏好持久化、下载任务、缓存、插件与服务器管理                                                                                                               |
| 2.10 · 列表与搜索 | 多选与批量操作、列表筛选排序、队列拖动与定位、搜索历史和实时联想，见上文验收项                                                                                       |
| 2.11 · 播放可靠性 | 自动换源、失败恢复、预加载与播放策略。弱网、链接失效和连续切歌时核对曲序与播放意图                                                                                   |
| 2.12 · 歌词       | 歌词引擎切换、AMLL 与 TTML、翻译和罗马音独立开关、复制与显示设置。核对逐字同步与缺失时回退                                                                           |
| 2.13 · 在线音乐   | 私人 FM、评论、个性化推荐、云盘上传与匹配。验证账号隔离、权限与失败重试                                                                                              |
| 2.14 · 高级播放   | 动态背景、频谱、AB 循环与音频信息。核对循环边界、后台停绘和减弱动态效果                                                                                              |
| 2.15 · 管理与扩展 | 标签、封面与歌词编辑，下载续传与后台下载，多插件优先级、扫码登录与账号管理。评估 Last.fm、分享和听歌识曲                                                             |
| 2.16 · 综合验收   | 逐页对照桌面视觉与动效，回归长列表、内存、能耗、冷启动和锁屏稳定性                                                                                                   |
| 3 · 可选增强      | 评估 Metal 背景、灵动岛与 Live Activity、跨端歌单与播放记录同步、Core ML 人声分离和 AutoMix                                                                          |

首版排除桌面专属窗口、托盘、全局快捷键、录音、AI Worker、本地 HTTP/WS 和 MCP 服务。真机验收以用户可观察的结果为准。

- 锁屏连续播放 30 首，确认曲序、封面、进度与播放记录一致，期间无需 WebView 参与
- 在取链、曲终和随机队尾切换前后台，穿插耳机切歌，确认旧请求不会覆盖新曲，单次播放不会重复结算
- 播放中回收 WebContent，确认音频不中断，重建后曲目和进度一致。单独终止 App 再冷启动，确认能从检查点恢复
- 在锁屏状态模拟链接过期、弱网和局域网中断，确认恢复或停止符合预期，凭据不会被清空
- 覆盖安装后核对本地曲目、歌单与收藏关联。在同一设备记录包体、冷启动耗时、前后台内存和连续播放能耗
