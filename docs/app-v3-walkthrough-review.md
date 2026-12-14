---
title: "Local AI MD Reader · V3 全量页面、交互与逻辑走读评估报告"
date: "2026-12-11"
branch: "feat/pure_v3 (47404bc)"
platform: "Android 真机全链路实拍（1200×2670 · 暖纸主题 · app.logo.localaimdreader）"
overview_image: "./app-all-screens-overview-v3.png"
---

# Local AI MD Reader · V3 全量页面、交互与逻辑走读评估报告

> 本文档基于 **最新构建并运行于安卓真机的 V3 移动端（`feat/pure_v3`，提交 `47404bc`）**，结合 **26 屏真机端到端实拍走读** 与 **全量移动端源码逐行审计** 完成。所有操作均保持零破坏（未删改任何用户本地 SAF 文档与词音缓存）。

---

## 一、V3 全量页面走读全景大图（26 屏实拍）

![Local AI MD Reader V3 全量页面与交互走读全景图](./app-all-screens-overview-v3.png)

- **高清拼接全景图**：[app-all-screens-overview-v3.png](./app-all-screens-overview-v3.png)（2938×6148 PNG，按 4 大产品域分组排列）
- **单屏原图目录**：`docs/screenshots-v3/`（26 张 1200×2670 真机实拍原图）

---

## 二、当前版本整体评价（相比 V1/V2 的跃迁）

先把 26 屏摊开纵览，V3 这次大版本的减法与体验升级含金量极高：

1. **信息架构真正收敛成型**：移除独立文件目录 Tab，整合为 `资料（最近 | 目录）` + `读` + `听` + `设置` 4 槽底部导航；文档工作台从 3 模式割裂合并为「看/听一体 + 专注编辑」，纯听全屏页新增「待命态（Standby）」，主链路缩短 1–2 步。
2. **V1/V2 历史硬伤全面清零**：SAF 根目录空态与双斜杠路径已修复；`PronunciationDictModal` 顶部 SafeArea 撞状态栏已修复；设置中心从 3.5 屏压进 **1 屏**；全应用矢量图标（`AppIcons`）替换完成；方案 B 窗口化切片 + 零闪现淡入 + 应用内底部 Toast 胶囊全部落地。
3. **产品质感与差异化已达成熟水准**：暖纸主题配色克制耐看，纯听页与阅读页接近微信读书级沉浸感；「字幕点击英文词原地纠音（`WordFixSheet`）」+ 离线 24kHz Kokoro + 后台定时淡出已形成完整差异化闭环。

但经过本轮 **真机 26 屏走读 + 源码级状态流审计**，我们仍发现 **6 处必须优先修复的 P0 逻辑 Bug**、**6 处明显影响日常手感的 P1 交互摩擦**，以及 **6 处 P2 视觉与微交互打磨项**。

---

## 三、全量页面与弹窗走读清单（4 大域 · 26 屏）

### 分组 01 · 资料库、目录、搜索与整理弹窗（9 屏）

