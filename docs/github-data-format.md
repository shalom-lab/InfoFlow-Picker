# GitHub 采集数据格式规范

0.3.0 延续 0.2.11 的目录、文件名、图片内容和文档格式。下方的相对图片路径、主图顺序和七个 JSON 字段都是读取端可依赖的约定。

## 1. 项目与数据流

选区或弹窗 → 本地持久队列 → GitHub → 最近 10 条完成记录。快捷采集有 5 秒撤销时间。入队成功仅代表本地已保存。扩展后台会在联网重试或重启后继续处理。

0.3.0 把本地任务从 `storage.local.syncQueue` 迁移到原图片 IndexedDB 的 `jobs` 表，事务提交后才清除旧键。图片字节继续保存在 `images` 表，任务完成或取消时与任务状态一起更新。上传目标、重试次数和最近分类等状态不写入 GitHub。

## 2. 输入与输出选择

- `category` 必填，去除首尾空白后不得为空。默认可选分类为 `Insight`、`Prompt`�?
- `content` 和图片至少提供一种；仅填写备注或链接无法保存�?
- `content`、`category`、`url`、`notes` 均去除首尾空白，正文内部换行保留�?
- `outputFormats` 支持 `json+md`（默认）、`json`、`md`。图片上传不受该选择影响�?
- GitHub 默认分支配置�?`master`，基础路径默认�?`infoflow-data`；实际目标由用户设置决定�?

## 3. 目录与文件名

```text
{basePath}/
├── {safeCategory}/
�?  ├── {time}-{suffix}.json
�?  └── {time}-{suffix}.md
└── Images/
    └── {safeCategory}/
        ├── {time}-{suffix}-0.png
        └── {time}-{suffix}-1.png
```

- `safeCategory`：将分类中的 `\ / : * ? " < > |` 替换�?`_`。文件内容中�?`category` 保留原分类文本�?
- `time`：生成上传计划时�?UTC ISO 时间，将 `:` �?`.` 替换�?`-`，例�?`2026-09-30T04-05-06-789Z`�?
- `suffix`：由 `Math.random().toString(36).substring(2, 8)` 生成，通常�?6 位小写字母或数字，不应作为严格唯一性保证�?
- 图片编号�?`0` 开始，按提交图片数组的顺序排列；单图同样带 `-0`�?
- 同一条记录的 JSON、Markdown 和图片共用时间与后缀�?
- 上传计划在首次上传前持久化，重试复用路径，避免每次重试生成新文件名�?

例如�?

```text
infoflow-data/Insight/2026-09-30T04-05-06-789Z-abc123.json
infoflow-data/Insight/2026-09-30T04-05-06-789Z-abc123.md
infoflow-data/Images/Insight/2026-09-30T04-05-06-789Z-abc123-0.png
```

## 4. JSON 格式

每条记录对应一�?JSON 对象，以 UTF-8 编码，使用两个空格缩进。文本采集与纯图片采集使用相同字段结构�?

```json
{
  "category": "Insight",
  "url": "https://example.com/article",
  "content": "采集的正文内容",
  "notes": "个人备注�?,
  "image": "../Images/Insight/2026-09-30T04-05-06-789Z-abc123-1.png",
  "images": [
    "../Images/Insight/2026-09-30T04-05-06-789Z-abc123-0.png",
    "../Images/Insight/2026-09-30T04-05-06-789Z-abc123-1.png"
  ],
  "savedAt": "2026-09-30T04:05:07.123Z"
}
```

字段约定�?

- `category`：字符串，原始分类名，必定非空�?
- `url`：字符串，来源链接；未填写时�?`""`�?
- `content`：字符串，正文；纯图片记录为 `""`�?
- `notes`：字符串，备注；未填写时�?`""`�?
- `image`：字符串，主图的相对路径；无图片时为 `""`。主图不一定是 `images[0]`�?
- `images`：字符串数组，所有上传图片的相对路径，包含主图；无图片时�?`[]`�?
- `savedAt`：UTC ISO 8601 时间字符串，在首次生�?`uploadPlan` 时写入并复用；同一次采集的 JSON �?Markdown 共用该值�?

以上七个字段均输出。当前没�?`id`、`title`、`timestamp`、`schemaVersion` 或独立的采集时间字段。`primaryIndex`、上传计划和队列状态只用于内部处理，不写入最�?JSON�?

`savedAt` 与文件名中的 `time` 生成时机接近但格式不同（文件名会�?`:` / `.` 替换掉）。重试复用同一 `uploadPlan` �?`savedAt` 不变，便于内容幂等跳过�?

## 5. Markdown 格式

Markdown 使用 UTF-8 �?`\n` 换行，固定输出英文标签，不随界面语言变化。正文和备注直接写入，保留原�?Markdown 语法，不额外转义�?

### 5.1 有正文的记录

