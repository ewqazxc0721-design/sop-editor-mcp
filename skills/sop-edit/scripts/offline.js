"use strict";

// Standalone mode works on an explicitly chosen, closed .sopzip. There is
// no desktop session here: no live undo stack, workspace or cloud writes.
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const zlib = require("node:zlib");
const model = require("./sop-model");

const MiB = 1024 ** 2;
const hash = data => crypto.createHash("sha256").update(data).digest("hex");
const decoder = new TextDecoder("utf-8", { fatal: true });
function check(ok, message) {
  if (!ok) throw new Error(message);
}

function crc32(data) {
  if (zlib.crc32) return zlib.crc32(data);
  let crc = -1;
  for (const byte of data) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ -1) >>> 0;
}

function safeName(name) {
  return typeof name === "string" && name.length && !/[\\:\0]/.test(name) &&
    !name.replace(/\/$/, "").split("/").some(part => !part || part === "." || part === "..");
}

// Read the central directory without extracting files. Require an unambiguous
// local record per entry so we can splice the body without touching other data.
function indexZip(bytes) {
  const u16 = i => bytes.readUInt16LE(i);
  const u32 = i => bytes.readUInt32LE(i);
  let end = bytes.length - 22;
  const min = Math.max(0, end - 65535);
  while (end >= min && (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== bytes.length)) end--;
  check(end >= min, "无效 ZIP 结束记录");
  const count = u16(end + 10);
  const start = u32(end + 16);
  check(!u32(end + 4) && u16(end + 8) === count && count <= 20000 && start + u32(end + 12) === end,
    "不支持分卷、ZIP64 或异常目录");
  let cursor = start, total = 0;
  const entries = new Map();
  for (let n = 0; n < count; n++) {
    const central = cursor;
    check(central + 46 <= end && u32(central) === 0x02014b50, "ZIP 中央目录损坏");
    const flags = u16(central + 8), method = u16(central + 10);
    const crc = u32(central + 16), compressed = u32(central + 20), size = u32(central + 24);
    const nameLength = u16(central + 28), local = u32(central + 42);
    cursor += 46 + nameLength + u16(central + 30) + u16(central + 32);
    check(cursor <= end && !u16(central + 34) && !(flags & ~0x80e) && [0, 8].includes(method),
      "仅支持未加密的 STORE / DEFLATE 文件");
    total += size;
    check(size <= 128 * MiB && total <= 1024 * MiB, "SOP 包解压尺寸超出限制");
    const nameBytes = bytes.subarray(central + 46, central + 46 + nameLength);
    const name = decoder.decode(nameBytes);
    check(safeName(name) && !entries.has(name), "存在重复或不安全的包内路径");
    check(local + 30 <= start && u32(local) === 0x04034b50 && u16(local + 6) === flags &&
      u16(local + 8) === method && u16(local + 26) === nameLength &&
      bytes.subarray(local + 30, local + 30 + nameLength).equals(nameBytes), "ZIP 条目头部不匹配");
    const data = local + 30 + nameLength + u16(local + 28);
    let after = data + compressed;
    check(after <= start && (method !== 0 || size === compressed), "ZIP 条目长度错误");
    let details = local + 14;
    if (flags & 8) {
      details = after;
      if (u32(details) === 0x08074b50) details += 4;
      after = details + 12;
    }
    check(after <= start && u32(details) === crc && u32(details + 4) === compressed && u32(details + 8) === size,
      "ZIP 条目长度或校验值不匹配");
    entries.set(name, { central, local, data, after, flags, method, compressed, size, crc });
  }
  check(cursor === end, "ZIP 中央目录长度异常");
  let previous = 0;
  for (const entry of [...entries.values()].sort((a, b) => a.local - b.local)) {
    check(entry.local >= previous, "ZIP 条目重叠");
    previous = entry.after;
  }

  function read(name) {
    const entry = entries.get(name);
    check(entry, "SOP 包缺少必要条目");
    const data = bytes.subarray(entry.data, entry.data + entry.compressed);
    const result = entry.method ? zlib.inflateRawSync(data, { maxOutputLength: entry.size || 1 }) : data;
    check(result.length === entry.size && crc32(result) === entry.crc, "ZIP 内容校验失败");
    return result;
  }

  function replace(name, raw) {
    const target = entries.get(name);
    const data = target.method ? zlib.deflateRawSync(raw) : raw;
    const header = Buffer.from(bytes.subarray(target.local, target.data));
    const directory = Buffer.from(bytes.subarray(start));
    // The new sizes are known up front; omit an optional data descriptor.
    header.writeUInt16LE(target.flags & ~8, 6);
    header.writeUInt32LE(crc32(raw), 14);
    header.writeUInt32LE(data.length, 18);
    header.writeUInt32LE(raw.length, 22);
    const delta = target.data + data.length - target.after;
    for (const entry of entries.values()) {
      const c = entry.central - start;
      if (entry === target) {
        directory.writeUInt16LE(target.flags & ~8, c + 8);
        header.copy(directory, c + 16, 14, 26);
      } else if (entry.local > target.local) {
        directory.writeUInt32LE(entry.local + delta, c + 42);
      }
    }
    directory.writeUInt32LE(start + delta, end - start + 16);
    return Buffer.concat([bytes.subarray(0, target.local), header, data, bytes.subarray(target.after, start), directory]);
  }
  return { read, replace };
}