| 编号 | 页面 / 状态 | 实拍截图 | 当前实现与交互逻辑 | 本轮走读发现的问题 |
| --- | --- | --- | --- | --- |
| **P01** | **资料 · 最近** | [01_library_recent.png](./screenshots-v3/01_library_recent.png) | 顶栏 4 控件（搜索/同步/粘贴/＋）+ `最近 \| 目录` 子标签 + `选择` 入口；按置顶 → 最近交互 → 未打开排序；单卡点正文进阅读，点 `听读` 进看听一体 | 元信息带进度时日期被截断（`读至 第 83/317 段 · 10,467 字 · ...`）；根目录文件仍重复显示一行 `localaireader` 路径 |
| **P01-M** | **资料 + MiniPlayer** | [01b_library_miniplayer.png](./screenshots-v3/01b_library_miniplayer.png) | 仅在资料 Tab 显示紧贴底栏的 56dp MiniPlayer（含细进度条、播/停、`×` 关闭）；列表中正在播/暂停的卡片同步高亮 | 高亮卡片底色与内部图标块/`已暂停`徽标/`听读`胶囊同为浅绿（`accentSoft`），**对比度偏低、几乎融为一体** |
| **P01-D** | **资料 · 目录** | [02_library_directory.png](./screenshots-v3/02_library_directory.png) | 可横向滚动面包屑 + 右侧快捷 `新建目录`；文件夹置顶，支持长按/右侧 `⋯`（置顶/重命名/删除）及左滑删 | 文件夹有 `⋯` 快捷管理菜单，而**单个文件缺少 `⋯` 菜单且不支持重命名**；已绑定 SAF 时移动本地笔记/导入音频会静默失效 |
| **P01-S** | **全局搜索** | [03_library_search.png](./screenshots-v3/03_library_search.png) | 展开输入框实时跨目录检索文件夹与文档，命中目录点击直达目录视图 | 搜索输入框**缺少行内清空 `×` 按钮**；搜索态下长按进多选会隐藏搜索栏但保留隐藏过滤条件 |
| **D01** | **左滑单删** | [04_library_swipe_delete.png](./screenshots-v3/04_library_swipe_delete.png) | 原生 `PanResponder + Animated` 跟手左滑露出红色 `删除` 块，单行互斥，点卡片先收起，点删除直接执行 | 卡片右圆角与红色块交界有细小三角露底；**关闭态下 `删除` 按钮在无障碍树中仍保持 `clickable=true`** |
| **D02** | **多选批量管理** | [05_library_batch_select.png](./screenshots-v3/05_library_batch_select.png) | 顶栏切为 `取消 \| 已选 N 项 \| 全选`，底栏切为 `置顶 \| 移动到 \| 删除 (N)` | 选中态卡片的 `MD` 图标底色与卡片选中底色完全重合导致方框“消失”；多选态下 `最近 \| 目录` 仍可点击切换 |
| **M01** | **移动到目录** | [06_modal_move_folder.png](./screenshots-v3/06_modal_move_folder.png) | 展示完整目录树并置灰「当前所在」，支持顶栏内联 `新建目录` 创建并直接移入 | Bottom Sheet 未叠加 `insets.bottom`，底部条目贴近系统手势小白条 |
| **M02** | **粘贴长文新建** | [07_modal_quick_paste.png](./screenshots-v3/07_modal_quick_paste.png) | 打开自动检测剪贴板字数 + `一键读取剪贴板` + 键盘避让 + `保存并阅读` / `保存并听读` 双出口 | 整体体验非常顺滑；底部按钮同样贴近手势导航栏 |
| **M03** | **顶栏 ＋ 新建菜单** | [08_modal_create_menu.png](./screenshots-v3/08_modal_create_menu.png) | 统一收纳：粘贴长文 / 空白笔记 / 新建子文件夹 / 导入音频 / 更换关联目录 | 首项「粘贴长文新建」与顶栏主色 `粘贴` 胶囊轻度重复；底卡紧贴手势条 |

---

### 分组 02 · 沉浸阅读与专注编辑工作台（6 屏）

