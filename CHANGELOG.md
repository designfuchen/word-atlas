# Changelog / 更新日志

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 约定。

## [Unreleased]

### Added
- **网页端学习与交互旗舰体验**：
  - **2 分钟可选自适应词汇量定级小测（#22）**：跨 A1–C2 共 18 词渐进评估，估算词汇量与推荐起点等级，支持一键设为学习起点并生成 1080×1350 黑金定级分享海报 PNG。
  - **90 天星光学习热力图 & PWA CEFR 分级离线包下载器**：「我的」页新增 91 天星光学习日历（含活跃天数与最长连胜），以及按 A1–C2 一键预缓存词条与音频的离线包管理器（带进度条、取消与存储用量估算）。
  - **拼写容错模糊搜索 & 图鉴状态筛选**：引入有界 Damerau-Levenshtein 拼写容错兜底（如搜 `enviroment` 命中 `environment`）；图鉴页支持「未学 / 学习中 / 已掌握 / 收藏 / 错词本」全状态筛选，并支持从首页或图鉴一键开启「错词本突击复习」。
  - **词卡手动「标熟 / 早就认识」 & 练习快删（#63）**：词卡详情页支持一键标熟（仅排除手动标熟词，保留 FSRS 自动达标词复习）与动态 `<title>`；练习页新增「回删一词（`Ctrl/Alt+Backspace`）」「清空重打（`Esc`）」及快捷键提示栏。
  - **原生 IndexedDB 无感持久化 + FSRS `revlog`**：将全量进度异步镜像至零依赖 IndexedDB（`localStorage` 撞配额时无缝兜底，同步记录首次作答 `revlog`），同时默认关闭首次点击环境声偷跑（省约 2 MB 流量）、移除移动端高开销 `<feTurbulence>` 滤镜并补齐 `192×192` PWA 图标。
  - **拼写字符级 Diff 纠错对比（#64）**：学习与练习模式答错/看答案时逐字符红绿对比拼写差异。
  - **灵活学习节奏（#65）**：今日页支持「只学新词 / 只复习 / 混合旅程」，设置页支持 1–100 自定义每日新词量，待复习计数每 60 秒及切回前台自动刷新。
  - **后台「磨耳朵连播」与原生 Media Session API（#81）**：图鉴页新增按当前筛选列表连播模式，基于单 `HTMLAudioElement` `ended` 事件无感衔接，支持桌面/锁屏媒体控制且最小化不中断。
  - **词卡知识图谱速查**：详情页例句支持即点即查 Popover（内置词形还原与发音预览），近义词/反义词命中词库后直接可跳转。
  - **3D 星图搜索候选浮层（#69）**：星图模式下搜索词条实时展示前 5 个匹配词与聚焦跳转。
  - **导出 Anki CSV**：在「我的」页面支持一键将已学与收藏词条导出为带标签的 Anki CSV 文件。
  - **Playwright E2E 冒烟测试套件**：新增 `e2e/smoke.spec.mjs` 与 `npm run test:e2e`，覆盖桌面与 `375×812` 移动端全部 6 条核心路径。
- **CI/CD & 治理**：
  - 在 `.github/workflows/check.yml` 中新增 Python 脚本单元测试（`test_package_public.py`）。
  - 新增 `.github/workflows/pages.yml`（支持手动触发部署到 GitHub Pages）。
  - 新增 `.github/dependabot.yml`（每周检查 `npm` 与 `github-actions` 依赖更新）。
  - 将 `.github/ISSUE_TEMPLATE/` 升级为结构化 YAML Issue Forms（`bug_report.yml`、`content_fix.yml`、`feature_request.yml`、`config.yml`），自动打标并引导至 Discussions 与安全报告通道。
- **社区与开源文档**：
  - 新增 `CODE_OF_CONDUCT.md`（Contributor Covenant 2.1）、`CITATION.cff` 与 `CHANGELOG.md`。
  - 在 `README.md` 与 `README.en.md` 中新增顶部状态徽章、社区生态展示与本地运行排障提示。
  - 在 `package.json` 中新增 `format:check` 与 `test:py` 脚本，并将 `pack:public` 默认输出路径改为通用的 `../word-atlas-public`。
  - 在 `docs/deployment.md` 中补充扁平 Nginx 缓存规则、`VITE_ATLAS_BASE_URL` 远程 CDN 媒体分离、端口 `5188` 冲突排障与 IPv6/本地回环安全说明。

### Changed
- **音频生成管线迁移与加固**：
  - 将 `scripts/atlas/gen_word_audio.py` 与 `gen_sentence_audio.py` 默认声线从即将于 2026 年 12 月 31 日退役的 ElevenLabs `Alice`/`Sarah` 迁移至官方替代声线 `Alicia`（UK）与 `Talia`（US），并支持 `ELEVENLABS_VOICE_UK` / `ELEVENLABS_VOICE_US` 环境变量与 `--voice-uk` / `--voice-us` 命令行参数覆盖。
  - 为 `credits_left` 添加重试与容错处理，避免瞬时网络抖动中断整批合成任务。
  - 修复 `gen_sentence_audio.py` 多线程访问和修改 `alive` 账号列表的竞态问题。
- **授权与文档完善**：
  - 在 `CONTENT_LICENSE.md` 明确 `public/sfx/` 同样遵循 CC BY 4.0 许可，并补充新旧声线来源说明。
  - 在 `docs/dataset.md` 补充 `media` 位标记 `16` 及 `public/atlas/audio/ex2/<id>.mp3` 文档。
  - 修复 `README.en.md` 音频样本链接，指向可直接播放的在线地址。
- **仓库瘦身**：清理 `docs/assets/` 中 7 个未被任何文档或页面引用的冗余媒体文件，减少约 21.85 MiB（22.91 MB）体积。

### Fixed
- 修复练习模式输入与键盘交互、拼写双拼容错、跳过与正确率统计问题（#60）。
- 修复日期/星期词卡插画映射问题（#59）、拼写输入溢出（#80）与播放发音后焦点丢失（#79）。
- 修复测验选项洗牌种子偏差（#82）、干扰项词义匹配（#12）、听写重播按钮（#10）与练习词池筛选（#14）。
- 支持搜索词条全部中文义项而非仅首义项（#40），并按词形变化匹配例句词头。
- 修复 UI 音效淡出截断、跨标签页本地存储覆盖、配额重试（#13）、备份版本校验（#15）、会话校验（#11）及分享卡学习计数问题。
- 加固 `scripts/package_public.py` 输出目录保护机制并补充单元测试（#18），并将白名单扩展至新增社区治理文件。

## [1.0.0]

### Added
- 开源初版发布：7,298 个 CEFR A1–C2 雅思词条、14,596 条原创双语例句、7,298 幅 512px WebP 插画与 22,905 段英美/例句音频。
- 基于 React 19、TypeScript、Vite、ts-fsrs 与 WebGL2 词汇星图的本地优先学习应用（无账号、无追踪、支持离线缓存与 JSON 备份导出）。
- 完整开放数据导出（`data/word-atlas.json`、`data/word-atlas.csv`）、数据校验脚本（`scripts/check-atlas.mjs`）与内容生成流水线（`scripts/atlas/`）。
