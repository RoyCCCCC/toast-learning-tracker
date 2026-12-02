# Toast Learning Tracker

Toast-Obsidian Learning Tracker 帮助 Obsidian 用户主动学习笔记、记录 Markdown 感悟、追踪学习次数，并通过学习中心回顾历史知识。学习数据保存在笔记的 YAML 属性中，可随笔记一起备份。

当前稳定版为 **V1.2.0**，最低 Obsidian 版本为 **1.5.0**。本地运行，无需 AI、外部数据库、网络或其他社区插件。仓库中的 `main.js` 是完整的 CommonJS JavaScript 源码，也是 Obsidian 直接加载的运行文件。维护和安装均无需 npm 或编译步骤。

## 安装

1. 备份知识库。打开 GitHub 的 [V1.2.0 发布页](https://github.com/RoyCCCCC/toast-learning-tracker/releases/tag/v1.2.0)，在 Assets 下载 `Toast-Obsidian-Learning-Tracker-v1.2.0.zip`。
2. 解压后，把 `toast-obsidian-learning-tracker` 文件夹复制到 `<知识库>/.obsidian/plugins/`。如果 `plugins` 目录尚未创建，可以手动创建。若库使用自定义配置目录，请替换 `.obsidian`。
3. 确认插件目录同一层包含 `manifest.json`、`main.js` 和 `styles.css`。安装目录名使用当前插件 ID `toast-obsidian-learning-tracker`。
4. 重启 Obsidian，设置 → 第三方插件（Community plugins）→ 如有必要关闭限制模式 → 启用 **Toast-Obsidian Learning Tracker**。
5. 打开插件设置，配置纳入/排除文件夹，再考虑初始化历史笔记。默认纳入全部 Markdown，排除根目录下 `Templates, 模板, Daily Notes, 日记`；请按实际目录修改。新建笔记自动初始化默认开启；同步或外部导入也可能产生创建事件，如不希望自动写入请关闭。
6. 点击左侧书本图标打开「知识学习中心」。也可 Ctrl+P 搜索 `Toast-Obsidian Learning Tracker` 或中文命令名。

## 从 V1.0 / V1.1 升级

关闭插件或退出 Obsidian，备份旧插件文件夹和笔记库。将新包中同名文件夹的 main.js、manifest.json、styles.css 覆盖到原插件目录；保留 data.json（原设置）及笔记。重启并启用。不需要重新初始化，插件 ID 和 YAML 属性名保持不变。V1.2 新增可选属性 study_note_stars。若回退旧版本，请先备份；旧版不会维护星标索引，不能保证删除或撤销感悟后星标仍正确。

## 日常使用与快捷操作

- 在笔记顶部标题栏，插件自动添加学习次数、最近学习、记录学习/补充感悟和带文字的「学习历史」按钮。无需模板或代码块。顶部使用视图标题栏，不额外占据正文空间。过窄的分栏会隐藏部分文字。如果标题栏布局不支持，桌面可用状态栏作为备用，或使用命令面板。
- 点击记录学习，原地打开弹窗。感悟选填，保存才记录；取消不计数，同日再次保存只追加感悟。支持 Ctrl/Command + Enter。保存不打开学习中心，并尝试保持原笔记阅读位置。
- 点击历史按钮查看时间线，可编辑或删除某一条感悟（学习日期和次数不变）；撤销今日学习则会删除当天日期及感悟，须确认，唯一首次记录不可撤销。暂停/恢复追踪仍可在历史窗口执行。
- 设置 → 外观与交互：默认隐藏八个插件专属属性、显示顶部工具栏、弹窗记录、成功提示；默认关闭底部状态栏（标题栏不可用时桌面自动备用）。关闭属性隐藏可恢复原样；源码模式和独立属性面板仍可看到 YAML。标签和非插件字段不隐藏。
- 既有快捷键、右键菜单、`toast-learning` 代码块仍有效，记录入口统一进入弹窗。若旧笔记已有代码块，且使用顶部工具栏，可自行删除重复代码块；插件不主动修改正文。
- 在 Obsidian 的「设置 → 快捷键」中可为「记录今日学习」「添加学习感悟」「查看当前笔记学习记录」和「打开知识学习中心」设置快捷键。记录弹窗中按 Ctrl/Command + Enter 保存。

- 学习中心支持按次数、标签、文件夹、日期范围、距离最近学习的天数筛选；按次数、最近学习时间或标题排序；顶部全局随机从全部追踪中笔记选择，筛选区随机从当前筛选结果中选择，两者默认排除今日已学习笔记（可在设置中关闭）；点击热力图日期查看当天学习笔记及感悟。
- 历史笔记初始化采用确认弹窗（显示总数及前20条路径），只处理未初始化且属性无冲突的范围内笔记。无法确定历史真实日期时，保留一次未知日期的初始学习；不会使用文件修改时间冒充学习时间。请先备份。
- 已暂停笔记保留属性与感悟，仍计入历史热力图；学习次数分布只统计追踪中且在范围内的笔记。

## V1.2 新功能

- 学习中心顶部：显眼的「随机学习一篇」按钮；独立「知识笔记 / 学习感悟」标签页。没有候选时提示，不自动放宽筛选条件。随机打开不计学习次数。
- 感悟中心：集中展示范围内所有正常记录（含暂停追踪的笔记），支持全文与笔记路径搜索、标签、近7/30天及当天筛选、最新/最早排序、按时间或笔记分组、星标筛选。每次最多渲染60条，支持加载更多；导出和随机回顾使用全部筛选结果，而非仅显示的条目。
- 可直接编辑、删除、收藏感悟或打开来源笔记；删除感悟不扣学习次数。历史弹窗亦支持星标。
- 感悟输入弹窗采用 Markdown 源码编辑器，带标题、加粗、斜体、删除线、高亮、列表、待办、引用、代码、表格及链接工具按钮；编辑与预览切换，保留多行内容及原始空白。历史、感悟中心、热力图日记录、随机感悟统一使用 Obsidian 的 MarkdownRenderer，按原笔记路径解析相对引用。预览的任务清单为只读，避免误改原笔记。原生渲染和附件/数学公式/Callout 等高级格式的实际客户端效果尚未验证。
- 「导出 Markdown」发起本地文件下载；也可复制完整 Markdown 内容。导出不会修改笔记库。原始相对链接不改写，移到其他路径后可能需调整；若下载被客户端限制，使用复制 Markdown。
- 新增可选 `study_note_stars`：收藏时才写入，记录感悟列表中的零基索引；插件自身的编辑、删除、撤销同步维护。请勿在外部手动重排 `study_notes` 而不同步索引。旧数据无需迁移。

## 数据结构

```yaml
---
tags:
  - 投资理念
study_tracking: true
study_dates:
  - 2026-11-26
  - 2026-12-01
study_initial_unknown: false
study_count: 2
first_studied: 2026-11-26
last_studied: 2026-12-01
study_notes:
  - |-
    2026-12-01 | **复习结论**
    - 下次补充一个例子。
study_note_stars:
  - 0
---
```

`study_dates` 与 `study_initial_unknown` 为计数源。日期去重后的数量 + 未知初始次数（0 或 1）= 学习次数。`study_count`、`first_studied`、`last_studied` 为插件同步的派生属性，便于 Bases 或 Dataview 使用；学习中心实时从计数源计算。如手动修改原始日期，下一次有效插件写入时同步派生字段。历史未知初始日期时，不设置 first_studied；无任何已知日期时，不设置 last_studied。`study_notes` 为字符串列表（日期 + 分隔符 + 感悟），无需依赖独立数据库。插件使用 Obsidian 官方 processFrontMatter API，因此可能重新格式化 YAML 或移除 YAML 注释，但不主动改变笔记正文。与已有同名字段发生冲突时拒绝写入；如果知识库早已使用 study_dates 等同名字段，请先在测试库验证其格式。当前版本属性名固定。

## 开发与验证

在仓库根目录使用 Node.js 22 和 Python 3.12 运行以下命令：

```sh
node --check main.js
node test.cjs
python .github/scripts/package_release.py
```

`test.cjs` 使用最小 Obsidian API 模拟，覆盖日期、计数、旧版数据、感悟、撤销、范围、异常属性、星标、筛选、随机候选和 Markdown 导出。打包脚本校验 manifest，生成安装 ZIP，并检查 ZIP 的文件列表、CRC 和内容。GitHub Actions 在提交到 `main`、目标为 `main` 的 PR 和版本标签上运行同一套检查。

## 使用限制

- 尚未验证实际 Windows / 手机 Obsidian 客户端上的安装、界面、主题兼容与同步行为；首轮请使用测试库。
- 顶部工具栏和属性隐藏依赖 Obsidian 标题栏和属性 DOM 结构；自定义主题或版本可能影响显示，未实测。可使用命令面板、快捷键或状态栏。前台保存时尝试恢复滚动位置，但 Obsidian 本身重新渲染笔记可能影响位置。
- 支持历史感悟编辑和删除；尚无掌握程度评级或自定义字段映射。
- 批量处理不是全库事务；中断时已成功的修改会保留，再运行会跳过已初始化笔记。未确认前不会执行批量写入。
- 未发布到 Obsidian 社区插件市场，需手动安装。

## 版本、反馈与许可证

- 版本历史见 [CHANGELOG.md](CHANGELOG.md)。`main` 保存稳定基线，后续功能在 `feature/*` 分支开发。
- 通过 [GitHub Issues](https://github.com/RoyCCCCC/toast-learning-tracker/issues) 反馈。请附插件和 Obsidian 版本、操作系统、复现步骤及脱敏后的示例。
- [GitHub 项目](https://github.com/RoyCCCCC/toast-learning-tracker) · [MIT License](LICENSE)
