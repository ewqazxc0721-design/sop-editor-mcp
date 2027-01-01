# SOP Editor CLI

用 `sop.exe` 控制 Windows 版 SOP 编辑器，读取、修改、保存和导出作业指导书。支持正在编辑的文档和授权目录下的文件。原 MCP 和离线脚本继续可用。公开下载不含桌面编辑器及业务文档。

## Windows x64

配套桌面版 1.15.0 的安装目录包含 `bin\sop.exe`。也可从 [Releases](https://github.com/ewqazxc0721-design/sop-editor-mcp/releases) 下载控制工具包。原生 CLI 无需另装 Node.js，也无需注册 MCP。只下载了工具包时，先打开兼容的桌面编辑器，或通过 `--exe` 指定可信桌面程序的绝对路径（也可设置 `SOP_EDITOR_EXE`）。在解压目录运行时请用 `.\sop.exe`。

```powershell
sop --version
sop list
sop read --view pages
sop read --page 1
sop schema edit
```

`list` 返回授权目录 `roots`。省略 `--file` 代表唯一活动文档，包括未保存内容。无活动窗口时，文件操作需提供 `--file` 绝对路径。多窗口时会拒绝自动选择。下例先预览当前文档第 1 页的工序名。

```powershell
$p = sop read --page 1 | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw "读取失败" }
sop edit --revision $p.revision --page 1 --process "复检"
```

核对无误后再提交。活动文档可以撤销，提交后仍需单独保存。

```powershell
$edit = sop edit --revision $p.revision --page 1 --process "复检" --apply | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw "请回读状态，勿重复提交" }
sop read --page 1
# 已有保存路径且确认写回时可执行 sop save --revision $edit.revision
```

| 命令 | 用途 |
| --- | --- |
| `sop list`、`sop read` | 查活动文档、目录、工序、步骤、版本和图片 |
| `sop edit`、`sop image` | 改文字、物料或图片。默认预览，需要 `--revision`，加 `--apply` 才提交 |
| `sop tool` | 读取 BOM 或按产量计算提料数据 |
| `sop export` | 如 `sop export --pdf "D:\SOP\新文件.pdf"`，也可选 PPTX、XLSX 或两种 TXT |
| `sop save` | 显式保存、另存、复制、撤销、重做、快照和回退 |
| `sop batch` | 先按文件预览，复核后以相同参数和 `confirmation` 提交 |

### 脚本与连续调用

参数名与 `sop schema 命令` 一致。可通过 `--input 文件` 或 `--stdin` 输入一个 UTF-8 JSON 对象。成功向标准输出写入 JSON，失败在标准错误返回 JSON 并以非零状态退出。批量部分成功时仍保留逐项结果，不能重复执行已成功项。详情见[技能操作示例](skills/sop-edit/references/operations.md)。

在同一进程内连续调用时执行 `sop session`，每行传入一个 JSON 请求，每行读取一个 `{"ok":true,"result":...}` 或失败回复。输入结束时进程退出。有失败请求时退出码非零。下面两条只读命令可直接在 PowerShell 中运行。

```powershell
@('{"command":"list"}','{"command":"read","args":{"view":"pages"}}') | sop session
```

### 构建与验收

在 Windows 上使用 Go 1.24 以上版本构建，测试辅助脚本用 Node.js 22 以上版本。生产 CLI 只依赖 Go 标准库。运行 `go generate ./cmd/sop` 可以从原工具定义刷新参数表。

```powershell
go test ./...
go build -buildvcs=false -trimpath -ldflags "-s -w" -o sop.exe ./cmd/sop
node --test tests/*.test.js
```

未指定测试程序时会跳过桌面集成测试。发布前使用 [Windows 验收脚本](tests/acceptance.ps1) 在隔离目录启动兼容桌面版，校验 8 个命令及旧 MCP 兼容性，并可选择执行测速。

```powershell
.\tests\acceptance.ps1 -Editor "D:\Apps\SOP\SOP编辑器快速版.exe" -BenchmarkOutput ".\benchmark.json"
```

测速在同机交替执行，丢弃两轮预热。分别统计首次连接、已连接会话和无窗口时的文件读取。可加 `-ReadOnlySample` 传入本地样本，脚本只在副本上运行，结束时核对原件哈希。报告包含中位数、P95 及原始耗时，不收录文档正文。Windows 桌面版 1.15.0 及本仓库离线脚本也可读取后缀为 `.zipsop` 的有效同格式项目包，新建文件建议使用 `.sopzip`。

## 兼容模式与技能安装

### 从源码 ZIP 安装到 Codex

**[下载源码 ZIP](https://github.com/ewqazxc0721-design/sop-editor-mcp/archive/refs/heads/main.zip)**　无需 GitHub 账号、Git 或 GitHub CLI。源码 ZIP 不含编译好的 exe。

1. 在使用 Codex 的电脑上准备好 [Node.js 22 或更高版本](https://nodejs.org/zh-cn/download)。插件仅使用内置模块，无需 `npm install`。
2. 将 ZIP **全部解压**，打开含有 `install.js` 的文件夹。Windows 用户双击 **`install-windows.cmd`**。也可在该目录打开终端，执行 `node install.js`。
3. 提示安装成功后，打开一个新的 Codex 会话，选择一份已关闭的 SOP 文件，输入下面这句话。

> 请用 $sop-edit 读取我提供的 SOP，列出各页工序，标明隐藏页。只读取，不修改文件。

默认安装仅复制技能到当前用户的 Codex 技能目录。安装后可直接调用技能处理已关闭的文件，无需运行桌面编辑器。安装不会自动注册 MCP、授权文档目录或覆盖不同版本的同名技能。

## 选择使用方式

| 工作方式 | 适用场景 | 启动参数 |
|---|---|---|
| 独立模式 | 读取、编辑已关闭的文件，仅提供 `sop_read`、`sop_edit` | `--standalone --root <授权目录>` |
| 已打开的编辑器 | 操作当前未保存内容、图片、版本、提料、导出 | 已启动支持 MCP 的 Windows 版 SOP 编辑器，省略 `--standalone` |
| 后台引擎 | 无打开窗口时处理指定文件或批量任务 | `--exe <桌面程序绝对路径>`，也可设 `SOP_EDITOR_EXE` |

## 可选操作 · 注册 Codex MCP 服务

需要在客户端直接调用 `sop_*` 工具时，先确认终端能执行 `codex mcp list`。在解压目录选择以下一种方式，替换为自己的实际路径。已有不同的同名 MCP 配置时，安装程序会停止并保留原配置。

```powershell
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
