# 操作与示例

## Windows CLI

工具 `sop_read` 对应 `sop read`，其余命令同样去掉 `sop_` 前缀。命令行参数采用 `--字段名 值`。用 `sop schema` 查看完整参数。以下示例只预览当前窗口的第 1 页工序名变更。

```powershell
$read = sop read --page 1 | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw "读取失败" }
sop edit --revision $read.revision --page 1 --process "复核批次"
```

要提交上面核对过的修改，给最后一条命令加 `--apply`，回读后再决定是否保存。修改步骤时可用 `--page 1 --step 2 --text "核对标签" --note "记录批次"`。复杂操作的下列 JSON 示例可作为 `--input` 或 `--stdin` 参数，使用已取得的实际版本号。CLI 的 `edit`、`image` 提交时删除 `preview`，用 `--apply` 明确提交。CLI 会话用 `{"command":"edit","args":{...},"apply":true}`，不要把 `apply` 塞进 `args`。

连续操作用 `sop session`，每行传入一个 UTF-8 JSON 对象并等待回复。批量操作部分失败时，单次命令的标准输出保留 `results`，退出码非零。会话在 `result.results` 中保留明细且 `ok` 为假。

以下 JSON 展示工具参数，每次传一行。路径使用虚构的本地示例，调用前替换路径与 `revision`。新输出必须位于授权目录内，父目录已存在，目标文件尚未存在。

## 读取

```json
{"file":"D:/SOP/示例.sopzip","view":"pages","fields":["page","hidden","processName","stepCount"],"limit":20}
```

- `summary` 返回总页数、可见页数、资源与历史数量等摘要。用 `metadata` 查默认字段，加 `page` 查单页。
- `page` 加物理页码查步骤、物料、图片和全局标注。查图片槽和标注用 `images`，查物料行用 `materials`，查历史版本用 `history`，按内容检索用 `search` 加非空 `query`。
- 列表用 `offset` 从 0 翻页，`limit` 默认 50，可设 1–500。不要把返回列表中的第几项当作物料槽编号。

## 结构化编辑

`sop_edit` 的 `operations` 按给定顺序执行。示例预览仅修改第 2 页第 1 个步骤。

```json
{"file":"D:/SOP/示例.sopzip","revision":"从本次读取结果取得","preview":true,"output":"D:/SOP/修订稿.sopzip","operations":[{"op":"step","page":2,"index":1,"set":{"description":"核对标签","note":"记录批次"}}]}
```

| op | 定位参数 | 可写字段或行为 |
|---|---|---|
| `metadata` | `scope` | `productName`、`assemblyModule`、`sopNumber`、`version`、`date`、`author`、`materialTableEnabled` |
| `page` | `page` | 上述字段，另有 `processName`、`standardTime`、`people`、`materialAreaText`、`materialNote`、`hidden` |
| `step` | `page`、`index` | `description`、`note` |
| `material` | `page`、`index`，物料槽 1–7 | `name`、`number`、`spec` |
| `movePage` | `page`、`to` | 移到目标物理页序号 |
| `moveStep` | `page`、`index`、`to` | 在同页内移动自由布局的步骤卡片 |

前四项把修改字段放入 `set`。仅 `hidden` 和 `materialTableEnabled` 为布尔值，其他为纯文本。审核与批准字段只读。至少保留一个可见页面。旧版固定卡片如需移动，先在编辑器打开并另存为新包。

`metadata.scope` 缺省 `all` 同时修改默认值和所有页面。仅修改默认值用 `defaults`，仅修改可见页用 `visible`，单页用 `page` 并传 `page`。预览的 `changes` 最多列出前 100 项，长文本可能截断，请结合 `changed`、`truncated` 和回读结果核对。

## 桌面模式

**图片。** 先从 `images` 取实际 `key` 作为 `slot`。全页标注使用 `slot: "global"`。坐标以模板像素计，槽内以槽位左上角为原点。例为活动文档第一页添加箭头的预览。

```json
{"revision":"从本次读取结果取得","page":1,"slot":"global","action":"add","type":"arrow","x1":180,"y1":220,"x2":320,"y2":280,"color":"#ef1d1d","preview":true}
```

- `sop_image` 的 `add` 支持 `arrow`、`circle`、`rect`、`text`、`bubble`、`stamp`。文字、气泡与印章传 `text`，印章限 OK、NG、TBD、成品。修改或移除用 `update` 或 `remove` 加已有 `id`。
- `replace` 传 `image` 的本地绝对路径，`collage` 传 2–8 个路径组成的 `images`，方向 `horizontal` 或 `vertical`。使用单张不超过 10 MiB 的 PNG、JPEG 或 WebP。默认保留标注，只有明确需要时才传 `clearOverlays: true`。调整图片用 `placement` 加绝对倍率 `scale` 和位移 `x`、`y`。

**保存与恢复。** `sop_save` 需要最新的 `revision`。活动文档用 `save` 保存，`copy` 输出副本，`saveAs` 切换到新文件，另有 `undo`、`redo`、`snapshot`。新文档首次保存用 `saveAs`。文件模式的 `sop_save` 仅支持 `copy`。执行 `rollback` 前核对历史版本并确认授权，传 `version` 与 `confirm: true`。

```json
{"revision":"从本次读取结果取得","action":"copy","output":"D:/SOP/活动文档副本.sopzip"}
```

**提料和导出。** `sop_tool` 的 `action` 可为 `bom` 或 `materials`。前者可指定 `bomFile`，后者可传 `stations` 和 `quantity`。`sop_export` 的 `format` 支持 `pdf`、`pptx`、`xlsx`、`quick` 和 `research`，后两项为 TXT。导出须指定全新 `output`。

**批量处理。** `sop_batch` 用 `files` 指定 1–30 个文件。`action: "edit"` 带 `operations`，如需保留原件须指定 `outputs`。`action: "export"` 必须带 `format` 和 `outputs`。输出与文件顺序一一对应。第一次省略 `confirmation` 取得预览，核实源文件、顺序及输出后，保留原参数并附加返回的 `confirmation` 执行。核对每份结果，避免把成功项再次提交。

```json
{"action":"export","format":"pdf","files":["D:/SOP/甲.sopzip","D:/SOP/乙.sopzip"],"outputs":["D:/SOP/甲-校对.pdf","D:/SOP/乙-校对.pdf"]}
```