| 编号 | 页面 / 状态 | 实拍截图 | 当前实现与交互逻辑 | 本轮走读发现的问题 |
| --- | --- | --- | --- | --- |
| **P02** | **纯阅读态** | [09_workspace_pure_read.png](./screenshots-v3/09_workspace_pure_read.png) | 零顶栏沉浸画布 + 方案 B 窗口化切片（`[-12, +36]`）+ 110ms 淡入；底部 34dp 轻提示 `↑ 上滑显示工具栏` + `83 / 317` | 单击正文直接开播而非唤出菜单，与微信读书习惯存在心智冲突；新用户不易发现“上滑底栏/侧滑返回唤出菜单” |
| **P02-M** | **呼出阅读菜单** | [10_workspace_menu_open.png](./screenshots-v3/10_workspace_menu_open.png) | 悬浮顶栏（`<` 返回 / 标题与字数 / `收起`）+ 底部 4 键工具栏（`目录 / 排版 / 编辑 / 听读`） | 底部工具栏为文档流内替换（60dp 替换 34dp），开关菜单时正文底行会有 26dp 高度跳动 |
| **M04** | **统一文档目录** | [11_workspace_toc_sheet.png](./screenshots-v3/11_workspace_toc_sheet.png) | 仅高亮当前章节并带 `▶` 标记；阅读态点目录只跳转不强播，播放态点目录无缝跳播 | ① 副标题 `{title} · 15 节` 在长标题下把 **`· 15 节` 截断丢失**；② 文档全为 `###` 时整体左缩进 `40dp`，浪费大量横向空间 |
| **M05** | **外观与排版** | [12_workspace_typography.png](./screenshots-v3/12_workspace_typography.png) | 3 套主题（浅灰护眼 / 暖纸阅读 / 夜间深色）+ 字号（13–24px）+ 行距（1.5x / 1.75x / 2.0x） | 交互干净直观；缺少底部安全区留白 |
| **P02-V** | **看/听一体态** | [13_workspace_listening.png](./screenshots-v3/13_workspace_listening.png) | 保留完整 Markdown 富文本排版 + 当前段浅绿底与左侧竖条 + `正在朗读` + 英文词 `纠音` 胶囊 + 底部 `MiniPlayer` | **严重发现性缺口**：底部切换为 `MiniPlayer` 后，全屏无任何 `<` 返回键或“上滑呼出目录/排版/编辑”的提示；左竖条因 `borderRadius` 叠加 `borderLeftWidth` 在两端有轻微弯钩 |
| **P02-E** | **专注编辑态** | [14_workspace_edit.png](./screenshots-v3/14_workspace_edit.png) | 默认居顶显示 + 顶栏 `完成 / 标题字数 / 保存` + 底部 `粘贴 / H 标题 / B 粗体 / 回顶 / 收起键盘` | ① 界面缺少「取消/放弃修改」按钮（`< 完成` 会自动保存）；② 侧滑返回无改动时直接退出工作台而非回阅读态，有改动时 Alert 缺「保存并退出」；③ `B 粗体` 插入 `****` 后光标未落入中间；④ 同日等长编辑触发 `getSpeechDocument` 缓存陈旧 |

---

### 分组 03 · 纯听全屏播放器与播控抽屉（6 屏）

| 编号 | 页面 / 状态 | 实拍截图 | 当前实现与交互逻辑 | 本轮走读发现的问题 |
| --- | --- | --- | --- | --- |
| **P03** | **纯听 · 待命态** | [15_audio_standby.png](./screenshots-v3/15_audio_standby.png) | 未开播时点底栏 `听` 直接展示上次断点书封、章节、字幕与可点英文词，`▶` 一键续听 | **真机实拍 P0 Bug**：待命态读取 `EMPTY_PLAYBACK` 硬编码 `1.25x`（`约剩 29 分钟`），而非用户设置的 `1.0x`（点播放立刻跳回 `1.0x · 约剩 37 分钟`） |
| **P03-P** | **纯听 · 播放态** | [16_audio_playing.png](./screenshots-v3/16_audio_playing.png) | 呼吸声波 + 英文词下划线直点纠音 + 4 工具键 + 跟手拖动进度条（带段号/章节预览气泡）+ 5 键播控 + 下滑收起 | 顶栏亮/暗切换按钮仅在 `dark ↔ light` 切换，**暖纸用户点一下夜间再切回会丢失暖纸主题**；外部音频待命态 `⏮/⏭` 未置灰但无效 |
| **M06** | **原地一键纠音** | [17_audio_word_fix.png](./screenshots-v3/17_audio_word_fix.png) | 自动提取当前句英文词条芯片 + 原词/期望读法输入 + `一键按字母拆开` + `试听当前词音` + `保存纠音并重播本段` | **P0 逻辑 Bug**：后台播放切段时 `useEffect` 依赖 `tokens` 会瞬间清空用户正在输入的读法；保存后调用 `clearCache()` 清空整份文档全部 WAV 缓存 |
| **M07** | **定时关闭** | [18_audio_timer_sheet.png](./screenshots-v3/18_audio_timer_sheet.png) | 6 档刻度（`关/15/30/45/60/90`）+ `播完本段后关闭` + `上次定时时间`，锁屏 3 秒淡出 | 交互扎实清晰，为全应用完成度最高模块之一 |
| **M08** | **语速刻度** | [19_audio_speed_sheet.png](./screenshots-v3/19_audio_speed_sheet.png) | `0.75 / 1 / 1.25 / 1.5 / 1.75 / 2` 六档原生倍速 | 受 `EMPTY_PLAYBACK` 硬编码影响，在待命态里切换倍速后，弹窗内选中态与播放器文字均不会刷新 |
| **M09** | **统一音色弹窗** | [20_audio_voice_sheet.png](./screenshots-v3/20_audio_voice_sheet.png) | 8 款精选音色按女/男/EN 头像区分 + 每行独立 `▶ 试听` + 点整行切换 | **P0 严重 Bug**：在播书状态下点右侧 `▶ 试听` 会触发 `onTelemetry` 把正在听的书的断点覆盖归零为 `第 0/1 段`；且试听无进行中状态指示 |

