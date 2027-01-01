"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const os = require("node:os");
const fs = require("node:fs/promises");
const zlib = require("node:zlib");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");
const { run } = require("../skills/sop-edit/scripts/offline");
const server = path.join(__dirname, "../skills/sop-edit/scripts/server.js");
const digest = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const operations = [{ op: "metadata", set: { productName: "新产品" } },
  { op: "page", page: 1, set: { processName: "核对标签及批次" } }];
const image = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0xff, 1, 2]);
const asset = { id: "abc", path: "assets/a.png", byteSize: image.length, hash: digest(image) };
const project = {
  fileType: "sop-template-project", schemaVersion: 3, document: { id: "example", globalInfo: {} },
  assets: { abc: asset }, pages: [{ stepCards: [], textCells: [], imageSlots: [{ key: "c1r1", assetId: "abc" }] }],
  history: [{ version: 1, pages: [{ textCells: [{ key: "c8r1", text: "旧工序" }] }] }], extra: { enabled: true }
};

// A small independent writer for synthetic fixtures, including descriptors.
function checksum(data) {
  let n = -1;
  for (const b of data) {
    n ^= b;
    for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  }
  return ~n >>> 0;
}
function fixture({ compressed = true, descriptor = true, extra = "附属/记录.bin", body = project } = {}) {
  const manifest = { fileType: "sop-template-package", packageVersion: 1, documentPath: "custom/body.json", assetCount: 1 };
  const parts = [["manifest.json", Buffer.from(JSON.stringify(manifest))],
    [manifest.documentPath, Buffer.from(JSON.stringify(body))], ["assets/a.png", image],
    ["thumbnails/thumb.webp", Buffer.from("thumb")], [extra, Buffer.from("unknown data")]];
  const contents = [], directory = [];
  let offset = 0;
  for (const [filename, raw] of parts) {
    const name = Buffer.from(filename), useZip = compressed && filename.endsWith(".json");
    const data = useZip ? zlib.deflateRawSync(raw) : raw;
    const bodyDescriptor = descriptor && filename === manifest.documentPath;
    const local = Buffer.alloc(30), central = Buffer.alloc(46), sizes = Buffer.alloc(12);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(bodyDescriptor ? 0x808 : 0x800, 6);
    local.writeUInt16LE(useZip ? 8 : 0, 8);
    local.writeUInt16LE(name.length, 26);
    sizes.writeUInt32LE(checksum(raw), 0);
    sizes.writeUInt32LE(data.length, 4);
    sizes.writeUInt32LE(raw.length, 8);
    if (!bodyDescriptor) sizes.copy(local, 14);
    central.writeUInt32LE(0x02014b50);
    local.copy(central, 6, 4, 30);
    sizes.copy(central, 16);
    central.writeUInt32LE(offset, 42);
    contents.push(local, name, data);
    if (bodyDescriptor) contents.push(Buffer.from([80, 75, 7, 8]), sizes);
    directory.push(central, name);
    offset += local.length + name.length + data.length + (bodyDescriptor ? 16 : 0);
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(parts.length, 8);
  end.writeUInt16LE(parts.length, 10);
  end.writeUInt32LE(Buffer.concat(directory).length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...contents, ...directory, end]);
}

async function sample(t, options) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "sop-test-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const file = path.join(root, "测试.sopzip");
  const original = fixture(options);
  await fs.writeFile(file, original);
  return { file, root, original, revision: digest(original) };
}

