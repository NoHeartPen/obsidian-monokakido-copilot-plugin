# Monokakido Copilot for Obsidian

![Obsidian 下载量](https://img.shields.io/badge/dynamic/json?logo=obsidian&color=%23483699&label=下载量&query=$%5B%22monokakido-copilot%22%5D.downloads&url=https%3A%2F%2Fraw.githubusercontent.com%2Fobsidianmd%2Fobsidian-releases%2Fmaster%2Fcommunity-plugin-stats.json) ![总下载量](https://img.shields.io/github/downloads/NoHeartPen/obsidian-monokakido-copilot-plugin/total?style=flat&label=总下载量) ![GitHub 问题数](https://img.shields.io/github/issues/NoHeartPen/obsidian-monokakido-copilot-plugin?style=flat&label=问题) ![GitHub 最后提交](https://img.shields.io/github/last-commit/NoHeartPen/obsidian-monokakido-copilot-plugin?style=flat&label=最后提交)

双击 `Option` 键即可使用 [Monokakido 词典](https://www.monokakido.jp/en/dictionaries/app/index.html) 进行搜索。

## 使用方法

您只需要**双击** `Option` 键即可。

## 常见问题解答

详情请参阅[此处](./docs/faq.zh.md)。

## 安装方法

### 在 Obsidian 内安装

从 Obsidian v0.9.8+ 版本开始，您可以通过以下步骤在 Obsidian 中激活此插件：

1. 打开 设置 > 第三方插件
2. 确保安全模式处于**关闭**状态
3. 点击 浏览社区插件
4. 搜索 "Monokakido Copilot"
5. 点击 安装
6. 安装完成后，关闭社区插件窗口并激活新安装的插件

### 从 GitHub 手动安装插件

1. 从 GitHub 仓库的 Releases 部分下载最新版本。
2. 将文件放入您仓库的插件文件夹：`<vault>/.obsidian/plugins/monokakido-copilot`
3. 重新加载 Obsidian
4. 如果系统提示安全模式，您可以禁用安全模式并启用该插件。或者，前往"设置" > "第三方插件"，确保安全模式已关闭，并从那里启用该插件。

> 注意：`.obsidian` 文件夹可能是隐藏的。在 macOS 上，您可以按 `Command+Shift+.` 在 Finder 中显示该文件夹。

## 贡献

欢迎通过错误报告、功能请求和拉取请求的方式进行贡献。

## 错误报告与功能请求

🐛 发现了错误？

1. 打开一个 [GitHub issue](https://github.com/NoHeartPen/obsidian-monokakido-copilot-plugin/issues)
2. 请包含以下信息：
    - 发生了什么问题
    - 如何复现该问题
    - 您的系统信息（Obsidian 版本、操作系统、插件版本）
    - 截图或错误信息（如果适用）

## ⭐ 想要新功能？

1. 打开一个 [GitHub issue](https://github.com/NoHeartPen/obsidian-monokakido-copilot-plugin/issues)，标题以 "功能请求：" 开头并附上简短摘要。
2. 在描述中请说明：
    - 您希望看到的功能
    - 您的使用场景以及该功能将如何帮助您

## 免责声明

本插件与 [MONOKAKIDO Co. Ltd. (JAPAN)](https://www.monokakido.jp/en/about.html) 无任何关联。Monokakido 商标归 [MONOKAKIDO Co. Ltd. (JAPAN)](https://www.monokakido.jp/en/about.html) 所有。

## 开发测试

使用 Node.js 24，通过 `npm ci` 安装锁定版本的依赖。

- `npm test`：运行工具函数的自动化测试。
- `npm test -- --test-name-pattern="Japanese"`：按测试名称筛选。
- `npm run check`：依次执行零警告 lint、测试、TypeScript 检查和生产构建。GitHub Actions 会在推送、拉取请求和发布时执行此命令。

测试使用 Node 内置测试运行器和项目已有的 esbuild，执行真实 TypeScript 工具函数，并模拟 Obsidian API、设置、网络及剪贴板，无需启动 Obsidian 或连接真实服务。覆盖光标取词、分析请求处理、辞典 URL 和历史记录写入。对话框布局、快捷键和真实笔记库行为仍需在 Obsidian 中检查。