---

### 分组 04 · 1 屏设置中心与词音库二级页（5 屏）

| 编号 | 页面 / 状态 | 实拍截图 | 当前实现与交互逻辑 | 本轮走读发现的问题 |
| --- | --- | --- | --- | --- |
| **P04** | **设置首页（1 屏）** | [21_settings_main.png](./screenshots-v3/21_settings_main.png) | 4 组高密度卡片（语音与朗读 / 外观 / 文件与缓存 / 关于与诊断），整页无滚动即可看全 | 布局极为清爽克制；`临时语音缓存` 缺少上限档位调节（代码已有 `ephemeralLimitMb` 字段但未暴露） |
| **P04-E** | **朗读清洗展开** | [22_settings_expanded.png](./screenshots-v3/22_settings_expanded.png) | 3 档模式（语义流畅/精简播报/原文直读）+ 4 个开关（单击段落防误触 / 斜杠拆分 / 符号自然化 / 代码占位） | 样式干净对齐；`speakTablesAsNaturalLanguage` 字段已定义未统一收口到此处 |
| **P04-S1** | **已缓存词音** | [23_dict_cache_tab.png](./screenshots-v3/23_dict_cache_tab.png) | 修复顶部 SafeArea 撞栏；搜索框 + `+ 预录` 按钮；首屏展示 7.5 词，行内 `▶ 听 / 重录 / 删` | 搜索框缺行内清空 `×`；删除单条词音无确认而删除单条规则有确认，策略不统一 |
| **P04-S2** | **自定义读法规则** | [24_dict_rules_tab.png](./screenshots-v3/24_dict_rules_tab.png) | 新增/编辑规则表单 + 一键拆字母 + 试听 + 区分大小写 + 规则列表 | **P0 Bug**：点规则行内 `▶ 听` 调用 `previewVoice` 未传 `overrideVoiceId`，会直接清空当前在播书籍并留下 `"音色试听"` 幽灵 MiniPlayer |
| **P04-S3** | **服务配置展开态** | [24b_dict_config.png](./screenshots-v3/24b_dict_config.png) | 顶栏右侧 `服务配置` 展开英文清晰朗读开关 + DeepSeek API Key 加密输入 | 保存 API Key 时因 `useEffect` 依赖 `deepseekApiKey`，会强制把 Tab 重置回 `已缓存词音`；缺清空 Key 或明文切换入口 |

---

## 四、核心问题优先级评估与针对性优化方案

### 4.1 【P0 · 立即修复】6 处真实逻辑 Bug（影响数据安全与核心体验）

