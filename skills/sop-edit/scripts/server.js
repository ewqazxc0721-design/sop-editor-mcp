#!/usr/bin/env node
"use strict";
const fs=require("node:fs/promises"), path=require("node:path"), net=require("node:net");
const {spawn}=require("node:child_process"), {randomBytes}=require("node:crypto");
const {setTimeout:pause}=require("node:timers/promises");
const options=process.argv.slice(2);
function value(name) {
  const i=options.indexOf(name);
  return i===-1 ? "" : options[i+1] || "";
}
const standalone=options.includes("--standalone"), call=value("--call");
const tools=require("./tools").filter(x=>!standalone||["sop_read","sop_edit"].includes(x.name));
const directory=path.join(process.env.SOP_AI_HOME||process.env.LOCALAPPDATA||require("node:os").homedir(),"SOP-Editor-AI");
const pipe=id=>"\\\\.\\pipe\\sop-ai-"+id;
let worker;
async function sessions(){
  const records=[];
  const names=await fs.readdir(directory).catch(e=>{if(e.code==="ENOENT")return [];throw e});
  for(const name of names.filter(n=>/^[a-f0-9]{32}\.json$/.test(n))){
    try{
      const record=JSON.parse(await fs.readFile(path.join(directory,name),"utf8"));
      if(record.id+".json"!==name||!Number.isSafeInteger(record.pid)||record.pid<1)continue;
      process.kill(record.pid,0);
      records.push(record);
    }catch(e){if(!["ENOENT","ESRCH"].includes(e.code))throw e}
  }
  return records;
}
function send(record,tool,args) {
  return new Promise((resolve,reject)=>{
    const s=net.createConnection(pipe(record.id));
    let data="";
    s.setTimeout(180000,()=>s.destroy(Error("编辑器响应超时，请回读状态后再操作")));
    s.on("error",reject).on("connect",()=>s.write(JSON.stringify({tool,args,key:record.key})+"\n"));
    s.setEncoding("utf8");
    s.on("data",chunk=>{
      data+=chunk;
      if(data.length>4*1024*1024)return s.destroy(Error("结果过大，请缩小查询范围"));
      if(!data.includes("\n"))return;
      s.destroy();
      try {
        const result=JSON.parse(data);
        if(result.error) reject(Error(result.error));
        else resolve(result.value);
      }catch(e){reject(e)}
    });
    s.on("close",()=>reject(Error("编辑器已断开，请先核对结果")));
  });
}
async function getWorker(){
  if(worker&&worker.proc.exitCode===null&&!worker.proc.killed)return worker;
  const exe=value("--exe")||process.env.SOP_EDITOR_EXE;
  if(!exe||!path.isAbsolute(exe))throw Error("请打开支持 MCP 的 SOP 编辑器或配置 --exe。仅处理已关闭的文件可使用 --standalone。");
  const id=randomBytes(16).toString("hex"),key=randomBytes(32).toString("hex");
  const proc=spawn(exe,["--sop-ai-worker"],{stdio:"ignore",windowsHide:true,
    env:{...process.env,SOP_AI_WORKER_ID:id,SOP_AI_WORKER_KEY:key,SOP_AI_PARENT:String(process.pid)}});
  let failure;
  proc.on("error",error=>{failure=error});
  proc.unref();
  for(let i=0;i<200&&!failure&&proc.exitCode===null;i++){
    await pause(100);
    try{
      await send({id,key},"ping",{});
      return worker={proc,id,key};
    }catch(e){if(e.code!=="ENOENT")throw e}
  }
  throw failure||Error("后台引擎未能启动，请确认编辑器版本与路径");
}
async function withinRoot(file,output){
  const root=value("--root");
  if(!root||!file||!path.isAbsolute(file))throw Error("独立 MCP 需要 --root 授权目录与 file 绝对路径");
  const full=await fs.realpath(output?path.dirname(file):file);
  const rel=path.relative(await fs.realpath(root),full);
  if(rel===".."||rel.startsWith(".."+path.sep)||path.isAbsolute(rel))throw Error("超出授权目录");
}
async function run(name,args){
  const def=tools.find(x=>x.name===name);
  if(!def||!args||typeof args!=="object"||Array.isArray(args))throw Error("无效的 SOP 工具或参数");
  for(const field of def.inputSchema.required) if(args[field]===undefined)throw Error("缺少 "+field);
  for(const field of Object.keys(args)){
    if(!Object.hasOwn(def.inputSchema.properties,field))throw Error("未知参数 "+field);
    const {type,enum:allowed}=def.inputSchema.properties[field], v=args[field];
    if((type==="array"?!Array.isArray(v):type==="integer"?!Number.isSafeInteger(v):typeof v!==type)||(allowed&&!allowed.includes(v)))throw Error("参数错误 "+field);
  }
  const active=await sessions();
  if(standalone){
    if(active.length&&name==="sop_edit"&&!args.preview)throw Error("编辑器正在运行，请通过桌面接口修改，避免覆盖未保存的编辑");
    if(!call||value("--root")){
      await withinRoot(args.file);
      if(args.output)await withinRoot(args.output,true);
    }
    return require("./offline").run(name,args);
  }
  if(active.length>1)throw Error("有多个 SOP 编辑器窗口，请保留目标实例再操作");
  if(!active.length&&!args.file&&!["sop_list","sop_batch"].includes(name))throw Error("当前无活动文档，请指定 file");
  return send(active[0]||await getWorker(),name,args);
}
async function rpc(msg){
  const {id,method,params={}}=msg;
  if(id===undefined)return;
  const response={jsonrpc:"2.0",id};
  if(method==="initialize"){
    const version=params.protocolVersion;
    response.result={protocolVersion:["2024-11-05","2025-03-26","2025-06-18","2025-11-25"].includes(version)?version:"2025-06-18",capabilities:{tools:{}},serverInfo:{name:"sop-editor",version:"1.0.0"}};
  }else if(method==="ping")response.result={};
  else if(method==="tools/list")response.result={tools};
  else if(method==="tools/call"){
    try{
      const data=await run(params.name,params.arguments||{});
      response.result={content:[{type:"text",text:JSON.stringify(data)}]};
    }catch(e){response.result={isError:true,content:[{type:"text",text:e.message}]}}
  }else response.error={code:-32601,message:"Method not found"};
  console.log(JSON.stringify(response));
}
async function main(){
  if(options.includes("--tools"))return console.log(JSON.stringify(tools,null,2));
  const lines=require("node:readline").createInterface({input:process.stdin,crlfDelay:Infinity});
  for await(const line of lines){
    if(!line.trim())continue;
    if(line.length>1024*1024)throw Error("请求超过 1 MiB");
    if(call){console.log(JSON.stringify(await run(call,JSON.parse(line.replace(/^\uFEFF/,"")))));return}
    try{await rpc(JSON.parse(line))}catch{console.log(JSON.stringify({jsonrpc:"2.0",id:null,error:{code:-32700,message:"Invalid request"}}))}
  }
  if(call)throw Error("请在标准输入提供单行 JSON");
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1});
module.exports={run};
