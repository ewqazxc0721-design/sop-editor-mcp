"use strict";
const str = {type:"string"}, n = {type:"number"}, flag = {type:"boolean"}, int = {type:"integer",minimum:1};
const obj = (properties,required=[]) => ({type:"object",properties,required,additionalProperties:false});
const pick = s => ({type:"string",enum:s.split(" ")});
const many = (items,maxItems=100) => ({type:"array",items,maxItems});
const target = {file:{type:"string",description:"省略表示当前文档，文件用绝对路径"}};
const range = {offset:{type:"integer",minimum:0},limit:int,query:str};
const change = {...target,revision:str,preview:flag,output:str};
const materials = {stations:many(str),quantity:int,countryRuns:many(obj({country:str,quantity:int},["country","quantity"])),country:str,delimiter:pick("tab comma dunhao")};
const operations = many(obj({op:pick("metadata page step material movePage moveStep"),scope:pick("all visible defaults page"),page:int,index:int,to:int,
  set:{type:"object",description:"metadata: productName assemblyModule sopNumber version date author materialTableEnabled. page 另有 processName standardTime people materialAreaText materialNote hidden. step: description note. material: name number spec."}},["op"]));
const tool = (name,description,props,required=[])=>({name,description,inputSchema:obj(props,required)});
module.exports = [
  tool("sop_list","列出活动文档、授权根目录和文件，directory 指定子目录。",{directory:str,...range}),
  tool("sop_read","先读取 revision。页、步骤、物料序号从 1 起，含隐藏页。只按需获取字段。",{...target,view:pick("summary metadata pages page materials images history search"),page:int,fields:many(str),...range}),
  tool("sop_edit","批量修改同一文档，一次撤销。metadata 默认 all。保存文件默认备份后原地更新，output 另存。",{...change,operations},["revision","operations"]),
  tool("sop_image","先读 images 取得 slot 键及标注 id。replace 用 image，collage 用 images，路径为本地文件。",{...change,page:int,slot:str,action:pick("replace collage placement add update remove"),image:str,images:many(str,8),mode:pick("horizontal vertical"),clearOverlays:flag,id:str,type:pick("arrow rect circle text bubble stamp"),x:n,y:n,width:n,height:n,x1:n,y1:n,x2:n,y2:n,cx:n,cy:n,r:n,controlX:n,controlY:n,tailX:n,tailY:n,color:str,text:str,fontSize:n,scale:n,allowUnderfill:flag},["revision","page","slot","action"]),
  tool("sop_tool","查询 BOM 或提料数据。bomFile 指定工作簿，否则使用已加载 BOM。",{...target,action:pick("bom materials"),bomFile:str,...materials,...range},["action"]),
  tool("sop_export","导出当前内容到全新 output 路径。可指定 page。quick/research 为 TXT。",{...target,format:pick("pdf pptx xlsx quick research"),output:str,page:int,...materials},["format","output"]),
  tool("sop_save","活动文档保存、另存、撤销、重做、创建版本、回滚。回滚需 version 和 confirm=true。已保存文件支持 copy。",{...target,revision:str,action:pick("save saveAs copy undo redo snapshot rollback"),output:str,version:int,confirm:flag},["revision","action"]),
  tool("sop_batch","批量文件编辑或导出。先预览，再将返回的 confirmation 与相同参数一起提交。输出逐文件结果。",{action:pick("edit export"),files:many(str,30),operations,format:pick("pdf pptx xlsx quick research"),outputs:many(str,30),confirmation:str,...materials},["action","files"])
];