| # | 问题 | 根因定位 | 推荐修复方案 |
| --- | --- | --- | --- |
| **1** | **音色试听覆盖在播书籍进度 / 规则试听制造幽灵播放器** | [useReaderController.ts:457-506](../apps/mobile/src/state/useReaderController.ts#L457-L506) & [1563-1585](../apps/mobile/src/state/useReaderController.ts#L1563-L1585)：试听复用主 `startStreaming` 流，但 `onTelemetry` 未区分试听态，直接将 `0 / 1` 写回当前书籍 SQLite 断点；规则试听还会把 `activePlaybackItemId` 置空并将标题设为 `"音色试听"` | 增加 `isAuditioningRef`（或原生层区分 `auditionText` 独立通道）：试听期间严禁写入任何文档进度、严禁覆盖 `activePlaybackItemId`/`activeTitle`，试听结束后自动恢复空闲或暂停态 |
| **2** | **待命态（Standby）语速硬编码 `1.25x` 且修改不刷新** | [types.ts:136](../apps/mobile/src/types.ts#L136) `EMPTY_PLAYBACK` 写死 `1.25`；[useReaderController.ts:394](../apps/mobile/src/state/useReaderController.ts#L394) 空闲时直接返回该常量 | 空闲态返回 `{ ...EMPTY_PLAYBACK, playbackSpeed: settings.playbackSpeed }`，同时 `AudioPlayerScreen` 兜底使用 `settings.playbackSpeed` |
| **3** | **后台切段导致 `WordFixSheet` 正在输入的读法被清空** | [WordFixSheet.tsx:85-93](../apps/mobile/src/components/WordFixSheet.tsx#L85-L93)：`useEffect` 依赖动态变化的 `tokens`，切段即重置输入状态 | 打开弹窗瞬间将当前 `sentenceText` 快照到内部 state（仅在 `visible` 由 `false → true` 时初始化），并校验无 API Key 且未改动读法时给出明确 Toast 提示 |
| **4** | **同日等长编辑触发 `getSpeechDocument` 缓存陈旧** | [useReaderController.ts:353](../apps/mobile/src/state/useReaderController.ts#L353) + [types.ts:169](../apps/mobile/src/types.ts#L169)：`updatedAt` 粒度仅到“天”（`YYYY-MM-DD`），同日改错别字不触发重新切段 | 缓存键改用 `item.fileModifiedMs`（毫秒时间戳）+ 简单内容指纹（或直接比对缓存对象中的 `rawContent === content`） |
| **5** | **SAF 绑定态下移动本地笔记 / 导入音频静默失效** | [useReaderController.ts:242](../apps/mobile/src/state/useReaderController.ts#L242) & [289](../apps/mobile/src/state/useReaderController.ts#L289)：构建 `items` 时硬编码覆盖了 `doc.folderPath` 和 `aud.folderPath` | 优先使用已保存且存在于 `folderMap` 中的 `doc.folderPath` / `aud.folderPath`，仅在空值或路径失效时回退默认目录 |
| **6** | **编辑内置示例文档保存后工作台突然丢失关闭** | [useReaderController.ts:304](../apps/mobile/src/state/useReaderController.ts#L304) & [773-786](../apps/mobile/src/state/useReaderController.ts#L773-L786)：保存示例文档后新增 `local:` 记录，导致 `sample:` 被整体隐藏，当前 `overlay.itemId` 失效 | `saveDocument` 返回创建后的 `newItemId`，工作台收到后无缝把 `overlay.itemId` 切换到新 ID |

---

### 4.2 【P1 · 高收益体验优化】6 项交互与心智打磨

1. **打通「看/听一体态」的阅读菜单发现路径（解决最大上手门槛）**
   - 在 `DocumentWorkspaceScreen` 处于播放态（底部显示 `MiniPlayer`）时，在 `MiniPlayer` 顶部加一根 `32×3dp` 居中轻抓手条，或在文档页内为 `MiniPlayer` 增加一个紧凑的 `☰`（阅读菜单）入口按钮，让用户一眼能找到返回 `<`、目录、排版、编辑；
   - 将 `menuBottomBar` 改为 `position: "absolute", bottom: 0`（与 `overlayTopBar` 保持一致），消除呼出/收起菜单时正文底部 26dp 的跳动；
   - 可考虑在设置里增加「点击正文操作：点击朗读（默认）/ 点击唤出菜单（长按朗读）」，兼容微信读书重度用户的直觉。

2. **补齐编辑态的返回闭环与快捷插入手感**
   - 编辑态左上方区分「`取消`（有改动弹确认放弃，无改动直接回阅读态）」与右上「`完成/保存`」，或保留 `< 返回` + 右上 `保存`；
   - 统一硬件侧滑返回行为：无改动时**回到阅读态**而非直接退回资料库；有改动时弹窗补齐 3 选项（`继续编辑` / `放弃修改` / `保存并退出`）；
   - `B 粗体` 按钮插入 `****` 后把光标定位在 `start + 2`（`**|**`），或对已选文本自动包裹 `**选中内容**`；长文输入改为非受控光标（仅在点快捷按钮/回顶时命令式定位），避免中文 IME 拼音输入跳光标。

3. **补齐单文件整理能力与多选/搜索边界隔离**
   - 为文件卡片补齐「重命名」（复用已有 `NativeSafFs.renameDocument`）和单文件快捷操作（如长按/轻触菜单提供：置顶、重命名、移动到、删除，或把长按保持多选、左滑增加「更多/置顶」）；
   - 搜索框（资料页 & 词音库）统一补行内 `×` 清空按钮；
   - 搜索态进入多选时，在多选顶栏下方保留只读筛选提示条（如 `当前筛选：“SOP” · 共 1 项`）；多选态下锁定 `最近 | 目录` 切换（或切换时清空/提示已选项）。

4. **全量 Bottom Sheet 统一接入 `useSafeAreaInsets().bottom`**
   - 为 `Modals.tsx`、`AudioPlayerScreen.tsx`、`WordFixSheet.tsx` 的底部抽屉统一加上 `paddingBottom: Math.max(insets.bottom + 14, 24)`，彻底告别全面屏底部手势条贴边拥挤感。

5. **纯听页主题记忆与局部缓存失效**
   - 记录用户上一次非深色主题（`light` 或 `paper`），在纯听页切换夜间再切回时准确还原为暖纸；
   - `WordFixSheet` 纠音时仅清理包含该词或当前段的缓存，而非调用 `clearCache()` 暴力清空整本 100MB 临时语音缓存。

6. **词音库 Tab 稳定性与试听反馈**
   - `PronunciationDictModal` 的 `useEffect` 拆分为「仅 `visible` 打开时重置 `activeTab`」与「同步 `apiKeyDraft`」，避免保存 Key 被踢回第一 Tab；
   - 统一 `VoicePickerSheet` 试听中的高亮态（如显示 `试听中...` 或停止图标）。

---

### 4.3 【P2 · 视觉精修清单】6 处即改即美的细节

1. **高亮/选中卡片内部徽标反色提亮**（`LibraryScreen.tsx`）：当 `isSelected || isActivePlaying` 时，左侧 `MD`/声波方框、右侧 `听读` 胶囊与 `已暂停` 徽标底色改用 `palette.surface`（而非与卡片撞色的 `palette.accentSoft`）。
2. **`TocSheet` 相对缩进与节数防截断**（`Modals.tsx`）：计算 `minLevel = Math.min(...headings.map(h => h.level))`，以 `(h.level - minLevel) * 14` 缩进；副标题拆为左 `flex: 1` 文档名 + 右固定 `共 N 节`。
3. **资料卡片元信息精简**（`LibraryScreen.tsx`）：进度改简写 `读 83/317` / `听 35/317`，避免把更新日期挤成 `...`；`最近` 列表仅在文件位于子目录时显示相对路径，根目录文件省略冗余路径行。
4. **`SwipeableRow` 细节完善**（`SwipeableRow.tsx`）：红色背景块向左多延伸 16px 垫在卡片圆角后消除三角缝隙；关闭态设置 `accessible={isOpen}` / `importantForAccessibility={isOpen ? "yes" : "no-hide-descendants"}` 消除无障碍树误触。
5. **听读高亮段左侧竖条渲染优化**（`DocumentWorkspaceScreen.tsx`）：将 `borderLeftWidth: 3.5` 改为卡片内绝对定位 `width: 3.5` 竖条（配合 `overflow: "hidden"`），消除 Android 圆角边框弯钩。
6. **顶栏 `+` 菜单排序去重**（`LibraryScreen.tsx`）：将「新建空白笔记 / 新建子文件夹 / 导入本地音频」提至前列，弱化与顶栏主按钮重复的「粘贴长文新建」。

---

## 五、建议的 V3.1 收尾修复节奏（2 轮极速落地）

- **Sprint 1（约 0.5 天 · 清零 6 个 P0 逻辑 Bug）**：隔离试听通道防止覆盖书籍断点 → 修复 Standby 语速硬编码 → 冻结 `WordFixSheet` 词句快照 → 修复 `getSpeechDocument` 缓存键 → 修复 SAF 下本地文档/音频移动路径 & 示例文档保存 ID 切换。
- **Sprint 2（约 0.5 天 · P1/P2 质感收官）**：补齐看/听态菜单呼出提示与悬浮底栏 → 编辑态补取消/三项返回与粗体光标 → 全量 Sheet 补底部安全区 & 搜索清空 `×` → 修复暖纸主题切换记忆、`TocSheet` 相对缩进与高亮卡片徽标对比度。
