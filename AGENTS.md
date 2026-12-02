# Toast Learning Tracker 开发规范

## 数据和版本

- 保留所有已有学习日期、次数、历史感悟与星标。数据迁移必须明确触发、可重复执行，并能保留已有数据。按用户明确操作处理单条感悟的编辑或删除。
- 维护既有 YAML 字段名、类型和含义。任何确有必要的结构变更都要先设计向后兼容方案，并使用原版数据验证读取、修改和升级。
- 新功能先评估旧用户数据的兼容性。覆盖当天去重、未知初次日期、多行 Markdown、感悟与星标索引的对应关系。
- 已发布的 1.2.0 使用 ID `toast-obsidian-learning-tracker`。1.3.0 使用 `toast-learning-tracker`。保留首次配置迁移和 README 中的快捷键重新绑定说明。
- 每次发布插件更新，同步修改 `manifest.json` 版本和 `CHANGELOG.md`。发布标签必须是 `v` 加 manifest 版本号。每个发布版本保留完整的可安装文件。
- `main` 保存稳定基线，功能开发使用 `feature/*`。提交前查阅差异，避免覆盖或删除已发布历史。

## 验证和提交

- 修改后运行 `npm ci`、`npm run typecheck`、`npm test`、`npm run build`、`node --check dist/build/main.js` 和 `python .github/scripts/package_release.py`。保留现有测试，覆盖有回归风险的情形。
- 记录验证范围。仅将实际验证的功能标记为已完成。Obsidian 客户端行为需使用独立测试库验证。
- 只提交插件源码、测试、文档和工程配置。排除个人笔记、知识库设置、`data.json`、凭据、缓存和依赖安装目录。
- 打包后核对 ZIP 中的插件目录名、`manifest.json`、`main.js`、`styles.css` 及版本。通过 GitHub Release 分发 ZIP 与三个运行文件。
