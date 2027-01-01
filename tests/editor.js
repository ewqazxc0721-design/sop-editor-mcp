"use strict";
// Isolated Windows desktop fixtures. Never connect to the user's running session.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const assert = require("node:assert/strict");
const {spawn, spawnSync} = require("node:child_process");
const {once} = require("node:events");
const {setTimeout: delay} = require("node:timers/promises");
const {createInterface} = require("node:readline");
const digest = file => require("node:crypto").hash("sha256",fs.readFileSync(file));
const cli = process.env.SOP_TEST_CLI;
const exe = process.env.SOP_TEST_EDITOR;
const server = path.resolve(__dirname,"../skills/sop-edit/scripts/server.js");

function fixtures(){
  for(const file of [exe,cli])assert(file && path.isAbsolute(file) && fs.statSync(file).isFile(),"Set SOP_TEST_CLI and SOP_TEST_EDITOR to absolute paths");
  const root = fs.mkdtempSync(path.join(os.tmpdir(),"sop-cli-"));
  const dir = path.join(root,"本地 工单");
  fs.mkdirSync(dir);
  const env={...process.env,SOP_AI_TEST_ROOT:dir,SOP_AI_HOME:dir,TEMP:root,TMP:root,SOP_EDITOR_EXE:exe};
  for(const key of ["ELECTRON_RUN_AS_NODE","SOP_AI_WORKER_KEY","SOP_AI_WORKER_ID","SOP_AI_PARENT"])delete env[key];
  const children=new Set();
  function start(file,args,io="pipe"){
    const p=spawn(file,args,{windowsHide:true,env,cwd:dir,stdio:io});
    children.add(p);
    p.closed=once(p,"close").then(([code])=>{children.delete(p);return code});
    return p;
  }
  async function stop(p){
    if(!children.has(p))return;
    if(p.stdin)p.stdin.end();else p.kill();
    const guard=setTimeout(()=>p.kill(),5000);
    try{return await p.closed}finally{clearTimeout(guard)}
  }
  async function editor(){
    const p=start(exe,["--user-data-dir="+path.join(dir,"profile"),"--sop-ai-hidden"],"ignore");
    const records=path.join(dir,"SOP-Editor-AI");
    const until=Date.now()+30000;
    while(Date.now()<until && p.exitCode===null){
      if(fs.existsSync(records)&&fs.readdirSync(records).some(x=>/^[0-9a-f]{32}\.json$/.test(x))){
        await delay(60);
        return p;
      }
      await delay(30);
    }
    throw Error("The isolated editor did not start");
  }
  function invoke(args,body,expectFailure=false){
    const res=spawnSync(cli,args,{cwd:dir,env,windowsHide:true,encoding:"utf8",input:body===undefined?"":JSON.stringify(body)+"\n",timeout:120000,maxBuffer:6<<20});
    if(res.error)throw res.error;
    assert.equal(res.status,expectFailure?1:0,(res.stderr||res.stdout).slice(0,250));
    if(expectFailure)return JSON.parse(res.stderr).error;
    return JSON.parse(res.stdout);
  }
  async function session(kind){
    const mcp=kind==="mcp";
    const child=mcp ? start(process.execPath,[server,"--exe",exe]) : start(cli,["session"]);
    const lines=createInterface({input:child.stdout,crlfDelay:Infinity})[Symbol.asyncIterator]();
    let id=0;
    const send=data=>child.stdin.write(JSON.stringify(data)+"\n");
    async function receive(){
      const timer=setTimeout(()=>child.kill(),190000);
      try{
        const result=await lines.next();
        assert(!result.done,"client exited early");
        return JSON.parse(result.value);
      } finally{clearTimeout(timer)}
    }
    async function rpc(method,params={}){
      send({id:++id,jsonrpc:"2.0",method,params});
      const message=await receive();
      assert.equal(id,message.id);assert(!message.error);
      return message.result;
    }
    if(mcp){
      await rpc("initialize",{protocolVersion:"2025-06-18",capabilities:{},clientInfo:{name:"sop-acceptance",version:"1"}});
      send({jsonrpc:"2.0",method:"notifications/initialized"});
      assert.equal((await rpc("tools/list")).tools.length,8);
    }
    async function call(command,args={},apply=false){
      if(mcp){
        const result=await rpc("tools/call",{name:"sop_"+command,arguments:args});
        if(result.isError)throw Error(result.content[0].text);
        return JSON.parse(result.content[0].text);
      }
      send({command,args,apply});
      const result=await receive();
      if(!result.ok)throw Error(result.error);
      return result.result;
    }
    return {call,close:()=>stop(child)};
  }
  async function cleanup(){
    await Promise.all([...children].map(stop));
    // The packaged worker checks for a terminated parent once a second.
    await delay(2200);
    assert.equal(path.dirname(root),path.resolve(os.tmpdir()));
    assert.match(path.basename(root),/^sop-cli-[a-zA-Z0-9]{6}$/);
    assert(!fs.lstatSync(root).isSymbolicLink());
    await fs.promises.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:200});
  }
  return {dir,root,invoke,start,editor,stop,cleanup,session,env};
}
module.exports={fixtures,cli,exe,digest};