```markdown
<table>
<tr>
<td><a href="../Images/Insight/2026-09-30T04-05-06-789Z-abc123-1.png"><img src="../Images/Insight/2026-09-30T04-05-06-789Z-abc123-1.png" height="240" alt="2026-09-30T04-05-06-789Z-abc123-1"></a></td>
<td><a href="../Images/Insight/2026-09-30T04-05-06-789Z-abc123-0.png"><img src="../Images/Insight/2026-09-30T04-05-06-789Z-abc123-0.png" height="240" alt="2026-09-30T04-05-06-789Z-abc123-0"></a></td>
</tr>
</table>

# Insight

- **Category:** Insight
- **Source URL:** https://example.com/article
- **Saved At:** 2026-09-30T04:05:07.123Z

---

## Content

采集的正文内容。

## Notes

个人备注。
```

- 缺少来源链接时，`Source URL` 的值为 `-`。
- 无图片时不输出文首表格。
- 有图片时，Markdown 开头只输出一张 HTML 表格，不写 `Image` 行，也不再输出 `## Images` 章节。`image` 与 `images` 仍只出现在 JSON 中。
- 主图（JSON 的 `image`）放在第一格，其余图片按 `images` 原顺序跟在后面，且不重复主图。
- 每行 5 张。单元格链接到原图，`img` 高度为 240，`alt` 为不含扩展名的文件名。
- 无备注时省略整个 `Notes` 章节。

### 5.2 纯图片记录

```markdown
<table>
<tr>
<td><a href="../Images/Insight/2026-09-30T04-05-06-789Z-abc123-0.png"><img src="../Images/Insight/2026-09-30T04-05-06-789Z-abc123-0.png" height="240" alt="2026-09-30T04-05-06-789Z-abc123-0"></a></td>
</tr>
</table>

# Insight

- **Source URL:** https://example.com/article
- **Saved At:** 2026-09-30T04:05:07.123Z

---

## Notes

个人备注。
```

纯图片记录没有 `Category` 元数据行，也没有 `Content` 章节。图片同样只在文首表格展示。仅在有备注时，才在备注章节之前输出分隔线 `---`。

## 6. 图片路径与实际内�?

JSON �?`image`、`images` �?Markdown 图片链接均相对于数据文件所在目录：

```text
../Images/{safeCategory}/{time}-{suffix}-{index}.png
```

读取端应以数据文件目录解析路径，不能直接将其当成仓库根目录路径或网页图片原始 URL。最�?JSON 不保存每张图片的原始 URL�?

以上示例�?PNG 为例�?.2.6 起按图片 MIME 类型生成扩展名：JPEG 使用 `.jpg`，PNG 使用 `.png`，WebP 等使用对应后缀。手动选图和粘贴的原图大于 2 MiB 时，提交时会尝试质量 90% �?JPEG，仅在体积更小时采用；勾选“本次不压缩图片”时使用原图。URL 图片缺少已知类型时仍回退�?`.png`；后台不会据此重新编码。读取端应使�?JSON 中的实际路径，不要自行拼�?`.png` 后缀�?

## 7. GitHub 写入行为

一般情况下，一条多文件记录查询一次分支头，再通过 GitHub GraphQL `createCommitOnBranch` 把所有图片和文档写入同一个提交。以最后一个文档路径生成提交标题。分支头变更会重新查询和重试，重试期间复用原路径与时间。

单文件、原始内容合计超过 12 MiB、超过 100 个文件、目标分支尚不存在或批量接口明确拒绝请求体大小等情况，使用兼容的 Contents API 逐文件串行上传。12 MiB 和 100 个文件是插件的本地限制。逐文件模式下，读者应允许暂时缺少配套文件。

提交响应丢失后，批量模式重试时比对所有目标文件的 Git 对象 ID，全部相同则跳过；逐文件模式按文件比对。失败任务保留在本地，达到自动重试上限后可在弹窗手动重试。

## 8. 与旧 README 示例的差异及维护要求

�?README 的数据示例未覆盖当前实现，以下内容以本文为准�?

- 时间字段�?`savedAt`，不�?`timestamp`�?
- JSON 同时包含主图 `image` 和完整图片数�?`images`�?
- 图片引用�?`../Images/` 开头�?
- 文件名保�?ISO 日期结构，图片文件名带数字索引�?
- Markdown 文首用 HTML 表格展示全部图片（主图在第一格，每行 5 张），并包含 `Content`、`Notes` 等条件章节。
- 后台不保证所有图片二进制都转换为 PNG�?

后续修改 `buildUploadPlan`、`toRelativeImagePaths`、`buildContent`、`buildImageOnlyContent`、`buildImageOnlyMarkdown` �?`uploadToGitHub` 时，应同步更新本文。格式变更需核对纯文本、文本加单图、文本加多图、纯图片和无备注等情况，并考虑已有数据的读取兼容性�?
