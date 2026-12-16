# Change Log

Check [Keep a Changelog](http://keepachangelog.com/) for recommendations on how to structure this file.

## [0.3.2] - 2026-12-16

### 新增

- 可从命令面板一键重新构建当前选定的项目和 BuildSet，并在 VS Code 工作区根目录生成 `compile_commands.json`。

## [0.3.1] - 2026-08-14

- **架构优化**，改为core-feature-test结构，BuildRunner作为feature里的一个部分/插件存在，这样方便维护和扩展功能；
- 改进路径比较、配置解析。
- 优化XML解码，XML解码不再硬编码UTF-8，支持UTF-8/UTF-16 BOM与GBK/Latin-1 等非UTF-8编码。
- 升级包依赖，升级Node16到NodeNext。
- 文档整理，合并README。
- 添加release脚本，可以`npm run release -- x.y.z`快速发布。

## [0.3.0] - 2026-08-07

### 修复

- 新增默认开启的 `csky-cdk-assistant.sshLoginFix` 设置；修复 Windows Remote - SSH 会话中 `LOGONSERVER` 为空时，CDK 自带的旧版 MSYS 1.0 Shell 反复等待账户查询超时、导致构建异常缓慢的问题，也可关闭该修复。详见: https://sourceforge.net/p/mingw/bugs/2344/

## [0.2.0] - 2026-07-17

### 新增

- 使用esbuild打包器，大幅减小vsix生成大小。
- 新增可选的只读模式：通过可选的 `csky-cdk-assistant.readOnlyMode` 设置；开启时在构建期间保护 `.cdkws` 及其引用的 `.cdkproj`，关闭后允许 `cdk-make.exe` 使用原生改写行为。
- 更新依赖和.gitignore.

## [0.1.0] - 2026-07-16

### 新增

- 新增由标签触发的 Linux 打包与 GitHub Release 自动发布流程。
- 新增可手动触发的 Windows 测试与 VSIX 验证工作流。
- 新增本地 `npm run package` 打包命令。
- 新增简体中文 README，并在英文项目主页中添加入口。
- 新增可配置的项目发现排除规则和任务问题匹配器。
- 新增详细的 Doctor 输出，显示可执行文件信息和项目发现问题。

### 变更

- 精简 README；将开发者说明至 `doc/development.md`。
- 支持解析用户定义的 `csky-cdk` 任务，并使用明确的工作目录运行 `cdk-make.exe`。
- 将每个 Workspace 的 `cdkMakePath` 保存在所选 `.cdkws` 同级目录中，并以计算机级设置作为后备。
- 单个 Workspace 或项目 XML 无效时继续发现其他有效项目。
- 移除独立 `.cdkproj` 配置模式，仅支持由 `.cdkws` 管理的项目。

## [0.0.4] - 2026-07-10

首次公开发布。

### 新增

- 新增英文和简体中文命令标题。
- 新增双语在线帮助、扩展图标、发布者、仓库和问题反馈信息。
- 新增用于生成、重新生成和清理的状态栏按钮。
- 新增隔离的 Extension Host 启动配置，并在调试前执行编译。

### 修复

- 当前选择未发生变化时，不再重写 `.vscode/csky-cdk.json`。

## [0.0.3] - 2026-07-10

测试上架Marketplace的的版本。

## [0.0.2] - 2026-07-09

### 变更

- 使用 Oxlint 替换 ESLint 进行源码检查。
- 更新 TypeScript 开发工具链至最新版 Typescript 7。
- 将生成和持久化的路径统一为 `/` 分隔符。

## [0.0.1] - 2026-07-09

### 新增

- 无需配套 CLI，直接发现并解析 `.cdkws` 和 `.cdkproj` 文件。
- 选择 Workspace、项目和 BuildSet，并将选择结果保存到 `.vscode/csky-cdk.json`。
- 通过 `cdk-make.exe` 和 VS Code Tasks 执行生成、重新生成、清理和生成全部项目操作。
- 新增命令面板操作、键盘快捷键、项目状态、诊断和 Extension Host 测试。

[0.3.2]: https://github.com/phantomfancy/csky-cdk-assistant/compare/v0.3.1...v0.3.2
[0.3.1]: https://github.com/phantomfancy/csky-cdk-assistant/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/phantomfancy/csky-cdk-assistant/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/phantomfancy/csky-cdk-assistant/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/phantomfancy/csky-cdk-assistant/compare/v0.0.4...v0.1.0
[0.0.4]: https://github.com/phantomfancy/csky-cdk-assistant/compare/0e7ad14...c2c931c
[0.0.3]: https://github.com/phantomfancy/csky-cdk-assistant/compare/e650386...0e7ad14
[0.0.2]: https://github.com/phantomfancy/csky-cdk-assistant/compare/c75dfc4...e650386
[0.0.1]: https://github.com/phantomfancy/csky-cdk-assistant/commit/c75dfc4
