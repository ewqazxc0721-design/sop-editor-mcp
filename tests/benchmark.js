"use strict";
// Alternating paired trials. No document content or paths in the report.
const {fixtures,digest,exe,cli}=require("./editor");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {performance}=require("node:perf_hooks");
const {setTimeout:delay}=require("node:timers/promises");
const {isDeepStrictEqual}=require("node:util");
const {spawnSync}=require("node:child_process");
const server=path.resolve(__dirname,"../skills/sop-edit/scripts/server.js");

function stats(a){
  const s=a.toSorted((x,y)=>x-y), mid=s.length>>1;
  const med=s.length%2?s[mid]:(s[mid-1]+s[mid])/2;
  return {median_ms:+med.toFixed(3),p95_ms:+s[Math.ceil(0.95*s.length)-1].toFixed(3)};
}
async function pair(label,n,mcp,cliMethod){
  const samples=[[],[]];
  for(let i=-2;i<n;i++){
    const outputs=[];
    for(const k of (i%2===0?[0,1]:[1,0])){
      const task=k===0?mcp:cliMethod;
      const start=performance.now();
      const result=await task();
      const ms=performance.now()-start;
      if(i>=0)samples[k].push(+ms.toFixed(5));
      outputs[k]=result;
    }
    // The unsaved live document is serialized with the time of each query.
    if(label.endsWith("active summary")){
      for(const item of outputs){
        assert(Number.isFinite(Date.parse(item.savedAt)));
        delete item.savedAt;
      }
    }
    assert(isDeepStrictEqual(outputs[0],outputs[1]),"response mismatch: "+label);
  }
  const a=stats(samples[0]),b=stats(samples[1]);
  assert(b.median_ms>0);
  const data={label,n,mcp:a,cli:b,ratio:+(a.median_ms/b.median_ms).toFixed(3),delta_percent:+(100*(1-b.median_ms/a.median_ms)).toFixed(1)};
  console.error(JSON.stringify(data));
  return {...data,samples_ms:{mcp:samples[0],cli:samples[1]}};
}
async function main(){
  const f=fixtures();
  const input=process.env.SOP_BENCH_SAMPLE;
  const before=input&&digest(input);
  const file=path.join(f.dir,"样本.sopzip");
  const results=[];
  try{
    const editor=await f.editor();
    assert.deepEqual(f.invoke(["list"]).roots,[f.dir]);
    const active=f.invoke(["read"]);
    if(input)fs.copyFileSync(input,file,fs.constants.COPYFILE_EXCL);
    else f.invoke(["save","--revision",active.revision,"--action","copy","--output",file]);
    const original=digest(file);
    const summary=f.invoke(["read","--file",file]);
    const details={size_bytes:fs.statSync(file).size, pages:summary.pageCount,visible:summary.visiblePageCount};
    // One command from a new process. Include MCP initialization + tools/list.
    const coldMcp=async()=>{
      const m=await f.session("mcp");
      try{return await m.call("read")}finally{await m.close()}
    };
    function legacyCall(){
      const res=spawnSync(process.execPath,[server,"--exe",exe,"--call","sop_read"],{input:"{}\n",encoding:"utf8",windowsHide:true,timeout:30000,env:f.env,cwd:f.dir});
      assert.equal(res.status,0,res.stderr);
      return JSON.parse(res.stdout);
    }
    const fresh=()=>f.invoke(["read"]);
    await fresh();
    results.push(await pair("fresh client / active summary",30,coldMcp,fresh));
    results.push(await pair("legacy --call / active summary",20,legacyCall,fresh));
    const m=await f.session("mcp"),c=await f.session("cli");
    try{
      results.push(await pair("resident MCP vs one-shot CLI / active summary",40,()=>m.call("read"),fresh));
      results.push(await pair("resident clients / active summary",120,()=>m.call("read"),()=>c.call("read")));
      const query={file,view:"pages",fields:["page","processName","hidden"]};
      results.push(await pair("resident clients / file pages",20,()=>m.call("read",query),()=>c.call("read",query)));
      const next={revision:active.revision,preview:true,operations:[{op:"page",page:1,set:{processName:"验收工位"}}]};
      results.push(await pair("resident clients / preview",40,()=>m.call("edit",next),()=>c.call("edit",next)));
    }finally{await c.close();await m.close()}
    await f.stop(editor);
    await delay(350);
    async function first(service){
      const start=performance.now();
      const s=service==="mcp"?await f.session("mcp"):null;
      const data=s?await s.call("read",{file}):f.invoke(["read","--file",file]);
      if(s)await s.close();
      const elapsed=performance.now()-start;
      assert(data.revision===original && data.pageCount===summary.pageCount);
      // Let the old worker exit between runs. No wait is included in latency.
      await delay(1550);
      return {elapsed,data};
    }
    const times={mcp:[],cli:[]};
    for(let i=-2;i<10;i++){
      const outputs=[];
      for(const side of i%2===0?["mcp","cli"]:["cli","mcp"]){
        const result=await first(side);
        outputs.push(result.data);
        if(i>=0)times[side].push(+result.elapsed.toFixed(5));
      }
      assert(isDeepStrictEqual(...outputs),"background responses differ");
    }
    const a=stats(times.mcp),b=stats(times.cli);
    const bg={label:"fresh clients / background file summary",n:10,mcp:a,cli:b,ratio:+(a.median_ms/b.median_ms).toFixed(3),delta_percent:+(100*(1-b.median_ms/a.median_ms)).toFixed(1)};
    console.error(JSON.stringify(bg));
    results.push({...bg,samples_ms:times});
    assert.equal(digest(file),original);
    console.log(JSON.stringify({host:{platform:process.platform,arch:process.arch,node:process.version},
      runtime:{editor_sha256:digest(exe),asar_sha256:digest(path.join(path.dirname(exe),"resources","app.asar")),cli_sha256:digest(cli),server_sha256:digest(server)},
      warmup_pairs:2,sample:details,results},null,2));
  }finally{
    await f.cleanup();
    if(input)assert.equal(digest(input),before);
  }
}
main().catch(e=>{console.error(e.stack);process.exitCode=1});
