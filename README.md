# InfoFlow Picker

把网页上的文字、图片、来源和备注保存到自己的 GitHub 仓库。支持 Chrome 和 Firefox，可同时生成 Markdown 与 JSON。草稿、分类和同步队列由浏览器管理，无需 AI 服务或自建后端。

[下载 v0.4.0](https://github.com/shalom-lab/InfoFlow-Picker/releases/tag/v0.4.0) · [安装与配置](#安装与配置) · [使用指南](#使用指南) · [开发与发布](#开发与发布)

## v0.4.0 更新

- **更紧凑的采集弹窗**　常用分类可以直接点选，来源可编辑，备注按需展开。支持浅色与深色界面、中英文切换。
- **草稿保护**　重开弹窗优先恢复草稿。新选区不会自动覆盖旧正文，剪贴板内容由你主动粘贴。
- **快捷保存与撤销**　弹窗内按 `Ctrl + Enter` 保存，macOS 也支持 `⌘ + Enter`。弹窗和网页快捷保存都有 5 秒撤销时间。
- **多图编辑**　拖动排序，点击星标设主图，单独移除或放大预览。
- **最近保存**　查看同步进度、复制正文、打开来源或仓库文件。遇到相同正文和来源时会提醒，仍可继续保存。
- **设置修复**　弹窗和独立设置页共用同一份上传格式配置。

<p align="center">
  <img src="docs/popup-0.4.0.png" alt="InfoFlow Picker 0.4.0 采集弹窗，包含来源、正文、图片、备注和快捷分类" width="360">
</p>

**从 0.3.0 升级**　原有的七个 JSON 字段、Markdown 排版和图片目录保持兼容，无需迁移仓库文件。请原地更新扩展，避免卸载时丢失本地草稿和待同步任务。

## 安装与配置

### 加载扩展

从 [GitHub Releases](https://github.com/shalom-lab/InfoFlow-Picker/releases/latest) 下载对应浏览器的 ZIP 并解压。发布包沿用 `InfoFlow-Extractor` 文件名前缀。使用源码时，请先按下方步骤构建。

| 浏览器 | 安装方式 | 从源码构建后的目录 |
| --- | --- | --- |
| Chrome | 打开 `chrome://extensions/`，启用开发者模式，选择「加载已解压的扩展程序」，选中包含 `manifest.json` 的文件夹 | `dist/chrome` |
| Firefox | 打开 `about:debugging#/runtime/this-firefox`，选择「临时载入附加组件」，打开解压目录中的 `manifest.json` | `dist/firefox` |

### 连接 GitHub

1. 准备一个已有分支的 GitHub 仓库。在 [GitHub Token 设置](https://github.com/settings/tokens) 创建可向目标仓库写入内容的访问令牌。
2. 打开扩展，点击 **配置 GitHub** 或右上角的设置按钮。填入令牌、仓库拥有者、仓库名称和实际分支名。分支默认值为 `master`，如果你的分支是 `main`，请改为 `main`。
3. 选择基础路径和上传格式。默认路径为 `infoflow-data`，默认同时生成 JSON 和 Markdown，也可只选其一。
4. 每行填写一个分类，点击 **保存设置**。弹窗右上角的 GitHub 图标可以直接打开数据仓库。

令牌保存在当前浏览器的本地扩展存储中，不参与浏览器设置同步。采集内容会上传至你指定的仓库，保存前请确认仓库的可见性。

## 使用指南

| 想做什么 | 操作 |
| --- | --- |
| 快速收藏选中文字 | 按 `Alt + S`，保存到上次使用的分类。首次使用或原分类不存在时，使用列表第一项 |
| 直接指定分类 | 选中文字后右键选择「保存至…」 |
| 连续采集当前页面 | 点击弹窗顶部的「划词」，选中文字后点击浮动按钮。刷新页面后需重新开启 |
| 编辑后保存 | 打开弹窗或右键选择「编辑后保存…」，修改正文、来源、分类或备注，然后点击「保存」 |
| 查找分类 | 超过三个分类时，点击放大镜搜索，按回车选择第一个匹配项 |
| 只保存图片 | 右键采集网页图片，或在弹窗中选择、粘贴图片。正文可以留空 |

### 草稿与图片

已有草稿时，点击 **使用当前选区** 可以切换到新内容。替换前会请你确认，原草稿的备注和图片也会一起替换。网页快捷保存独立处理选区和网址，不会合并弹窗草稿。

多图时点击缩略图切换选中状态，拖动调整顺序。星标用于指定主图，放大镜用于预览，叉号用于移除单张图片。仅选中的图片会上传。

手动选择或粘贴的图片超过 2 MiB 时，扩展会尝试转为相同尺寸的 JPEG，仅在文件变小时采用。需要保留原始格式、透明背景或动图时，请勾选 **保留原图**。部分网站会限制图片下载，遇到失败时可以改用本地文件。

### 同步与重试

- **已保存到本地** 表示任务已进入本地队列。可在 5 秒内撤销，关闭弹窗后仍会继续同步。
- **最近保存** 展示待处理的任务和最近 10 条成功记录。重复提醒只检查本地记录中同一仓库、同一分支下的相同正文与来源，不扫描整个 GitHub 仓库。
- **同步失败** 时，展开记录查看原因并重试。离线任务会保留，重启后继续处理。更换仓库或分支前请等待旧任务完成，否则需要切回原目标重试。
- 清除已完成的记录只会移除本地历史。取消尚未上传的任务会丢弃对应的本地队列内容和图片。

## 数据格式

例如，保存一条带图的 `Insight` 笔记后，仓库中的文件如下。

```text
infoflow-data/
├── Insight/
│   ├── 2026-09-30T04-05-06-789Z-abc123.json
│   └── 2026-09-30T04-05-06-789Z-abc123.md
└── Images/
    └── Insight/
        └── 2026-09-30T04-05-06-789Z-abc123-0.png
```

```json
{
  "category": "Insight",
  "url": "https://example.org/notes",
  "content": "好的笔记应该保留当时的上下文，让未来的自己也能读懂。",
  "notes": "整理读书笔记时参考",
  "image": "../Images/Insight/2026-09-30T04-05-06-789Z-abc123-0.png",
  "images": [
    "../Images/Insight/2026-09-30T04-05-06-789Z-abc123-0.png"
  ],
  "savedAt": "2026-09-30T04:05:06.789Z"
}
```

`image` 指向主图，`images` 按上传顺序包含全部选中图片。无图时分别为 `""` 和 `[]`。Markdown 将主图排在图库首位。详见 [GitHub 采集数据格式规范](docs/github-data-format.md)。

## 开发与发布

使用与 GitHub Actions 一致的 Node.js 22 环境。

```bash
npm ci
npm test
npm run build
```

可用 `npm run build:chrome` 或 `npm run build:firefox` 单独构建，用 `npm run dev` 监听源码变化。Chrome 使用 Manifest V3，Firefox 使用 Manifest V2。

- [本地性能与兼容性验证](docs/benchmark-0.3.0.md) 记录了 0.3.0 的基准。运行 `npm run benchmark` 需要 Git、tar、Playwright、Chromium 和历史提交 `51f42bf`。可用 `PLAYWRIGHT_MODULE` 指定 Playwright 模块 URL，用 `CHROME_PATH` 指定浏览器路径。
- 推送 `v*` 标签会同时触发 [Release](.github/workflows/release.yml) 和 [Publish to Web Stores](.github/workflows/publish-stores.yml)。前者发布 Chrome 与 Firefox 下载包，后者向 Chrome Web Store 上传并提交发布。Firefox 商店不在自动提交流程中。

## 贡献与许可

欢迎提交 [Issue](https://github.com/shalom-lab/InfoFlow-Picker/issues) 和 Pull Request。项目灵感来自 [InfoFlow](https://github.com/shalom-lab/InfoFlow)，采用 MIT License。