function unpack(bytes) {
  const zip = indexZip(bytes);
  const json = name => JSON.parse(decoder.decode(zip.read(name)));
  const manifest = json("manifest.json");
  check(manifest?.fileType === "sop-template-package" && Number(manifest.packageVersion) === 1,
    "不支持的 SOP 包版本");
  const name = manifest.documentPath ?? "document.json";
  check(safeName(name) && name !== "manifest.json" && !/^(assets|thumbnails)\//i.test(name), "无效正文路径");
  const project = json(name);
  check(project?.fileType === "sop-template-project" && [1, 2, 3].includes(Number(project.schemaVersion)) &&
    Number(manifest.schemaVersion ?? project.schemaVersion) === Number(project.schemaVersion) &&
    project.document && typeof project.document === "object" && !Array.isArray(project.document), "不支持的 SOP 正文版本");
  return { zip, name, manifest, project };
}

function verifyAssets({ zip, manifest, project }) {
  const assets = project.assets || {};
  const entries = Object.entries(assets);
  check(manifest.assetCount == null || Number(manifest.assetCount) === entries.length, "图片登记数量不符");
  const seen = new Set();
  for (const [id, asset] of entries) {
    check(asset && (asset.id == null || asset.id === id) && safeName(asset.path) &&
      asset.path.startsWith("assets/") && !seen.has(asset.path), "图片登记信息无效");
    seen.add(asset.path);
    const data = zip.read(asset.path);
    check((!asset.byteSize || Number(asset.byteSize) === data.length) &&
      (!asset.hash || hash(data) === String(asset.hash).toLowerCase()), "图片长度或摘要校验失败");
  }
  function visit(node) {
    if (!node || typeof node !== "object") return;
    if (node.assetId) check(Object.hasOwn(assets, node.assetId), "正文或历史存在未登记的图片");
    for (const child of Object.values(node)) visit(child);
  }
  visit(project.pages);
  visit(project.history);
  visit(project.document.globalInfo);
}

function filePath(value) {
  check(typeof value === "string" && path.isAbsolute(value) && /\.(?:sopzip|zipsop)$/i.test(value),
    "请明确提供 .sopzip 或 .zipsop 绝对路径，独立模式无法读取活动文档");
  return path.normalize(value);
}

async function load(file) {
  const stat = await fs.lstat(file);
  check(stat.isFile() && stat.size > 0 && stat.size <= 512 * MiB, "仅支持 512 MiB 以内的常规 SOP 文件");
  return fs.readFile(file);
}

async function writeNew(file, bytes) {
  const handle = await fs.open(file, "wx", 0o600);
  try {
    await handle.writeFile(bytes);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function publish(file, destination, original, revision, bytes) {
  const overwrite = destination === file;
  const suffix = crypto.randomUUID();
  const temporary = path.join(path.dirname(destination), ".sop-" + suffix + ".tmp");
  const backup = overwrite ? file + "." + suffix + ".bak" : null;
  const verifySource = async () => check(hash(await load(file)) === revision, "文件已变更，请重新读取 revision");
  const lock = file + ".sop-edit.lock";
  // Cooperating standalone writers share this lock. A fresh digest also catches
  // edits from outside this tool before publishing the replacement.
  const guard = overwrite ? await fs.open(lock, "wx", 0o600) : null;
  try {
    await verifySource();
    await writeNew(temporary, bytes);
    if (backup) {
      await writeNew(backup, original);
      check(hash(await fs.readFile(backup)) === revision, "备份校验失败");
    }
    await verifySource();
    if (overwrite) await fs.rename(temporary, destination);
    else await fs.link(temporary, destination);
    check(hash(await load(destination)) === hash(bytes), "写后校验失败，请检查文件和备份");
    return backup;
  } finally {
    await fs.unlink(temporary).catch(() => {});
    if (guard) {
      await guard.close();
      await fs.unlink(lock);
    }
  }
}

exports.run = async function run(tool, args) {
  check(tool === "sop_read" || tool === "sop_edit", "独立模式仅支持 sop_read、sop_edit");
  const file = filePath(args?.file);
  const original = await load(file);
  const revision = hash(original);
  if (tool === "sop_edit") {
    check(args.revision === revision, "revision 缺失或文件已变更，请先执行 sop_read");
    check(args.preview === undefined || typeof args.preview === "boolean", "preview 必须是布尔值");
  }
  const source = unpack(original);
  const { project, zip, name } = source;
  if (tool === "sop_read") return { revision, ...model.read(project, args) };
  const fileOut = args.output === undefined ? file : filePath(args.output);
  if (args.output !== undefined) {
    check(fileOut !== file, "另存路径不能与源文件相同");
    const found = await fs.lstat(fileOut).catch(error => {
      if (error.code !== "ENOENT") throw error;
      return null;
    });
    check(!found, "另存目标已存在");
  }
  verifyAssets(source);
  const result = model.edit(project, args.operations);
  const preview = args.preview ?? false;
  if (preview || (!result.changed && file === fileOut)) {
    return { file: fileOut, revision, ...result, preview, backup: null };
  }
  project.savedAt = new Date().toISOString();
  project.document.fileName = path.basename(fileOut);
  const raw = Buffer.from(JSON.stringify(project));
  const bytes = zip.replace(name, raw);
  check(bytes.length <= 512 * MiB, "写入后包大小超过限制");
  const checked = unpack(bytes);
  check(checked.zip.read(name).equals(raw), "写入前正文回读不一致");
  verifyAssets(checked);
  const backup = await publish(file, fileOut, original, revision, bytes);
  return { file: fileOut, revision: hash(bytes), ...result, preview, backup };
};
