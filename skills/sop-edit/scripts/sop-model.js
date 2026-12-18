"use strict";

// Shared by the isolated editor renderer and the offline package service.
// Only slots() returns live records. Other reads return detached projections.
(() => {
  const metadata = {
    productName: ["c4r1", "  产品名称/编号："],
    assemblyModule: ["c13r1", "  组装模块："],
    sopNumber: ["c1r27", "SOP编号："],
    version: ["c1r27", "版本："],
    date: ["c1r27", "日期："],
    author: ["c8r27", "  编制："],
    reviewer: ["c11r27", "   审核："],
    approver: ["c14r27", "  批准："]
  };
  const pageFields = {
    ...metadata,
    processName: ["c8r1", "  工序："],
    standardTime: ["c5r26", "  标准工时："],
    people: ["c5r26", "人员："],
    materialAreaText: ["materialAreaText", null],
    materialNote: ["c1r24", ""]
  };
  const grouped = { c1r27: ["sopNumber", "version", "date"], c5r26: ["standardTime", "people"] };
  const materialLabels = { name: "物料名称：", number: "物料编号：", spec: "规格/数量：" };
  const stepLabels = { description: null, note: "  特殊标注：" };
  const materialRows = [3, 6, 9, 12, 15, 18, 21];
  const own = (record, key) => Object.prototype.hasOwnProperty.call(record, key);
  const isRecord = value => !!value && typeof value === "object" && !Array.isArray(value);
  const text = value => typeof value === "string" || typeof value === "number" ? String(value) : "";
  const hidden = page => [true, 1, "true", "1"].includes(page.hidden);
  const cells = (page, key) => (page.textCells || []).filter(cell => cell?.key === key);
  const materialKey = (index, field) => "c3r" + (materialRows[index - 1] + Object.keys(materialLabels).indexOf(field));

  function check(condition, message) {
    if (!condition) throw new Error(message);
  }

  function checkProject(project) {
    check(isRecord(project) && Array.isArray(project.pages) && project.pages.every(isRecord), "无效 SOP 页面数据");
    check(project.fileType == null || project.fileType === "sop-template-project", "无效 SOP 文件类型");
    check(project.schemaVersion == null || [1, 2, 3].includes(Number(project.schemaVersion)), "不支持的 SOP 正文版本");
  }

  function position(value, max, label) {
    check(Number.isInteger(value) && value >= 1 && value <= max, label + "超出范围（从 1 开始）");
    return value - 1;
  }

  function fieldSpec(key, label) {
    return grouped[key]?.map(name => [name, pageFields[name][1]]) || [["value", label]];
  }

  // The editor gives structured values priority over the rendered label text.
  function valueOf(cell, label, field) {
    if (!cell) return "";
    const raw = text(cell.text);
    if (label === null) return raw;
    const spec = fieldSpec(cell.key, label);
    const index = spec.length === 1 ? 0 : spec.findIndex(([name]) => name === field);
    if (cell.values?.length) {
      const value = cell.values.find(item => item.key === spec[index][0]) || cell.values[index];
      return text(value?.text);
    }
    if (!label) return raw;
    const start = raw.indexOf(label.trim());
    if (start < 0) return spec.length === 1 ? raw.trim() : "";
    const from = start + label.trim().length;
    for (const [, next] of spec.slice(index + 1)) {
      const end = raw.indexOf(next.trim(), from);
      if (end >= 0) return raw.slice(from, end).trim();
    }
    return raw.slice(from).trim();
  }

  function writeCell(cell, label, field, value) {
    if (label === null) {
      cell.text = value;
      return;
    }
    const spec = fieldSpec(cell.key, label);
    const previous = cell.values || [];
    const values = spec.map(([key, prefix], index) => ({
      ...(previous.find(item => item.key === key) || previous[index]),
      key,
      text: key === field || key === "value" ? value : valueOf(cell, prefix, key)
    }));
    cell.text = spec.map(([, prefix], i) => prefix + values[i].text).join("");
    cell.values = values.concat(previous.filter((item, i) => i >= spec.length && !spec.some(([key]) => key === item.key)));
  }

  function pageValue(page, field, defaults) {
    if (field === "hidden") return hidden(page);
    if (field === "materialTableEnabled") return page.materialTableEnabled ?? defaults.materialTableEnabled;
    const [key, label] = pageFields[field];
    const cell = cells(page, key)[0] || (field === "processName" && cells(page, "c5r1")[0]);
    return valueOf(cell, label, field);
  }

  function metadataOf(project, page) {
    const info = project.document?.globalInfo || {};
    const result = { materialTableEnabled: info.materialTableEnabled !== false };
    for (const name of Object.keys(metadata)) result[name] = text(info[name]);
    if (page) {
      for (const name of Object.keys(result)) result[name] = pageValue(page, name, result);
    }
    return result;
  }

  function stepKeys(page, index) {
    if (Array.isArray(page.stepCards)) {
      const prefix = "step-" + page.stepCards[index - 1].id + "-";
      return { description: prefix + "desc", note: prefix + "note", image: prefix + "image" };
    }
    const columns = { 4: [5, 11], 6: [5, 9, 13], 8: [5, 8, 11, 14] }[Number(page.stepTemplateCount)] || [5, 8, 11, 14];
    const prefix = "c" + columns[(index - 1) % columns.length] + "r";
    const row = index > columns.length ? 14 : 2;
    return { image: prefix + row, description: prefix + (row + 9), note: prefix + (row + 11) };
  }

  function slots(page, key) {
    if (!page || typeof key !== "string" || !key) return [];
    const records = [];
    for (const card of page.stepCards || []) {
      if (card.imageSlot && key === "step-" + card.id + "-image") records.push(card.imageSlot);
    }
    const fixed = /^c1r(?:1|3|6|9|12|15|18|21)$/.test(key);
    const step = Array.isArray(page.stepCards) ? page.stepCards.some(card => key === "step-" + card.id + "-image") :
      /^c(?:5|8|9|11|13|14)r(?:2|14)$/.test(key);
    if (fixed || step) {
      for (const slot of page.imageSlots || []) if (slot?.key === key) records.push(slot);
    }
    return [...new Set(records)];
  }

  function stepCount(page) {
    return page.stepCards?.length ?? ([4, 6].includes(Number(page.stepTemplateCount)) ? Number(page.stepTemplateCount) : 8);
  }

  function steps(page) {
    return Array.from({ length: stepCount(page) }, (_, i) => {
      const keys = stepKeys(page, i + 1);
      const card = page.stepCards?.[i];
      return {
        index: i + 1, id: text(card?.id), size: text(card?.size),
        description: valueOf(card?.descCell || cells(page, keys.description)[0], null),
        note: valueOf(card?.noteCell || cells(page, keys.note)[0], stepLabels.note),
        imageKey: keys.image
      };
    });
  }

  function materials(page) {
    return materialRows.map((row, i) => {
      const item = { index: i + 1, imageKey: "c1r" + row };
      for (const [field, label] of Object.entries(materialLabels)) {
        item[field] = valueOf(cells(page, materialKey(i + 1, field))[0], label);
      }
      return item;
    }).filter(item => item.name || item.number || item.spec || slots(page, item.imageKey)[0]?.assetId);
  }

  function overlays(annotations, texts) {
    return [...(annotations || []), ...(texts || [])].map(item => ({
      id: text(item.id), type: text(item.type), color: text(item.color), ...(item.text != null && { text: text(item.text) }),
      ...Object.fromEntries(Object.entries(item).filter(([key, value]) =>
        ["x", "y", "width", "height", "x1", "x2", "y1", "y2", "cx", "cy", "r", "fontSize",
          "controlX", "controlY", "tailX", "tailY"].includes(key) && Number.isFinite(value)))
    }));
  }

  function images(page) {
    const keys = new Set((page.imageSlots || []).map(slot => slot.key));
    (page.stepCards || []).forEach(card => keys.add("step-" + card.id + "-image"));
    const items = [];
    for (const key of keys) {
      const slot = slots(page, key)[0];
      if (!slot) continue;
      items.push({
        key, assetId: text(slot.assetId), mediaKind: text(slot.mediaKind), fit: text(slot.fit),
        ...(slot.imageState && slot.assetId && { imageState: {
          allowUnderfill: !!slot.imageState.allowUnderfill,
          ...Object.fromEntries(Object.entries(slot.imageState).filter(([field, value]) =>
            ["scale", "x", "y", "naturalWidth", "naturalHeight"].includes(field) && Number.isFinite(value)))
        } }),
        hasImage: !!(slot.assetId || slot.hasImage), annotations: slot.annotations?.length || 0,
        texts: slot.texts?.length || 0, overlays: overlays(slot.annotations, slot.texts)
      });
    }
    return items;
  }

  function read(project, args = {}) {
    checkProject(project);
    const { view = "summary", fields, offset = 0, limit = 50 } = args;
    const pages = project.pages;
    const doc = project.document || {};
    const number = args.page ?? (view === "page" ? 1 : undefined);
    const page = number === undefined ? null : pages[position(number, pages.length, "页码")];
    check(!fields || (Array.isArray(fields) && fields.every(f => typeof f === "string")), "fields 必须是字段名数组");
    const pick = item => fields?.length ? Object.fromEntries(Object.entries(item).filter(([key]) => fields.includes(key))) : item;
    const defaults = metadataOf(project);
    if (view === "metadata") return { metadata: pick(page ? metadataOf(project, page) : defaults) };
    if (view === "summary") {
      return pick({
        documentId: text(doc.id), fileName: text(doc.fileName), currentVersion: Number(doc.currentVersion) || 0,
        lastVersion: Number(doc.lastVersion) || 0, savedAt: text(project.savedAt), pageCount: pages.length,
        visiblePageCount: pages.filter(item => !hidden(item)).length, assetCount: Object.keys(project.assets || {}).length,
        historyCount: project.history?.length || 0, metadata: defaults
      });
    }
    const brief = (item, n) => ({
      page: n, hidden: hidden(item), processName: pageValue(item, "processName", defaults),
      materialTableEnabled: pageValue(item, "materialTableEnabled", defaults), stepCount: stepCount(item)
    });
    if (view === "page") {
      return pick({
        ...brief(page, number), metadata: metadataOf(project, page),
        ...Object.fromEntries(["standardTime", "people", "materialAreaText", "materialNote"].map(field =>
          [field, pageValue(page, field, defaults)])),
        steps: steps(page), materials: materials(page), images: images(page),
        overlays: overlays(page.globalAnnotations, page.globalTexts)
      });
    }
    check(["pages", "images", "history", "materials", "search"].includes(view), "不支持的查询视图");
    check(Number.isSafeInteger(offset) && offset >= 0 && Number.isInteger(limit) && limit >= 1 && limit <= 500,
      "offset 必须是非负整数，limit 范围为 1–500");
    const query = text(args.query).trim().toLowerCase();
    if (view === "search") check(query, "搜索词不能为空");
    const items = [];
    let total = 0;
    function add(item) {
      if (total++ >= offset && items.length < limit) items.push(pick(item));
    }
    if (view === "history") {
      for (const snapshot of project.history || []) {
        add({ version: Number(snapshot.version) || 0, createdAt: text(snapshot.createdAt),
          reason: text(snapshot.reason), pageCount: snapshot.pages?.length || 0 });
      }
    } else {
      (page ? [page] : pages).forEach((item, i) => {
        const n = number ?? i + 1;
        const base = brief(item, n);
        if (view === "pages") add(base);
        if (view === "images") images(item).forEach(image => add({ page: n, hidden: base.hidden, ...image }));
        if (view === "materials") materials(item).forEach(row => add({ ...base, ...row }));
        if (view === "search") {
          const match = (field, value, extra = {}) => {
            const start = value.toLowerCase().indexOf(query);
            if (start < 0) return;
            add({ page: n, hidden: base.hidden, field, ...extra, text: value.slice(Math.max(0, start - 40), start + 120) });
          };
          for (const field of Object.keys(pageFields)) match(field, pageValue(item, field, defaults));
          for (const row of steps(item)) {
            for (const field of Object.keys(stepLabels)) match(field, row[field], { kind: "step", index: row.index });
          }
          for (const row of materials(item)) {
            for (const field of Object.keys(materialLabels)) match(field, row[field], { kind: "material", index: row.index });
          }
          (item.globalTexts || []).forEach(box => match("globalText", text(box.text)));
          for (const image of images(item)) {
            (slots(item, image.key)[0].texts || []).forEach(box => match("imageText", text(box.text), { key: image.key }));
          }
        }
      });
    }
    return { total, offset, limit, items };
  }

  // Same first-fit 4 x 2 placement as layoutFreeStepCards in web/app.js.
  function checkLayout(cards) {
    let occupied = 0;
    for (const card of cards) {
      const wide = card.size === "medium" || card.size === "large";
      const mask = card.size === "large" ? 0x33 : wide ? 3 : 1;
      let placed = false;
      for (let i = 0; i < 8; i++) {
        if (wide && i % 4 === 3) continue;
        const bits = mask << i;
        if (bits > 255 || (occupied & bits)) continue;
        occupied |= bits;
        placed = true;
        break;
      }
      check(placed, "移动后步骤卡片超出版面");
    }
  }

  function moveStep(page, from, to) {
    const cards = page.stepCards;
    check(Array.isArray(cards), "旧版固定卡片请先在编辑器中打开并另存");
    check(cards.every(card => card.id) && new Set(cards.map(card => card.id)).size === cards.length, "步骤卡片标识无效");
    cards.splice(to, 0, ...cards.splice(from, 1));
    checkLayout(cards);
    const keys = cards.map((_, i) => stepKeys(page, i + 1));
    // Move the matching flat cells with their cards, leaving unrelated slots in place.
    for (const [list, order] of [
      [page.textCells, keys.flatMap(k => [k.description, k.note])],
      [page.imageSlots, keys.map(k => k.image)]
    ]) {
      if (!list) continue;
      const indexes = [];
      list.forEach((record, i) => { if (order.includes(record.key)) indexes.push(i); });
      const sorted = indexes.map(i => list[i]).sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
      indexes.forEach((index, i) => { list[index] = sorted[i]; });
    }
  }

  function putText(page, key, label, field, value, card) {
    const records = cells(page, key);
    const nested = field === "description" ? "descCell" : "noteCell";
    if (!records.length) {
      const cell = { ...structuredClone(card?.[nested] || {}), key };
      (page.textCells ||= []).push(cell);
      records.push(cell);
    }
    if (card) {
      const cell = card[nested] ||= structuredClone(records[0]);
      cell.key = key;
      records.push(cell);
    }
    for (const cell of records) writeCell(cell, label, field, value);
  }

  function checkValue(op, field, value) {
    const allowed = op === "step" ? own(stepLabels, field) : op === "material" ? own(materialLabels, field) :
      op === "page" ? own(pageFields, field) || ["hidden", "materialTableEnabled"].includes(field) :
        own(metadata, field) || field === "materialTableEnabled";
    check(allowed && !["reviewer", "approver"].includes(field), "字段不可编辑：" + field);
    if (["hidden", "materialTableEnabled"].includes(field)) {
      check(typeof value === "boolean", field + " 必须是布尔值");
    } else {
      check(typeof value === "string" && value.length <= 16384 && !/\0|data:image\/|;base64,/i.test(value),
        field + " 必须是纯文本，最多 16384 字符");
    }
  }

  function edit(project, operations) {
    checkProject(project);
    check(Array.isArray(operations) && operations.length >= 1 && operations.length <= 1000, "请提交 1–1000 项编辑操作");
    // Stage only touched pages. Never clone history, assets or the entire document.
    const pages = project.pages.slice();
    const staged = new WeakSet();
    const writable = i => {
      if (!staged.has(pages[i])) {
        pages[i] = structuredClone(pages[i]);
        staged.add(pages[i]);
      }
      return pages[i];
    };
    const defaults = metadataOf(project);
    const patch = {};
    const changes = [];
    let changed = 0;
    let renumber = false;
    const short = value => typeof value === "string" && value.length > 120 ? value.slice(0, 120) + "…" : value;
    function record(op, page, index, field, before, after) {
      changed++;
      if (changes.length < 100) changes.push({
        op, ...(page && { page }), ...(index && { index }), field, before: short(before), after: short(after)
      });
    }

    for (const operation of operations) {
      check(isRecord(operation), "操作必须是对象");
      const { op, page, index, to, set, scope = "all" } = operation;
      const allowed = {
        metadata: ["set", "scope", "page"], page: ["page", "set"], step: ["page", "index", "set"],
        material: ["page", "index", "set"], movePage: ["page", "to"], moveStep: ["page", "index", "to"]
      };
      check(typeof op === "string" && own(allowed, op), "未知编辑操作");
      check(Object.keys(operation).every(key => key === "op" || allowed[op].includes(key)), op + " 含未知参数");
      if (op === "metadata") {
        check(["all", "defaults", "page", "visible"].includes(scope), "无效元数据范围");
        check((scope === "page") === (page !== undefined), "仅 scope=page 时应传入页码");
      }
      const i = op === "metadata" && scope !== "page" ? null : position(page, pages.length, "页码");
      if (op === "movePage") {
        const dest = position(to, pages.length, "目标页码");
        if (i === dest) continue;
        pages.splice(dest, 0, ...pages.splice(i, 1));
        renumber = true;
        record(op, page, null, "position", page, to);
        continue;
      }
      if (op === "moveStep") {
        const count = stepCount(pages[i]);
        const from = position(index, count, "步骤");
        const dest = position(to, count, "目标步骤");
        if (from === dest) continue;
        moveStep(writable(i), from, dest);
        record(op, page, index, "position", index, to);
        continue;
      }
      check(isRecord(set) && Object.keys(set).length > 0, "set 必须包含待编辑字段");
      if (op === "step") position(index, stepCount(pages[i]), "步骤");
      if (op === "material") position(index, materialRows.length, "物料卡");
      for (const [field, value] of Object.entries(set)) {
        checkValue(op, field, value);
        if (op === "step" || op === "material") {
          const step = op === "step";
          const key = step ? stepKeys(pages[i], index)[field] : materialKey(index, field);
          const label = (step ? stepLabels : materialLabels)[field];
          const card = step ? pages[i].stepCards?.[index - 1] : null;
          const nested = card?.[field === "description" ? "descCell" : "noteCell"];
          const before = valueOf(nested || cells(pages[i], key)[0], label, field);
          if (before === value) continue;
          if (step && !card) check(cells(pages[i], key).length, "请先在编辑器中创建步骤卡片");
          if (card) check(card.id && pages[i].stepCards.filter(item => item.id === card.id).length === 1, "步骤卡片标识无效");
          const target = writable(i);
          putText(target, key, label, field, value, step && target.stepCards?.[index - 1]);
          record(op, page, index, field, before, value);
          continue;
        }
        if (scope !== "defaults") {
          for (let j = i ?? 0; j < (i === null ? pages.length : i + 1); j++) {
            if (scope === "visible" && hidden(pages[j])) continue;
            const before = pageValue(pages[j], field, defaults);
            if (before === value) continue;
            const target = writable(j);
            if (field === "hidden" || field === "materialTableEnabled") {
              target[field] = value;
              if (field === "hidden") renumber = true;
            } else {
              const [key, label] = pageFields[field];
              putText(target, key, label, field, value);
            }
            record(op, j + 1, null, field, before, value);
          }
        }
        if (op === "metadata" && ["defaults", "all"].includes(scope) && defaults[field] !== value) {
          if (field === "materialTableEnabled" && scope === "defaults") {
            pages.forEach((item, j) => {
              if (item.materialTableEnabled == null) writable(j).materialTableEnabled = defaults[field];
            });
          }
          record(op, null, null, field, defaults[field], value);
          patch[field] = defaults[field] = value;
        }
      }
    }
    if (renumber) {
      let visible = 0;
      pages.forEach((item, i) => {
        const n = hidden(item) ? 0 : ++visible;
        if (item.pageNumber !== n) writable(i).pageNumber = n;
      });
      check(visible > 0, "至少保留一个可见页面");
    }
    if (changed) {
      if (Object.keys(patch).length) {
        const doc = project.document ||= {};
        doc.globalInfo = { ...doc.globalInfo, ...patch };
      }
      project.pages = pages;
    }
    return { changed, changes, truncated: changed > changes.length };
  }

  const api = Object.freeze({ read, edit, slots });
  if (typeof module === "object" && module.exports) module.exports = api;
  if (typeof window !== "undefined") window.SopModel = api;
})();
