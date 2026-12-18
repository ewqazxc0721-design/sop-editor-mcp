#!/usr/bin/env node
// Install only the self-contained Skill. Register a server only with an explicit scope.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const args = process.argv.slice(2);
const home = process.env.CODEX_HOME || path.join(require("node:os").homedir(), ".codex");
const source = path.join(__dirname, "skills", "sop-edit");
const target = path.join(home, "skills", "sop-edit");
const files = ["SKILL.md", "agents/openai.yaml", "references/operations.md", "scripts/offline.js",
  "scripts/server.js", "scripts/tools.js", "scripts/sop-model.js"];
function install() {
  if (+process.versions.node.split(".")[0] < 22) throw Error("请安装 Node.js 22+");
  if (args.length && (args.length !== 2 || !["--root","--exe"].includes(args[0]))) {
    throw Error("用法 node install.js [--root 本地文档目录 | --exe 编辑器路径]");
  }
  const options = [];
  if (args.length) {
    const absolute = fs.realpathSync(args[1]);
    if (args[0] === "--root" && fs.statSync(absolute).isDirectory()) options.push("--standalone","--root",absolute);
    else if (args[0] === "--exe" && fs.statSync(absolute).isFile() && /\.exe$/i.test(absolute)) options.push("--exe",absolute);
    else throw Error("请检查授权目录或编辑器路径");
  }
  for (const rel of files) {
    const src = fs.readFileSync(path.join(source,rel)), dest = path.join(target,rel);
    if (fs.existsSync(dest) && !src.equals(fs.readFileSync(dest))) throw Error("已有不同版本，请先备份并移开 "+target);
  }
  for (const rel of files) {
    const dest = path.join(target,rel);
    fs.mkdirSync(path.dirname(dest),{recursive:true});
    if (!fs.existsSync(dest)) fs.copyFileSync(path.join(source,rel),dest,fs.constants.COPYFILE_EXCL);
  }
  console.log("Skill 已安装",target);
  if (!options.length) {
    console.log("请新建 Codex 会话，输入 $sop-edit 并选择一份 SOP 文档。");
    console.log("本次仅安装技能。如需注册 MCP，请查看 README.md。");
    return;
  }
  const server = path.join(target,"scripts","server.js");
  const command = (params) => {
    const result = spawnSync("codex", ["mcp", ...params], {encoding:"utf8",windowsHide:true});
    if (result.error) throw result.error;
    return result;
  };
  const check = command(["list","--json"]);
  if (check.status !== 0) throw Error("无法检查 Codex MCP 配置，仍可用 Skill 直接调用");
  const current = JSON.parse(check.stdout).find(x=>x.name==="sop-editor");
  const values = [server,...options];
  if (current) {
    if (current.transport.command === process.execPath && JSON.stringify(current.transport.args) === JSON.stringify(values)) {
      console.log("MCP 已注册");
      return;
    }
    throw Error("已有不同的 sop-editor 配置，未覆盖。请先用 codex mcp get sop-editor 核对。");
  }
  const added = command(["add","sop-editor","--",process.execPath,...values]);
  if (added.status !== 0) throw Error(added.stderr || "注册 MCP 失败");
  console.log("MCP 已注册。新会话中调用 $sop-edit。");
}
try { install(); } catch (e) { console.error(e.message); process.exitCode=1; }