test("standalone CLI reads, previews and writes only the specified archive", async t => {
  const { file, root, original, revision } = await sample(t);
  function call(tool, args) {
    const result = spawnSync(process.execPath, [server, "--standalone", "--call", tool], {
      input: JSON.stringify(args) + "\n", encoding: "utf8", windowsHide: true,
      env: { ...process.env, SOP_AI_HOME: root }
    });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  }
  assert.equal(call("sop_read", { file }).revision, revision);
  const preview = call("sop_edit", { file, operations, revision, preview: true });
  assert.equal(preview.changed, 3);
  assert.equal(preview.revision, revision);
  assert.deepEqual(await fs.readdir(root), [path.basename(file)]);
  assert.deepEqual(await fs.readFile(file), original);
  const result = call("sop_edit", { file, operations, revision });
  assert.equal(result.changed, 3);
  assert.notEqual(result.revision, revision);
  assert.deepEqual(await fs.readFile(result.backup), original);
  assert.equal((await fs.readdir(root)).length, 2);
  const saved = await fs.readFile(file);
  assert.equal(result.revision, digest(saved));
  assert.equal(call("sop_read", { file, view: "page" }).processName, "核对标签及批次");
  const untouched = data => data.subarray(data.indexOf("assets/a.png") - 30, data.indexOf(Buffer.from([80, 75, 1, 2])));
  assert.deepEqual(untouched(saved), untouched(original));
  const header = saved.indexOf("custom/body.json") - 30;
  const start = header + 30 + saved.readUInt16LE(header + 26);
  const raw = zlib.inflateRawSync(saved.subarray(start, start + saved.readUInt32LE(header + 18)));
  const parsed = JSON.parse(raw.toString());
  assert.deepEqual(parsed.history, project.history);
  assert.deepEqual(parsed.extra, project.extra);
  assert.deepEqual(parsed.assets, project.assets);
  await assert.rejects(run("sop_edit", { file, operations, revision }), /revision/);
  assert.deepEqual(await fs.readFile(file), saved);
});

test("ZIPSOP aliases still require a valid package and preserve the source", async t => {
  const {root,original,revision}=await sample(t);
  const file=path.join(root,"样例.ZIPSOP");
  const output=path.join(root,"新稿.sopzip");
  await fs.writeFile(file,original);
  assert.equal((await run("sop_read",{file})).revision,revision);
  await run("sop_edit",{file,output,operations,revision});
  assert.equal((await run("sop_read",{file:output})).metadata.productName,"新产品");
  assert.deepEqual(await fs.readFile(file),original);
  await fs.writeFile(file,"not a project");
  await assert.rejects(run("sop_read",{file}));
});

test("STORE save-as is exclusive and leaves input unchanged", async t => {
  const { file, original, root, revision } = await sample(t, { compressed: false, descriptor: false });
  const output = path.join(root, "新.sopzip");
  const args = { file, output, operations, revision };
  const result = await run("sop_edit", args);
  assert.equal(result.backup, null);
  assert.equal((await run("sop_read", { file: output })).metadata.productName, "新产品");
  await assert.rejects(run("sop_edit", args), /已存在/);
  assert.deepEqual(await fs.readFile(file), original);
  assert.deepEqual((await fs.readdir(root)).length, 2);
});

test("invalid paths, stale revisions, editor-only tools and concurrent writes fail closed", async t => {
  const { file, revision, root, original } = await sample(t);
  await assert.rejects(run("sop_read", { file: "relative.sopzip" }), /绝对路径/);
  await assert.rejects(run("sop_export", { file }), /仅支持/);
  await assert.rejects(run("sop_edit", { file, operations }), /revision/);
  await assert.rejects(run("sop_edit", { file, revision, operations: [...operations, { op: "unrecognized" }] }));
  await fs.writeFile(file + ".sop-edit.lock", "existing");
  await assert.rejects(run("sop_edit", { file, revision, operations }), { code: "EEXIST" });
  assert.deepEqual(await fs.readFile(file), original);
  assert.equal((await fs.readdir(root)).length, 2);
});

test("reject duplicate entries, traversal, incompatible schemas and mismatched resources", async t => {
  for (const options of [
    { extra: "../outside" }, { extra: "manifest.json" }, { body: { ...project, schemaVersion: 999 } },
    { body: { ...project, assets: { abc: { ...asset, hash: "wrong" } } } }
  ]) {
    const { file, revision, original } = await sample(t, options);
    await assert.rejects(run("sop_edit", { file, operations, revision }));
    assert.deepEqual(await fs.readFile(file), original);
  }
});
