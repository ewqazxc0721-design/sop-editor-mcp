"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const {spawnSync}=require("node:child_process");

test("skill installation is repeatable, preserves edits and never rewrites Codex config",t=>{
  const home=fs.mkdtempSync(path.join(os.tmpdir(),"sop-test-home-"));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  const conf=path.join(home,"config.toml");
  const sample="# local configuration\n";
  fs.writeFileSync(conf,sample);
  const run=()=>spawnSync(process.execPath,[path.join(__dirname,"..","install.js")],{
    encoding:"utf8",env:{...process.env,CODEX_HOME:home},windowsHide:true
  });
  assert.equal(run().status,0);
  const skill=path.join(home,"skills","sop-edit");
  const files=fs.readdirSync(path.join(__dirname,"../skills/sop-edit"),{recursive:true,withFileTypes:true});
  for(const item of files.filter(t=>t.isFile())){
    const file=path.join(item.parentPath,item.name);
    const rel=path.relative(path.join(__dirname,"../skills/sop-edit"),file);
    assert.deepEqual(fs.readFileSync(file),fs.readFileSync(path.join(skill,rel)));
  }
  assert.equal(run().status,0);
  const target=path.join(skill,"SKILL.md");
  fs.appendFileSync(target,"\ncustom\n");
  assert.equal(run().status,1);
  assert(fs.readFileSync(target,"utf8").endsWith("\ncustom\n"));
  assert.equal(fs.readFileSync(conf,"utf8"),sample);
});
