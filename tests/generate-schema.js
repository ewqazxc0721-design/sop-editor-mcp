"use strict";
const {writeFileSync} = require("node:fs");
const {join} = require("node:path");
const tools = require("../skills/sop-edit/scripts/tools");
writeFileSync(join(__dirname, "../cmd/sop/schema.json"),tools.map(t=>JSON.stringify(t)).join(",\n").replace(/^/,"[\n")+"\n]\n");
