# SOP Editor MCP

用本地 MCP 工具或命令行读取、修改 SOP 编辑器的 `.sopzip` 作业指导书。仓库包含 [sop-edit 技能](skills/sop-edit/SKILL.md)、Node.js 脚本和操作示例。运行脚本需要 **Node.js 22 或更高版本**，只用内置模块，无需 `npm install`。Windows 桌面程序及业务文档须另行准备。

| 工作方式 | 适用场景 | 启动参数 |
|---|---|---|
| 独立模式 | 读取、编辑已关闭的文件，仅提供 `sop_read`、`sop_edit` | `--standalone --root <授权目录>` |
| 已打开的编辑器 | 操作当前未保存内容、图片、版本、提料、导出 | Windows 版 SOP 编辑器 1.13.0 已运行，省略 `--standalone` |
| 后台引擎 | 无打开窗口时处理指定文件或批量任务 | `--exe <桌面程序绝对路径>`，也可设 `SOP_EDITOR_EXE` |

## 安装到 Codex

使用有仓库读取权限的账号下载独立项目。已下载时可直接进入仓库目录。只安装技能可执行 `node install.js`。若还需注册 MCP，选用下列适合本机的一种方式。安装程序不会覆盖不同版本的同名技能或 MCP 配置。

```powershell
gh repo clone ewqazxc0721-design/sop-editor-mcp
Set-Location sop-editor-mcp
# 独立模式，指定一个已有的本地 SOP 目录
node install.js --root "D:/SOP"
# 已有桌面版时可改用下一条，跳过上一条
# node install.js --exe "D:/Apps/SOP/SOP编辑器快速版.exe"
```

新建会话后，输入「请用 $sop-edit 读取指定 SOP，修改第一页工序名为复检，另存副本并回读核对」。注册使用本机的 `codex mcp`，可用 `codex mcp get sop-editor` 检查配置。其他 Agent 可直接按下文调用，无需安装到 Codex。

## 在仓库中使用 Skill

让支持本地技能的助手读取 [skills/sop-edit/SKILL.md](skills/sop-edit/SKILL.md)。技能附带完整的 `scripts` 目录，可直接在仓库中调用。示例请求如下。

> 请按 skills/sop-edit/SKILL.md，读取我指定的作业指导书，列出含隐藏页的工序表。把“复检”工序第一步的备注改为“核对批号”，另存新副本，回读核对并保留原稿。

## PowerShell 7 快速开始

在仓库根目录执行下列命令。将示例目录和文件名替换为有权处理的本地测试副本。每次 `--call` 从标准输入读取**一行 UTF-8 JSON**，标准输出返回工具结果。可以先用 `--tools` 查看参数定义。

```powershell
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$server = (Resolve-Path -LiteralPath "./skills/sop-edit/scripts/server.js").Path
$root = (Resolve-Path -LiteralPath "D:/SOP").Path
$sourceFile = Join-Path $root "示例.sopzip"
node $server --standalone --tools

$query = @{ file = $sourceFile; view = "pages"; limit = 20 }
$reply = $query | ConvertTo-Json -Compress |
    node $server --standalone --root $root --call sop_read
if ($LASTEXITCODE -ne 0) { throw "读取失败" }
$read = $reply | ConvertFrom-Json
$read
```

确认物理页码后，可以预览修改。页码含隐藏页，从 1 开始。示例只修改第 1 页工序名。

```powershell
$edit = @{
    file = $sourceFile
    revision = $read.revision
    preview = $true
    output = Join-Path $root "示例-修订稿.sopzip"
    operations = @(@{ op = "page"; page = 1; set = @{ processName = "复检" } })
}
$edit | ConvertTo-Json -Depth 8 -Compress |
    node $server --standalone --root $root --call sop_edit
if ($LASTEXITCODE -ne 0) { throw "预览失败" }
```

核对预览且确定要保存时执行下一段。请使用尚未存在的目标路径。若不指定 `output`，文件编辑可能直接更新原文件。

```powershell
$edit.preview = $false
$edit | ConvertTo-Json -Depth 8 -Compress |
    node $server --standalone --root $root --call sop_edit
if ($LASTEXITCODE -ne 0) { throw "保存失败" }
@{ file = $edit.output; view = "pages"; page = 1 } | ConvertTo-Json -Compress |
    node $server --standalone --root $root --call sop_read
```

## 注册为 MCP 服务

从支持 stdio 的 MCP 客户端启动 `node`，参数列在下方。把路径改为本机绝对路径。独立 MCP 服务必须传 `--root`，只授权实际需要处理的目录。服务按行收发 JSON-RPC 消息，不传 `--call`。使用 `mcpServers` 配置结构的客户端可参考以下示例。

```json
{
  "mcpServers": {
    "sop": {
      "command": "node",
      "args": [
        "D:/tools/sop-editor-mcp/skills/sop-edit/scripts/server.js",
        "--standalone",
        "--root",
        "D:/SOP"
      ]
    }
  }
}
```

要连接 Windows 桌面版，请从 `args` 中移除 `--standalone`、`--root` 及其目录。脚本优先连接已运行的实例。需要后台处理时，在脚本路径后追加 `"--exe", "D:/Apps/SOP/SOP编辑器快速版.exe"`。桌面模式按编辑器授权范围操作，先用 `sop_list` 核对程序同级的 `AI工作区` 和编辑器已配置的本地文档库，以返回的 `roots` 为准。

```powershell
'{}' | node $server --call sop_list
'{"view":"summary"}' | node $server --call sop_read
```

第二条命令需要有活动文档。未打开编辑器时，单文件操作应传 `file` 绝对路径。例如后台读取可以这样执行。

```powershell
$exe = "D:/Apps/SOP/SOP编辑器快速版.exe"
@{ file = "D:/Apps/SOP/AI工作区/示例.sopzip"; view = "summary" } |
    ConvertTo-Json -Compress | node $server --exe $exe --call sop_read
```

## 保存与核验

- 使用 `sop_read` 返回的最新 `revision`。发生版本冲突、超时或断线时先检查活动内容和输出文件，再决定是否重试。
- 对已关闭文件进行结构化修改会更新保存时间，另存时会更新文档文件名。既有版本历史保留，文件模式不会自动创建历史版本。
- AI 修改活动内容后仍会生成恢复草稿，写回原件需显式保存。操作活动文档时省略 `file`。即便指定了路径，与活动文档相同的文件仍按活动文档处理。`sop_edit` 和 `sop_image` 此时不接收 `output`。用 `sop_save` 的 `copy` 保存副本，或用 `saveAs` 切换到新文件。要让原窗口也保持不变，先复制再编辑副本。
- 检测到运行中的编辑器时，独立模式会拒绝实际写入。请使用桌面模式，以纳入尚未保存的内容。
- 独立模式读取包版本 1、正文版本 1–3，支持未加密的 STORE 或 DEFLATE 容器，包大小上限 512 MiB。原地写入前会创建 `.bak` 备份，备份路径见 `backup`。预览和仅查看摘要不会创建备份。
- `sop_batch` 首次调用取得预览，再携带 `confirmation` 提交相同参数。修改成功、保存成功和导出成功需要分别核对。不要把生产文件、会话记录、凭据或包含正文的调用结果提交到仓库。

详见[操作与示例](skills/sop-edit/references/operations.md)，包括页面范围、步骤、物料、图片标注、版本恢复和批量导出。
