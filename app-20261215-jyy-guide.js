(function (root) {
  "use strict";

  var PRIORITY = { "福田": 1, "南山": 1, "宝安": 2, "罗湖": 2, "龙岗": 3, "龙华": 3, "光明": 3 };
  var FIXED_DISTRICTS = ["福田", "南山", "宝安", "罗湖", "龙岗", "龙华", "光明"];
  var STATUS_LABEL = {
    open: "认购中",
    upcoming: "即将开始",
    closed: "已截止",
    unverified: "待核实",
    unknown: "状态未知"
  };

  // Exact match only: any other or missing housingType goes to the "pending" tab so it is never hidden.
  var TABS = [
    { key: "anju", label: "安居型商品房", type: "安居型商品房" },
    { key: "talent", label: "人才住房", type: "人才住房" },
    { key: "pending", label: "类型待核实", type: null }
  ];
  var DEFAULT_TAB = "anju";

  function tabInfo(key) {
    for (var i = 0; i < TABS.length; i++) if (TABS[i].key === key) return TABS[i];
    return null;
  }

  function tabOf(p) {
    var t = p && typeof p.housingType === "string" ? p.housingType.trim() : "";
    for (var i = 0; i < TABS.length; i++) if (TABS[i].type && TABS[i].type === t) return TABS[i].key;
    return "pending";
  }

  function projectsInTab(projects, key) {
    return projects.filter(function (p) { return tabOf(p) === key; });
  }

  function tabHash(key) {
    return "#t-" + key;
  }

  function tabFromHash(hash) {
    var m = /^#t-([a-z]+)$/.exec(String(hash || ""));
    return m && tabInfo(m[1]) ? m[1] : null;
  }

  function priorityOf(district) {
    return PRIORITY[district] || 4;
  }

  function parseDate(value, endOfDay) {
    if (!value) return null;
    var s = String(value);
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
      s += endOfDay ? "T23:59:59+08:00" : "T00:00:00+08:00";
    }
    var d = new Date(s);
    return isNaN(d.getTime()) ? null : d;
  }

  function pad(n) { return n < 10 ? "0" + n : String(n); }

  // Always render in Shenzhen time regardless of the phone's timezone setting.
  function formatDate(value, withTime) {
    var d = parseDate(value);
    if (!d) return value ? String(value) : "";
    var t = new Date(d.getTime() + 8 * 3600 * 1000);
    var out = t.getUTCFullYear() + "年" + (t.getUTCMonth() + 1) + "月" + t.getUTCDate() + "日";
    var dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(String(value));
    if (withTime && !dateOnly) out += " " + pad(t.getUTCHours()) + ":" + pad(t.getUTCMinutes());
    return out;
  }

  // Dates only move a batch the record already marks open/upcoming; closed/unverified/unknown are never upgraded.
  // The deadline instant itself counts as closed: notices require submission before it.
  // upcoming becomes open only when the official window (start and end) is fully known; a started upcoming
  // batch without a deadline is 待核实 rather than still "即将开始".
  function effectiveStatus(project, now) {
    var status = STATUS_LABEL[project.status] ? project.status : "unknown";
    if (status !== "open" && status !== "upcoming") return status;
    var sub = project.subscription || {};
    var start = parseDate(sub.start);
    var end = parseDate(sub.end, true);
    if (end && end <= now) return "closed";
    if (start && now < start) return "upcoming";
    if (status === "upcoming" && start) return end ? "open" : "unverified";
    return status;
  }

  var HOUR = 3600 * 1000, DAY = 24 * HOUR;

  // Coarse on purpose: the text (and the refresh signature built from it) changes daily, hourly only near the end.
  function remainingText(project, now) {
    var st = effectiveStatus(project, now);
    var sub = project.subscription || {};
    if (st === "open") {
      var end = parseDate(sub.end, true);
      if (!end) return "截止时间未公布";
      var ms = end.getTime() - now.getTime();
      if (ms < HOUR) return "不到 1 小时后截止";
      if (ms < 2 * DAY) return "约 " + Math.floor(ms / HOUR) + " 小时后截止";
      return "还剩约 " + Math.floor(ms / DAY) + " 天截止";
    }
    if (st === "upcoming") {
      var start = parseDate(sub.start);
      if (!start) return "开始时间未公布";
      var left = start.getTime() - now.getTime();
      if (left < HOUR) return "不到 1 小时后开始";
      if (left < 2 * DAY) return "约 " + Math.floor(left / HOUR) + " 小时后开始";
      return "约 " + Math.floor(left / DAY) + " 天后开始";
    }
    return "";
  }

  // Computed in the browser from the data's own timestamps, so the warning appears even when no update ever runs.
  // It only measures time since the last manual check; it cannot tell whether a check failed.
  // A date-only value counts from the end of that day. Missing or unparseable timestamps are treated as stale.
  var STALE_HOURS = 36;

  function ageHours(value, now) {
    var d = parseDate(value, true);
    if (!d) return null;
    return (now.getTime() - d.getTime()) / HOUR;
  }

  function isStale(value, now) {
    var a = ageHours(value, now);
    return a === null || a >= STALE_HOURS;
  }

  function statusSignature(projects, now, data) {
    return projects.map(function (p) {
      var pr = p.progress && typeof p.progress === "object" ? p.progress.asOf : null;
      return effectiveStatus(p, now) + ":" + remainingText(p, now) + ":" + (pr ? isStale(pr, now) : "");
    }).join(",") + "|" + (data ? [isStale(data.lastCheckedAt, now),
      parseDate(data.lastCheckedAt) > now, summaryKind(data, now)].join(":") : "");
  }

  function statusRank(p, now) {
    var st = effectiveStatus(p, now);
    if (st === "open" || st === "upcoming") return 0;
    if (st === "closed") return 1;
    return 2;
  }

  function sortProjects(projects, mode, now) {
    now = now || new Date();
    var list = projects.slice();
    function deadline(p) {
      var d = parseDate((p.subscription || {}).end, true);
      return d ? d.getTime() : Infinity;
    }
    function announced(p) {
      var d = latestNoticeDate(p);
      return d ? parseDate(d).getTime() : null;
    }
    // Missing or unparseable announcement dates always sink to the bottom.
    function byAnnounced(a, b) {
      var x = announced(a), y = announced(b);
      if (x === null || y === null) return x === y ? 0 : (x === null ? 1 : -1);
      return cmp(y, x);
    }
    function updated(p) {
      var d = parseDate(p.updatedAt || p.firstSeenAt);
      return d ? d.getTime() : 0;
    }
    function cmp(x, y) { return x === y ? 0 : (x < y ? -1 : 1); }
    // Active projects: soonest deadline first. Closed/unverified: closest to today first, so the most recently closed leads.
    function deadlineDistance(p) {
      var d = deadline(p);
      if (d === Infinity) return Infinity;
      return statusRank(p, now) === 0 ? d : Math.abs(d - now.getTime());
    }
    var order = new Map();
    list.forEach(function (p, i) { order.set(p, i); });
    list.sort(function (a, b) {
      var r = 0;
      if (mode === "deadline") {
        r = statusRank(a, now) - statusRank(b, now);
        if (r === 0) r = cmp(deadlineDistance(a), deadlineDistance(b));
      }
      else if (mode === "updated") r = cmp(updated(b), updated(a));
      // Announced order is a stable sort: same-day and undated batches keep their data order, not regrouped by district.
      else if (mode === "announced") return byAnnounced(a, b) || order.get(a) - order.get(b);
      if (r === 0) r = priorityOf(a.district) - priorityOf(b.district);
      if (r === 0) r = statusRank(a, now) - statusRank(b, now);
      if (r === 0) r = cmp(deadline(a), deadline(b));
      if (r === 0) r = String(a.name || "").localeCompare(String(b.name || ""), "zh-CN");
      if (r === 0) r = order.get(a) - order.get(b);
      return r;
    });
    return list;
  }

  function filterProjects(projects, district) {
    if (!district || district === "all") return projects;
    return projects.filter(function (p) { return p.district === district; });
  }

  function districtsOf(projects) {
    var extra = {};
    projects.forEach(function (p) {
      if (p.district && FIXED_DISTRICTS.indexOf(p.district) === -1) extra[p.district] = true;
    });
    return FIXED_DISTRICTS.concat(Object.keys(extra).sort(function (a, b) { return a.localeCompare(b, "zh-CN"); }));
  }

  function esc(v) {
    return String(v == null ? "" : v)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function safeUrl(u) {
    return /^https?:\/\//i.test(String(u || "")) ? String(u) : null;
  }

  function orUnknown(v) {
    return v === null || v === undefined || v === "" ? "未公布" : v;
  }

  function checkBanner(data) {
    if (!data || typeof data !== "object") {
      return { level: "bad", text: "数据文件未加载，暂时无法显示房源信息。这不代表没有房源，请稍后再看或联系家人。" };
    }
    var msg = data.checkMessage ? "（" + data.checkMessage + "）" : "";
    if (data.checkStatus === "failed") {
      return { level: "bad", text: "最近一次检查失败" + msg + "。下方为之前保存的信息，可能已过时；这不代表没有房源。" };
    }
    if (data.checkStatus === "partial") {
      if (data.isInitialSnapshot) return { level: "warn", text: "首次整理覆盖不完整" + msg + "，未列出的项目不代表没有房源。" };
      return { level: "warn", text: "最近一次检查只完成了一部分" + msg + "，部分信息可能未更新。" };
    }
    if (data.checkStatus !== "ok") {
      return { level: "warn", text: "检查状态不明确，信息可能未更新，请以官方链接为准。" };
    }
    return null;
  }

  // Coverage is incomplete (district-level notices not yet tracked), so an empty list must never read as "no housing".
  function emptyText(data, district, typeLabel) {
    if (!data || (data.checkStatus !== "ok" && data.checkStatus !== "partial")) {
      return "暂无可显示的信息（检查未成功，不代表没有房源）。";
    }
    var lead = data.checkStatus === "partial" ? "本次检查只完成了一部分，" : "本次检查";
    var scope = data.districtVerification ? data.districtVerification + "。" : "";
    var kind = typeLabel ? typeLabel + "项目" : "项目";
    if (district) {
      return lead + "未收录" + district + "区的" + kind + "（不代表该区没有房源，请以官方公告为准）。" + scope;
    }
    if (data.checkStatus === "partial") {
      return lead + (typeLabel ? "未收录" + kind + "，" : "") + "暂无可显示的信息（不代表没有房源，请以官方公告为准）。" + scope;
    }
    return "本次检查未发现在关注的" + kind + "（不代表实时余量，请以官方公告为准）。";
  }

  function isSunday(value) {
    var d = parseDate(value);
    if (!d) return false;
    return new Date(d.getTime() + 8 * 3600 * 1000).getUTCDay() === 0;
  }

  function checkComplete(data) {
    return !!data && data.checkStatus === "ok";
  }

  function idsIn(list, projects) {
    var ids = Array.isArray(list) ? list : [];
    return projects.filter(function (p) { return ids.indexOf(p.id) !== -1; });
  }

  // The first snapshot has no baseline, so nothing in it can honestly be called "new".
  function lastCheckNewIds(data) {
    if (!data || data.isInitialSnapshot) return [];
    return Array.isArray(data.lastCheckNewProjectIds) ? data.lastCheckNewProjectIds : [];
  }

  function weeklyNewIds(data) {
    if (!data || data.isInitialSnapshot) return [];
    var ws = data.weeklySummary;
    if (!ws || !isSunday(ws.weekOf)) return [];
    return Array.isArray(ws.newProjectIds) ? ws.newProjectIds : [];
  }

  function newIdsOf(data, now) {
    return summaryKind(data, now) === "week" ? weeklyNewIds(data) : lastCheckNewIds(data);
  }

  var PRIORITY_LABEL = { 1: "高优先", 2: "中优先", 3: "低优先", 4: "未列优先" };

  function districtText(p) {
    return p.district ? p.district + "区" : "地区未知";
  }

  function announcedText(p) {
    return p.announcementDate ? formatDate(p.announcementDate) : "日期待核实";
  }

  // Newest dated official notice for the batch: the original notice or a dated progress fact.
  // Page check dates (asOf, firstSeenAt, updatedAt) are deliberately excluded; they are not official notices.
  function latestNoticeDate(p) {
    var best = null, bestT = -Infinity;
    function take(v) {
      var d = parseDate(v);
      if (d && d.getTime() > bestT) { best = v; bestT = d.getTime(); }
    }
    if (p) take(p.announcementDate);
    var pr = p && p.progress;
    if (pr && typeof pr === "object" && Array.isArray(pr.facts)) {
      pr.facts.forEach(function (f) { if (f && typeof f.text === "string" && f.text.trim()) take(f.date); });
    }
    return best;
  }

  function latestNoticeCell(p) {
    var latest = latestNoticeDate(p);
    if (!latest) return "日期待核实";
    var h = esc(formatDate(latest));
    if (formatDate(latest) !== announcedText(p)) h += '<span class="line meta">原配售公告：' + esc(announcedText(p)) + "</span>";
    return h;
  }

  function hashFor(id) {
    return "#p-" + encodeURIComponent(String(id == null ? "" : id));
  }

  function idFromHash(hash) {
    var m = /^#p-(.+)$/.exec(String(hash || ""));
    if (!m) return null;
    try { return decodeURIComponent(m[1]); } catch (e) { return null; }
  }

  function findProject(projects, id) {
    for (var i = 0; i < projects.length; i++) if (String(projects[i].id) === id) return projects[i];
    return null;
  }

  function periodText(sub) {
    sub = sub || {};
    if (!sub.start && !sub.end) return "未公布";
    return (sub.start ? formatDate(sub.start, true) : "未公布") + " 至 " + (sub.end ? formatDate(sub.end, true) : "未公布");
  }

  function batchParts(p) {
    return /^(?:szjj|ns|ft)-(\d{4})-(\d{3})-/.exec(String((p && p.id) || ""));
  }

  function batchLabel(p) {
    var m = batchParts(p);
    return m ? m[1] + "年 " + m[2] + "号批次" : "";
  }

  function unitsText(p) {
    var n = Array.isArray(p.units) ? p.units.filter(Boolean).length : 0;
    var kinds = n ? n + " 类房源" : "房型待核实";
    return kinds + " · 本批公告 " + (p.totalUnits == null ? "未公布" : p.totalUnits + " 套");
  }

  // Decoration status is read only from explicit wording in the official price note, never guessed.
  function decorationOf(text) {
    var t = String(text || "");
    if (/带装修交付/.test(t) && /不含(室内)?装修/.test(t)) return "带装修交付·均价不含装修";
    if (/不含装修|毛坯/.test(t)) return "不含装修";
    if (/含装修/.test(t)) return "含装修";
    return "是否含装修待核实";
  }

  function priceCell(p) {
    var text = typeof p.priceSummary === "string" && p.priceSummary.trim() ? p.priceSummary : "";
    if (!text) return '<span class="deco pending">价格待核实</span>';
    var deco = decorationOf(text);
    var cls = deco === "含装修" ? "yes" : deco === "不含装修" ? "no" : "pending";
    return '<span class="deco ' + cls + '">' + deco + '</span><span class="line price">' + esc(text) + "</span>";
  }

  function tag(st) {
    return '<span class="tag st-' + st + '">' + STATUS_LABEL[st] + "</span>";
  }

  function districtCell(p) {
    var pr = priorityOf(p.district);
    return '<span class="district p' + pr + '">' + esc(districtText(p)) + "</span>" +
      '<span class="prio p' + pr + '">' + PRIORITY_LABEL[pr] + "</span>";
  }

  function statusCell(p, now) {
    var st = effectiveStatus(p, now);
    var sub = p.subscription || {};
    var h = tag(st);
    var left = remainingText(p, now);
    if (left) h += '<span class="line left">' + esc(left) + "</span>";
    h += '<span class="line">开始：' + esc(sub.start ? formatDate(sub.start, true) : "未公布") + "</span>";
    h += '<span class="line">截止：' + esc(sub.end ? formatDate(sub.end, true) : "未公布") + "</span>";
    return h;
  }

  // Only facts with text count; a progress record never implies anything beyond what it lists.
  function progressOf(p) {
    var v = p && p.progress;
    if (!v || typeof v !== "object" || Array.isArray(v)) return null;
    var facts = (Array.isArray(v.facts) ? v.facts : []).filter(function (f) {
      return f && typeof f.text === "string" && f.text.trim();
    }).map(function (f) { return { text: f.text, url: safeUrl(f.url), date: parseDate(f.date) ? f.date : null }; });
    return { facts: facts, unverified: strings(v.unverified), asOf: parseDate(v.asOf) ? v.asOf : null };
  }

  function progressAge(pr, now) {
    if (!pr.asOf) return '<span class="line stale">本页核实日期待补充，可能已过期</span>';
    var h = '<span class="line asof">本页核实于 ' + esc(formatDate(pr.asOf)) + "</span>";
    if (isStale(pr.asOf, now)) h += '<span class="line stale">距本页核实已达 ' + STALE_HOURS + " 小时以上，可能已有新进展，请看官方公告</span>";
    return h;
  }

  function factDate(f) {
    return f.date ? "（官方公告 " + formatDate(f.date) + "）" : "";
  }

  function progressCell(p, now) {
    var pr = progressOf(p);
    if (!pr) return '<span class="line none">暂无已核实的后续进展</span>';
    var h = pr.facts.length
      ? pr.facts.map(function (f) { return '<span class="line fact">' + esc(f.text + factDate(f)) + "</span>"; }).join("")
      : '<span class="line none">暂无已核实的后续进展</span>';
    if (pr.unverified.length) h += '<span class="line pend">待核实：' + esc(pr.unverified.join("；")) + "</span>";
    return h + progressAge(pr, now);
  }

  // Home list keeps one short line; counts, name lists and lottery/selection details stay on the detail page.
  function homeProgressCell(p, now) {
    var pr = progressOf(p);
    if (!pr) return '<span class="line pend">后续进展待核实</span>';
    var raw = (p.progress.facts || []).filter(function (f) { return f && typeof f.text === "string" && f.text.trim(); });
    // A fact is only promoted when flagged in data, or when the newest dated fact is itself a deadline change; it is quoted, never paraphrased.
    var flagged = raw.filter(function (f) { return f.homeHighlight === true; })[0];
    var dated = pr.facts.filter(function (f) { return f.date; }).sort(function (a, b) { return parseDate(b.date) - parseDate(a.date); });
    var newest = dated[0] && /延期|延长|重新开放/.test(dated[0].text) ? dated[0] : null;
    var quote = flagged || newest;
    var pending = pr.unverified.some(function (u) { return /延期|重新开放/.test(u); });
    var h = "";
    if (quote) h += '<span class="line fact reopen">' + esc(quote.text + factDate(quote)) + "</span>";
    if (pending) h += '<span class="line pend reopen">待核实：是否另有延期或重新开放</span>';
    if (!h) h = '<span class="line pend">后续安排详见官方公告，当前是否可申请及余量待核实</span>';
    return h + progressAge(pr, now);
  }

  function renderProgress(p, now) {
    var pr = progressOf(p);
    var h = '<h3 id="progress-h">最近已核实配售进展</h3>';
    if (!pr) return h + "<p>暂无已核实的后续进展；本页不推测审核、选房或余量情况。</p>";
    h += '<div class="box fact"><p class="box-label">已整理的官方公告内容</p>';
    h += pr.facts.length ? "<ul>" + pr.facts.map(function (f) {
      return "<li>" + esc(f.text + factDate(f)) + (f.url ? '<span class="src"><a href="' + esc(f.url) +
        '" target="_blank" rel="noopener noreferrer">查看官方公告</a></span>' : '<span class="src">来源链接待补充，请看下方官方链接</span>') + "</li>";
    }).join("") + "</ul>" : "<p>暂无已核实的后续进展。</p>";
    h += "</div>";
    if (pr.unverified.length) h += '<div class="box pending"><p class="box-label">待核实（本页不推测）</p>' + li(pr.unverified) + "</div>";
    return h + '<p class="meta">' + progressAge(pr, now) + '<span class="line">原配售公告日期：' + esc(announcedText(p)) + "</span></p>";
  }

  function liveBadge(st) {
    if (st === "open") return '<span class="tag live">● 正在认购</span>';
    if (st === "upcoming") return '<span class="tag soon">即将开始认购</span>';
    return "";
  }

  function td(label, html, cls) {
    return '<td data-label="' + esc(label) + '"' + (cls ? ' class="' + cls + '"' : "") + ">" + html + "</td>";
  }

  // compact=true is used for the new/weekly lists, which only need enough to identify the project.
  function renderTable(list, ctx, opts) {
    opts = opts || {};
    var cols = ["项目", "区域与优先级", "最新官方公告日", "认购状态与时间"];
    if (!opts.compact) cols.push("最近已核实配售进展", "房型数量", "配售均价与价格说明");
    var h = '<table class="rtable' + (opts.compact ? " compact" : "") + '">';
    if (opts.caption) h += "<caption>" + esc(opts.caption) + "</caption>";
    h += "<thead><tr>" + cols.map(function (c) { return '<th scope="col">' + c + "</th>"; }).join("") + "</tr></thead><tbody>";
    list.forEach(function (item) {
      var g = opts.groups ? item : null;
      var p = g ? g.latest : item;
      var pr = priorityOf(p.district);
      var st = effectiveStatus(p, ctx.now);
      var isNew = ctx.newIds.indexOf(p.id) !== -1;
      var name = liveBadge(st) + (g ? newTagOf(g, ctx.newIds) : isNew ? '<span class="tag new">新</span>' : "") +
        '<a class="plink" href="' + esc(hashFor(p.id)) + '">' + esc(p.name || "未命名项目") + "</a>" +
        (batchLabel(p) ? '<span class="line meta">' + esc(batchLabel(p)) + "</span>" : "") +
        (p.housingType ? '<span class="line meta">' + esc(p.housingType) + "</span>" : "") +
        (opts.compact ? "" : '<span class="line more" aria-hidden="true">看房型与详情 ›</span>') +
        (g ? renderHistory(g, ctx) : "");
      h += '<tr class="p' + pr + '" data-id="' + esc(p.id) + '"' + (st === "open" || st === "upcoming" ? ' data-st="' + st + '"' : "") + ">" +
        '<th scope="row" data-label="项目">' + name + "</th>" +
        td("区域与优先级", districtCell(p)) +
        td("最新官方公告日", latestNoticeCell(p)) +
        td("认购状态与时间", statusCell(p, ctx.now), "stcol");
      if (!opts.compact) {
        h += td("最近已核实配售进展", g ? homeProgressCell(p, ctx.now) : progressCell(p, ctx.now), "progcol") +
          td("房型数量", esc(unitsText(p))) + td("配售均价与价格说明", priceCell(p), "pricecol");
      }
      h += "</tr>";
    });
    return h + "</tbody></table>";
  }

  function renderUnits(p) {
    var units = Array.isArray(p.units) ? p.units.filter(Boolean) : [];
    var html = "<h3>房型、数量与价格</h3>";
    if (!units.length) {
      html += "<p>房型信息未公布或待核实。</p>";
    } else {
      html += '<table class="rtable units"><thead><tr><th scope="col">房型</th><th scope="col">面积</th>' +
        '<th scope="col">套数</th><th scope="col">价格</th></tr></thead><tbody>';
      units.forEach(function (u) {
        html += '<tr><th scope="row" data-label="房型">' + esc(orUnknown(u.layout)) + "</th>" +
          td("面积", esc(orUnknown(u.area))) +
          td("套数", esc(u.count == null ? "未公布" : u.count + " 套")) +
          td("价格", esc(u.price == null || u.price === "" ? "待核实" : u.price)) + "</tr>";
      });
      html += "</tbody></table>";
    }
    html += "<p>合计：" + esc(p.totalUnits == null ? "未公布" : p.totalUnits + " 套") +
      "（公告数量，不是实时剩余）</p>";
    html += "<p>价格说明：" + priceCell(p) + "</p>";
    return html;
  }

  function strings(list) {
    return (Array.isArray(list) ? list : []).filter(function (s) { return typeof s === "string" && s.trim(); });
  }

  // Own-property lookup only, so ids like "constructor" never pick up Object.prototype members.
  function neighborhoodFor(map, id) {
    if (!map || typeof map !== "object" || id == null) return null;
    if (!Object.prototype.hasOwnProperty.call(map, String(id))) return null;
    var v = map[String(id)];
    if (!v || typeof v !== "object" || Array.isArray(v)) return null;
    var facts = [], pending = [];
    (Array.isArray(v.facts) ? v.facts : []).forEach(function (f) {
      if (!f || typeof f.text !== "string" || !f.text.trim()) return;
      var url = safeUrl(f.url);
      var asOf = parseDate(f.asOf) ? f.asOf : null;
      (url && asOf ? facts : pending).push({ text: f.text, url: url, asOf: asOf });
    });
    var out = {
      facts: facts, pending: pending,
      advantages: strings(v.advantages), risks: strings(v.risks),
      recommendation: typeof v.recommendation === "string" && v.recommendation.trim() ? v.recommendation : "",
      reviewedAt: parseDate(v.reviewedAt) ? v.reviewedAt : null
    };
    var any = facts.length || pending.length || out.advantages.length || out.risks.length || out.recommendation;
    return any ? out : null;
  }

  function li(items) {
    return "<ul>" + items.map(function (s) { return "<li>" + esc(s) + "</li>"; }).join("") + "</ul>";
  }

  function renderNeighborhood(n) {
    var h = '<section class="nb" aria-labelledby="nb-h"><h3 id="nb-h">周边情况</h3>';
    if (!n) {
      return h + '<div class="box pending"><p class="box-label">待核实</p>' +
        "<p>周边资料尚未核实，本页暂不列出周边事实、优缺点和建议，也不做推测。</p></div></section>";
    }
    h += '<div class="box fact"><p class="box-label">公开事实（附来源和日期）</p>';
    h += n.facts.length ? "<ul>" + n.facts.map(function (f) {
      return "<li>" + esc(f.text) + '<span class="src">来源：<a href="' + esc(f.url) +
        '" target="_blank" rel="noopener noreferrer">查看来源</a> · 截至 ' + esc(formatDate(f.asOf)) + "</span></li>";
    }).join("") + "</ul>" : "<p>暂无附来源的周边事实，待核实。</p>";
    h += "</div>";
    if (n.pending.length) {
      h += '<div class="box pending"><p class="box-label">待核实（缺来源或日期，不作为事实）</p><ul>' +
        n.pending.map(function (f) {
          var miss = [];
          if (!f.url) miss.push("来源待补充");
          if (!f.asOf) miss.push("日期待补充");
          return "<li>" + esc(f.text) + '<span class="src">' + esc(miss.join(" · ")) + "</span></li>";
        }).join("") + "</ul></div>";
    }
    h += '<div class="box opinion"><p class="box-label">本页判断（主观看法，非官方信息）</p>';
    h += "<h4>优点</h4>" + (n.advantages.length ? li(n.advantages) : "<p>待核实</p>");
    h += "<h4>缺点与风险</h4>" + (n.risks.length ? li(n.risks) : "<p>待核实</p>");
    h += "<h4>建议</h4><p>" + esc(n.recommendation || "待核实") + "</p>";
    h += '<p class="meta">以上为本页整理的判断，仅供家人参考，不是官方结论；认购前请以官方公告为准。</p></div>';
    h += '<p class="meta">周边资料核实日期：' + esc(n.reviewedAt ? formatDate(n.reviewedAt) : "待补充") + "</p>";
    return h + "</section>";
  }

  // Eligibility/result notices publish applicants' names; we link to the official page but never reproduce it.
  function mayListApplicants(title) {
    return /资格审核|审核结果|名单|公示/.test(String(title || ""));
  }

  function renderBuyerGuide(p) {
    var b = p.buyerGuide;
    if (!b || p.id !== "szjj-2026-099-jingyunyuan") return "";
    var source = safeUrl(b.brochureUrl);
    var link = source ? '<a href="' + esc(source) + '" target="_blank" rel="noopener noreferrer">官方售房说明书（PDF）</a>' : "";
    var h = '<section class="buyer-guide" aria-labelledby="guide-h"><h3 id="guide-h">售房说明书要点</h3>';
    h += '<p class="meta">资料提取：' + esc(b.checkedOn) + '，仅本项目附件，不代表重新巡检其他公告。页码均为说明书印刷页码。</p><dl class="guide-facts">';
    b.summary.forEach(function (s) { h += '<div><dt>' + esc(s[0]) + '</dt><dd>' + esc(s[1]) + '<span class="src">来源：说明书第' + esc(s[2]) + '页</span></dd></div>'; });
    h += '</dl><p>' + link + '</p><h3>得房率与面积</h3>';
    h += '<p><strong>图示得房率约70.56%–72.25%。</strong>两房70.56%–72.25%，三房70.56%–72.24%；图示套内面积两房约48.94–49.31㎡，三房约62.83–63.48㎡。</p>';
    h += '<p class="meta">' + esc(b.areaNote) + '</p><p>' + esc(b.scheduleNote) + '</p>';
    h += '<details class="guide-rates"><summary>各户型面积与得房率明细</summary><p class="meta">房号为楼层内尾号；图示面积并非每层相同。</p><div class="guide-table-wrap" tabindex="0" role="region" aria-label="得房率明细表"><table class="guide-table"><caption>官方户型图面积及本页计算值</caption><thead><tr><th scope="col">户型</th><th scope="col">单元 · 房号尾号</th><th scope="col">建筑面积㎡</th><th scope="col">套内面积㎡</th><th scope="col">得房率</th></tr></thead><tbody>';
    b.rates.forEach(function (r) { h += '<tr><th scope="row">' + esc(r[0]) + '</th><td>' + esc(r[1]) + '</td><td>' + Number(r[2]).toFixed(2) + '</td><td>' + Number(r[3]).toFixed(2) + '</td><td>' + (r[3] / r[2] * 100).toFixed(2) + '%</td></tr>'; });
    h += '</tbody></table></div></details><p class="meta">价格及预售面积来源：<a href="' + esc(safeUrl(b.twoPriceUrl) || "#") + '" target="_blank" rel="noopener noreferrer">官方两房价格表</a> · <a href="' + esc(safeUrl(b.threePriceUrl) || "#") + '" target="_blank" rel="noopener noreferrer">官方三房价格表</a></p>';
    h += '<h3>两房、三房官方户型图</h3><div class="guide-plans">';
    b.plans.forEach(function (f) {
      if (!/^(two-a|two-bc|three-1|three-2)$/.test(f[1])) return;
      var asset = 'assets/jingyunyuan-' + f[1] + '-20261215.jpg';
      h += '<figure><figcaption><strong>' + esc(f[0]) + '</strong><span class="src">说明书第' + esc(f[2]) + '页 · <a href="' + asset + '" target="_blank" rel="noopener noreferrer" aria-label="打开' + esc(f[0]) + '大图">查看大图</a></span></figcaption><a href="' + asset + '" target="_blank" rel="noopener noreferrer" aria-label="打开' + esc(f[0]) + '大图"><img src="' + asset + '" alt="' + esc(f[0]) + '官方户型平面图，含尺寸、朝向及面积表" width="1861" height="2525" loading="lazy"></a></figure>';
    });
    h += '</div><p class="meta">原图直接截取自官方说明书，未重绘；两房图标题写约70㎡，配售通告概述为约69㎡，具体房号以价格表及合同为准。特殊楼层和无障碍房源还需核对原说明书。</p>';
    var d = b.drive;
    if (d) h += '<h3>开车去万象天地</h3><p>目的地：' + esc(d.destination) + '</p><p><strong>周边近似点测算：约' + esc(d.km) + '公里，约' + esc(d.minutes) + '分钟（非实时路况）。</strong></p><p>' + esc(d.note) + '</p><details><summary>路线测算来源</summary><p class="meta">OSRM / OpenStreetMap，' + esc(b.checkedOn) + '核对。起点：' + esc(d.origin.join(', ')) + '；终点：' + esc(d.target.join(', ')) + '。模型原值20,452.6米、1,148.1秒。</p><p><a href="' + esc(safeUrl(d.sourceUrl) || "#") + '" target="_blank" rel="noopener noreferrer">查看路网模型原始结果</a></p></details>';
    return h + '</section>';
  }

  function renderProject(p, ctx) {
    var pr = priorityOf(p.district);
    var st = effectiveStatus(p, ctx.now);
    var sub = p.subscription || {};
    var isNew = ctx.newIds.indexOf(p.id) !== -1;
    var period = periodText(sub);

    var back = backLink(tabOf(p));
    var h = '<article class="card project p' + pr + '" data-id="' + esc(p.id) + '">';
    h += back;
    var grp = ctx.projects ? groupOf(p, ctx.projects, ctx) : null;
    var backfill = isNew && grp && grp.latest !== p;
    var newTag = !isNew || backfill ? "" : grp ? newTagOf(grp, ctx.newIds) : '<span class="tag new">新</span>';
    h += '<h2 id="detail-title" tabindex="-1">' + newTag + esc(p.name || "未命名项目") + "</h2>";
    if (batchLabel(p)) h += '<p class="meta">' + esc(batchLabel(p)) + "</p>";
    if (backfill) h += '<p class="meta backfill">本次补录的历史批次，不是新的认购机会。</p>';
    h += '<p class="meta ann">原配售公告：' + esc(announcedText(p)) + "</p>";
    if (grp && (grp.history.length || grp.extra.length)) {
      h += grp.latest === p ? renderHistory(grp, ctx, true) :
        '<p class="meta sib">同名小区最新批次：<a href="' + esc(hashFor(grp.latest.id)) + '">' + esc(batchLabel(grp.latest) || grp.latest.name) + "</a></p>";
    }
    var latestN = latestNoticeDate(p);
    if (latestN && formatDate(latestN) !== announcedText(p)) h += '<p class="meta ann">最新相关官方公告：' + esc(formatDate(latestN)) + "</p>";
    h += '<p class="meta">' + districtCell(p);
    if (p.housingType) h += " · " + esc(p.housingType);
    h += '</p><div class="box substatus st-box-' + st + '"><p class="box-label">认购状态</p><p>' + liveBadge(st) + tag(st) +
      esc(remainingText(p, ctx.now)) + "</p><p>认购：" + esc(period) + "</p>";
    var subSrc = safeUrl(sub.sourceUrl);
    if (parseDate(sub.verifiedAt)) {
      h += '<p class="meta">认购时间于 ' + esc(formatDate(sub.verifiedAt)) + " 核对官方通告" +
        (subSrc ? '（<a href="' + esc(subSrc) + '" target="_blank" rel="noopener noreferrer">查看</a>）' : "") + "</p>";
    }
    h += '<p class="meta">状态按官方认购时间和当前时间计算，不代表仍有剩余房源。</p></div>';
    // statusNote predates the progress field; once progress exists it would only repeat it.
    if (p.statusNote && !progressOf(p)) {
      var stale = st !== (STATUS_LABEL[p.status] ? p.status : "unknown");
      h += '<p class="meta' + (stale ? " stale" : "") + '">' +
        (stale ? "整理时的备注（已过截止时间，以下文字可能过时，状态以上方为准）：" : "") + esc(p.statusNote) + "</p>";
    }

    if (p.address) h += "<h3>地址</h3><p>" + esc(p.address) + "</p>";
    h += renderUnits(p);
    h += renderBuyerGuide(p);
    h += "<h3>认购时间</h3><p>" + esc(period) + "</p>";
    if (sub.note) h += "<p>" + esc(sub.note) + "</p>";
    h += renderProgress(p, ctx.now);

    h += "<h3>申请条件</h3>";
    var el = strings(p.eligibility);
    h += el.length ? li(el) : "<p>未整理，请看官方公告。</p>";

    h += renderNeighborhood(neighborhoodFor(ctx.neighborhoods, p.id));

    h += '<h3>官方链接</h3><div class="links">';
    var off = safeUrl(p.officialUrl);
    var notice = safeUrl(p.noticeUrl);
    h += off ? '<a href="' + esc(off) + '" target="_blank" rel="noopener noreferrer">打开官方公告</a>' : "";
    if (notice && notice !== off) h += '<a href="' + esc(notice) + '" target="_blank" rel="noopener noreferrer">官方事项通知</a>';
    if (!off && !notice) h += "<p>暂无官方链接</p>";
    var att = (Array.isArray(p.attachments) ? p.attachments : []).filter(function (a) { return a && safeUrl(a.url); });
    att.forEach(function (a) {
      h += '<a href="' + esc(safeUrl(a.url)) + '" target="_blank" rel="noopener noreferrer">附件：' + esc(a.title || "附件") + "</a>";
      if (mayListApplicants(a.title)) h += '<p class="pii">可能含申请人名单（本页不收录名单内容）</p>';
    });
    if (!att.length) h += "<p>附件或附图未能确认，请以" + (notice || off ? "上方官方链接" : "官方公告") + "为准。</p>";
    h += "</div>";

    if (p.notes) h += "<h3>备注</h3><p>" + esc(p.notes) + "</p>";
    var dates = [];
    if (p.firstSeenAt) dates.push("首次发现 " + formatDate(p.firstSeenAt));
    if (p.updatedAt) dates.push("更新 " + formatDate(p.updatedAt));
    if (dates.length) h += '<p class="meta">' + esc(dates.join(" · ")) + "</p>";
    h += back + "</article>";
    return h;
  }

  // Back goes to the project's own tab, so a deep-linked talent project never returns to the default tab.
  function backLink(key) {
    var t = tabInfo(key) || tabInfo(DEFAULT_TAB);
    return '<a class="back" href="' + tabHash(t.key) + '">‹ 返回' + esc(t.label) + "列表</a>";
  }

  function renderMissing(key) {
    return '<article class="card project">' + backLink(key) +
      '<h2 id="detail-title" tabindex="-1">未找到该项目</h2><p>该项目可能已从本次整理中移除，请返回汇总表查看。</p></article>';
  }

  // With a tab key, only that tab's projects are listed; new ones in other tabs get a pointer instead of silence.
  function tabScope(ids, projects, key) {
    var all = idsIn(ids, projects);
    if (!key) return { news: all, noun: "新房源", suffix: "", others: "" };
    var t = tabInfo(key);
    var counts = {};
    all.forEach(function (p) { var k = tabOf(p); if (k !== key) counts[k] = (counts[k] || 0) + 1; });
    var links = TABS.filter(function (o) { return counts[o.key]; }).map(function (o) {
      return '<a href="' + tabHash(o.key) + '">' + esc(o.label) + " " + counts[o.key] + " 批</a>";
    });
    return {
      news: projectsInTab(all, key),
      noun: "新的" + t.label,
      suffix: "（" + t.label + "）",
      others: links.length ? '<p class="meta others">其他类型也有新房源：' + links.join("、") + "。</p>" : ""
    };
  }

  function renderNewSection(data, projects, ctx, key) {
    if (!data) return "";
    ctx = ctx || { now: new Date(), newIds: [] };
    if (data.isInitialSnapshot) {
      return "<h2>最近一次整理</h2><p>下方是首次整理收录的官方公告，尚无前次资料可比较。</p>";
    }
    var sc = tabScope(lastCheckNewIds(data), projects, key);
    var split = splitBackfill(sc.news, projects, ctx);
    sc.news = split.fresh;
    var h = "<h2>上次检查后的新房源" + esc(sc.suffix) + "</h2>";
    if (split.backfill.length) {
      h += '<p class="meta backfill">另有 ' + split.backfill.length + " 个历史批次补录（不是新机会）：" + split.backfill.map(function (p) {
        return '<a href="' + esc(hashFor(p.id)) + '">' + esc((p.name || "未命名项目") + (batchLabel(p) ? " " + batchLabel(p) : "")) + "</a>";
      }).join("、") + "</p>";
    }
    if (sc.news.length) {
      h += renderTable(sc.news, ctx, { compact: true, caption: "上次检查后的新房源" + sc.suffix });
      if (!checkComplete(data)) h += "<p>本次检查不完整，可能还有未发现的新房源。</p>";
    } else if (checkComplete(data)) {
      h += "<p>在本次检查范围内，没有发现" + esc(sc.noun) + "。</p>";
    } else {
      h += "<p>本次检查不完整，无法确认是否有" + esc(sc.noun) + "。</p>";
    }
    return h + sc.others;
  }

  function renderSummary(data, projects, ctx, key) {
    if (!data || data.isInitialSnapshot) return "";
    ctx = ctx || { now: new Date(), newIds: [] };
    var ws = data.weeklySummary;
    if (!ws || !isSunday(ws.weekOf)) return "";
    var sc = tabScope(weeklyNewIds(data), projects, key);
    var h = "<h2>周日汇总（" + esc(formatDate(ws.weekOf)) + "）</h2>";
    if (ws.text) h += "<p>" + (key ? "全部类型说明：" : "") + esc(ws.text) + "</p>";
    var complete = ws.checkStatus ? ws.checkStatus === "ok" : checkComplete(data);
    if (sc.news.length) {
      h += "<p><strong>本周新房源" + esc(sc.suffix) + "：</strong></p>" +
        renderTable(sc.news, ctx, { compact: true, caption: "本周新房源" + sc.suffix });
      if (!complete) h += "<p>本周检查不完整，可能还有未记录的新房源。</p>";
    } else if (complete) {
      h += "<p>本周没有记录到" + esc(sc.noun) + "。</p>";
    } else {
      h += "<p>本周检查不完整，无法确认是否有" + esc(sc.noun) + "。</p>";
    }
    return h + sc.others;
  }

  // Choose one snapshot. weekOf is a Shenzhen calendar date; on the same day prefer the more specific check.
  function summaryKind(data, now) {
    if (!data) return "";
    var week = data.weeklySummary && data.weeklySummary.weekOf;
    if (data.isInitialSnapshot || !isSunday(week)) return "check";
    var checked = parseDate(data.lastCheckedAt);
    var weekDate = parseDate(week);
    now = now || new Date();
    if (weekDate > now) return "check";
    if (!checked || checked > now) return "week";
    return weekDate > checked && formatDate(week) !== formatDate(data.lastCheckedAt) ? "week" : "check";
  }

  function renderLatestSummary(data, projects, ctx, key) {
    if (data && data.isInitialSnapshot) return ""; // The initial table reference is shown in the disclosure.
    return summaryKind(data, ctx && ctx.now) === "week" ?
      renderSummary(data, projects, ctx, key) : renderNewSection(data, projects, ctx, key);
  }

  // Links, not ARIA tabs: each tab is a real URL (#t-...), so browser back, deep links and keyboard work natively.
  function renderTabs(projects, current, ctx, inDetail) {
    var newIds = (ctx && ctx.newIds) || [];
    return TABS.filter(function (t) {
      return t.key !== "pending" || current === "pending" || projectsInTab(projects, "pending").length;
    }).map(function (t) {
      var list = projectsInTab(projects, t.key);
      var gs = groupCommunities(list, ctx);
      var fresh = gs.filter(function (g) { return newIds.indexOf(g.latest.id) !== -1; }).length;
      var cur = t.key === current ? ' aria-current="' + (inDetail ? "true" : "page") + '"' : "";
      return '<a class="tab' + (t.key === "pending" ? " pend" : "") + '" href="' + tabHash(t.key) + '"' + cur + ">" +
        esc(t.label) + '<span class="count">' + gs.length + " 个小区</span>" +
        (fresh ? '<span class="tag new">新 ' + fresh + "</span>" : "") + "</a>";
    }).join("");
  }

  function pendingTypeNote(key) {
    if (key !== "pending") return "";
    return '<p class="meta typenote">以下项目的住房类型未标注或不是“安居型商品房”“人才住房”，暂单独列出；类型请以官方公告为准。</p>';
  }

  // Criteria need text, an https source and a valid date to count as policy; everything else is shown as 待核实.
  function eligibilityRules(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    if (raw.housingType != null && raw.housingType !== "人才住房") return null;
    if (typeof raw.scope !== "string" || !raw.scope.trim()) return null;
    var criteria = [], pending = [];
    (Array.isArray(raw.criteria) ? raw.criteria : []).forEach(function (c) {
      if (!c || typeof c.text !== "string" || !c.text.trim()) return;
      var url = safeUrl(c.url);
      var asOf = parseDate(c.asOf) ? c.asOf : null;
      var item = {
        id: typeof c.id === "string" && /^[a-z0-9-]+$/.test(c.id) ? c.id : null,
        label: typeof c.label === "string" && c.label.trim() ? c.label : "",
        text: c.text,
        appliesTo: typeof c.appliesTo === "string" && c.appliesTo.trim() ? c.appliesTo : "",
        question: typeof c.question === "string" && c.question.trim() ? c.question : "",
        alternatives: typeof c.alternatives === "string" && c.alternatives.trim() ? c.alternatives : "",
        url: url, asOf: asOf
      };
      (url && asOf ? criteria : pending).push(item);
    });
    if (!criteria.length && !pending.length) return null;
    return {
      scope: raw.scope,
      projectIds: (Array.isArray(raw.projectIds) ? raw.projectIds : []).filter(function (id) { return typeof id === "string" && id; }),
      criteria: criteria, pending: pending,
      cautions: strings(raw.cautions),
      uncovered: strings(raw.uncovered),
      reviewedAt: parseDate(raw.reviewedAt) ? raw.reviewedAt : null,
      sameQueueNote: typeof raw.sameQueueNote === "string" && raw.sameQueueNote.trim() ? raw.sameQueueNote : ""
    };
  }

  // Only criteria with an explicit yes/no question get controls; a bare policy sentence is not a question.
  function askedOf(rules) {
    return rules ? rules.criteria.filter(function (c) { return c.id && c.question; }) : [];
  }

  // Never returns an "eligible" verdict: the best outcome is "no obvious conflict, official review decides".
  function assessEligibility(rules, answers) {
    var pend = { level: "pending", text: "待核实：资料不足，本页不判断是否具备申请资格，请以官方公告和审核结果为准。" };
    if (!rules) return pend;
    var asked = askedOf(rules);
    if (!asked.length) return pend;
    var a = answers && typeof answers === "object" ? answers : {};
    function ans(c) { return Object.prototype.hasOwnProperty.call(a, c.id) ? a[c.id] : null; }
    var no = asked.filter(function (c) { return ans(c) === "no"; });
    if (no.length) {
      return { level: "conflict", text: "初步对照：以下条件可能不满足——" +
        no.map(function (c) { return (c.label || c.question) + (c.alternatives ? "（该条另有其他路径，可能不适用）" : ""); }).join("；") +
        "。这不是官方结论，请以官方公告和审核为准。" };
    }
    var open = asked.filter(function (c) { return ans(c) !== "yes"; }).length;
    if (open || rules.pending.length) {
      return { level: "pending", text: "待核实：" + (open ? "还有 " + open + " 项未确认" : "部分条件缺来源或日期") +
        "，本页不判断是否具备申请资格。" };
    }
    var rest = rules.uncovered.length ? "（" + rules.uncovered.join("、") + "）" : "";
    // Per-path questions can each be "yes" via different queues, so all-yes cannot show one queue meets everything.
    if (rules.sameQueueNote) {
      return { level: "pending", text: "待核实：仅记录已回答的 " + asked.length + " 个问题，无法判断是否存在符合条件的队列，不能据此认为已符合条件。" +
        rules.sameQueueNote + "本页未逐项提问的条件" + rest + "仍待核实，是否具备资格以主管部门审核为准。" };
    }
    return { level: "no-conflict", text: "初步对照：仅对已回答的 " + asked.length + " 个问题未发现明显冲突；本页未逐项提问的条件" + rest +
      "仍待核实。这不是资格认定，是否具备资格以主管部门审核为准。" };
  }

  function criterionItem(c, withSource) {
    var h = "<li>" + (c.label ? "<strong>" + esc(c.label) + "</strong>：" : "") + esc(c.text);
    if (c.appliesTo) h += '<span class="src">适用：' + esc(c.appliesTo) + "</span>";
    if (c.alternatives) h += '<span class="src">其他路径：' + esc(c.alternatives) + "</span>";
    if (withSource) {
      h += '<span class="src">来源：<a href="' + esc(c.url) + '" target="_blank" rel="noopener noreferrer">查看官方原文</a> · 截至 ' +
        esc(formatDate(c.asOf)) + "</span>";
    } else {
      var miss = [];
      if (!c.url) miss.push("来源待补充");
      if (!c.asOf) miss.push("日期待补充");
      h += '<span class="src">' + esc(miss.join(" · ")) + "</span>";
    }
    return h + "</li>";
  }

  var ANSWER_CHOICES = [["unknown", "未知"], ["yes", "是"], ["no", "否"]];

  function answerOf(answers, id) {
    var v = answers && Object.prototype.hasOwnProperty.call(answers, id) ? answers[id] : "unknown";
    return v === "yes" || v === "no" ? v : "unknown";
  }

  // Choices live only in page memory; autocomplete=off also stops browsers restoring them on reload/back.
  function renderQuestions(rules, answers) {
    var asked = askedOf(rules);
    if (!asked.length) return "";
    var h = '<form class="quiz" id="elig-form" autocomplete="off" aria-labelledby="quiz-h">' +
      '<p class="box-label" id="quiz-h">自己逐项对照（选择不会保存或上传，刷新即清空）</p>';
    asked.forEach(function (c) {
      var cur = answerOf(answers, c.id);
      h += '<fieldset class="q"><legend>' + esc(c.question) + "</legend>";
      if (c.appliesTo) h += '<p class="meta">适用：' + esc(c.appliesTo) + "</p>";
      if (c.alternatives) h += '<p class="meta alt">本条可能不适用：' + esc(c.alternatives) + "</p>";
      ANSWER_CHOICES.forEach(function (ch) {
        h += '<label class="opt"><input type="radio" name="elig-' + c.id + '" data-q="' + c.id + '" value="' + ch[0] + '"' +
          (cur === ch[0] ? " checked" : "") + "> " + ch[1] + "</label>";
      });
      h += "</fieldset>";
    });
    return h + '<button type="button" class="reset" data-reset="1">清空选择</button></form>';
  }

  function renderVerdict(rules, answers) {
    var v = assessEligibility(rules, answers);
    return '<p class="box-label">初步判断' + (rules ? "（仅针对上述范围）" : "") + "</p><p>" + esc(v.text) + "</p>";
  }

  // The batch's own deadline decides the notice; projects not found in data give no notice rather than a guess.
  function eligibilityDeadline(rules, projects, now) {
    if (!rules || !rules.projectIds.length) return "";
    var found = rules.projectIds.map(function (id) { return findProject(projects || [], id); }).filter(Boolean);
    if (!found.length) return "";
    var ends = found.map(function (p) { return (p.subscription || {}).end; }).filter(Boolean);
    var when = ends.length ? "（截止：" + ends.map(function (e) { return formatDate(e, true); }).join("、") + "）" : "";
    var closed = found.every(function (p) { return effectiveStatus(p, now || new Date()) === "closed"; });
    if (closed) {
      return '<div class="box judge conflict closednote" role="status"><p class="box-label">本批集中认购已截止' + esc(when) +
        "</p><p>以下资格对照仅供历史参考，不能据此判断能否认购其他批次。</p></div>";
    }
    return ends.length ? '<p class="meta">本批认购' + esc(when.replace(/^（|）$/g, "")) + "，截止后本区仅供历史参考。</p>" : "";
  }

  // The section sits right under the talent table; naming its single batch keeps it from reading as every row's criteria.
  function eligibilityTitle(rules, projects) {
    var p = rules && rules.projectIds.length === 1 ? findProject(projects || [], rules.projectIds[0]) : null;
    var m = batchParts(p);
    return (m && p.name ? m[2] + "号" + p.name + "专用：" : "") + "申请条件与初步判断";
  }

  function renderEligibility(rules, answers, opts) {
    opts = opts || {};
    var h = '<h2 id="elig-h" tabindex="-1">' + esc(eligibilityTitle(rules, opts.projects)) + "</h2>";
    if (!rules) {
      return h + '<div class="box pending"><p class="box-label">待核实</p>' +
        "<p>人才住房申请条件资料尚未整理核实，本页暂不列出条件，也不做判断。请以各项目官方公告为准。</p></div>";
    }
    h += '<div id="elig-deadline">' + eligibilityDeadline(rules, opts.projects, opts.now) + "</div>";
    h += '<div class="box scopebox"><p class="box-label">只评估以下范围</p><p>' + esc(rules.scope) +
      "</p><p>其他批次或政策的条件可能不同，本区的条件和判断不能套用到其他项目。</p></div>";
    if (rules.projectIds.length) {
      h += '<p class="meta">相关项目：' + rules.projectIds.map(function (id) {
        return '<a href="' + esc(hashFor(id)) + '">查看项目详情</a>';
      }).join("、") + "</p>";
    }
    h += '<div class="box fact"><p class="box-label">政策条件（附来源和日期）</p>';
    h += rules.criteria.length ? "<ul>" + rules.criteria.map(function (c) { return criterionItem(c, true); }).join("") + "</ul>"
      : "<p>暂无附来源的条件，待核实。</p>";
    h += "</div>";
    if (rules.pending.length) {
      h += '<div class="box pending"><p class="box-label">待核实（缺来源或日期，不作为条件依据）</p><ul>' +
        rules.pending.map(function (c) { return criterionItem(c, false); }).join("") + "</ul></div>";
    }
    if (rules.cautions.length) h += '<div class="box caution"><p class="box-label">注意（不自动推断）</p>' + li(rules.cautions) + "</div>";
    h += renderQuestions(rules, answers);
    h += '<div class="box judge ' + assessEligibility(rules, answers).level + '" id="elig-verdict" role="status" aria-live="polite">' + renderVerdict(rules, answers) + "</div>";
    h += '<p class="meta">本区只整理官方条件，不保存任何个人信息；初步判断不是资格认定。核实日期：' +
      esc(rules.reviewedAt ? formatDate(rules.reviewedAt) : "待补充") + "</p>";
    return h;
  }

  // Cross-tab entry point: a batch open for subscription must be visible whichever tab is shown.
  function renderLive(projects, now) {
    var open = sortProjects(projects.filter(function (p) { return effectiveStatus(p, now) === "open"; }), "deadline", now);
    var soon = sortProjects(projects.filter(function (p) { return effectiveStatus(p, now) === "upcoming"; }), "deadline", now);
    function item(p) {
      var t = tabInfo(tabOf(p));
      var end = (p.subscription || {}).end;
      var start = (p.subscription || {}).start;
      var st = effectiveStatus(p, now);
      return '<li><a class="plink" href="' + esc(hashFor(p.id)) + '">' + esc(p.name || "未命名项目") + "</a>" +
        '<span class="line meta">' + esc(t.label + " · " + districtText(p) + (batchLabel(p) ? " · " + batchLabel(p) : "")) + "</span>" +
        '<span class="line"><strong>' + esc(remainingText(p, now)) + "</strong>（" +
        esc(st === "open" ? "截止：" + (end ? formatDate(end, true) : "未公布") : "开始：" + (start ? formatDate(start, true) : "未公布")) + "）</span></li>";
    }
    if (!open.length && !soon.length) return "";
    var h = '<h2 id="live-h">' + (open.length ? "现在可以认购的批次" : "即将开始认购的批次") + '（全部类型）</h2>';
    if (open.length) h += '<ul class="livelist">' + open.map(item).join("") + "</ul>";
    if (soon.length) h += (open.length ? '<p class="box-label">即将开始</p>' : '') +
      '<ul class="livelist soon">' + soon.map(item).join("") + "</ul>";
    return h + '<p class="meta">按官方认购时间计算；截止时刻一到即显示为已截止。</p>';
  }

  function renderCheck(data, now) {
    var value = data && data.lastCheckedAt;
    var date = parseDate(value);
    var stale = date && isStale(value, now);
    var status = !date ? "时间未知，请以最新官方公告为准。" : date > now ? "记录时间晚于设备时间，请以官方公告为准。" :
      stale ? "房源表可能过时，认购前请查看官方公告。" : "";
    var initialWarning = data && data.isInitialSnapshot && data.checkStatus === "partial" ? checkBanner(data).text : "";
    return '<div class="check-inner' + (status || initialWarning ? ' check-stale' : '') + '"><p class="check-label">房源表整理时间</p>' +
      (date ? '<time class="check-time" datetime="' + esc(value) + '">' + esc(formatDate(value, true)) + '</time>' +
        '<span class="check-zone">北京时间</span>' : '<p class="check-time">未记录有效时间</p>') +
      (initialWarning ? '<p class="check-note">' + esc(initialWarning) + '</p>' : '') +
      (status ? '<p class="check-note">' + esc(status) + '</p>' : '') + '</div>';
  }

  function renderSources(data) {
    var list = (data && Array.isArray(data.sources) ? data.sources : []).filter(function (s) { return s && safeUrl(s.url); });
    if (!list.length) return "";
    return "<h2>官方来源</h2><ul>" + list.map(function (s) {
      return '<li><a href="' + esc(safeUrl(s.url)) + '" target="_blank" rel="noopener noreferrer">' + esc(s.name || "官方网站") + "</a></li>";
    }).join("") + "</ul>";
  }


  // Grouping key: same tab, same district, name without the trailing batch remark in brackets.
  function communityName(p) {
    var name = String((p && p.name) || "").trim();
    // Only a trailing batch/layout remark such as （083号三房） is dropped; any other bracket is part of the name.
    var m = /^(.+?)\s*[（(]([^（）()]*)[）)]$/.exec(name);
    if (m && /^\s*(?:\d{3}号)?\s*(?:[一二两三四五六]房)?\s*$/.test(m[2]) && /\S/.test(m[2])) name = m[1].trim();
    return name || "未命名项目";
  }

  function communityKey(p) {
    return tabOf(p) + "|" + (p.district || "") + "|" + communityName(p);
  }

  function batchNumber(p) {
    var m = batchParts(p);
    return m ? Number(m[1] + m[2]) : -1;
  }

  // An open/upcoming batch always represents its community; otherwise the newest original notice, then batch number.
  function latestFirst(a, b, now) {
    var ra = statusRank(a, now) === 0 ? 0 : 1, rb = statusRank(b, now) === 0 ? 0 : 1;
    if (ra !== rb) return ra - rb;
    var da = parseDate(a.announcementDate), db = parseDate(b.announcementDate);
    var ta = da ? da.getTime() : -Infinity, tb = db ? db.getTime() : -Infinity;
    if (ta !== tb) return tb - ta;
    return batchNumber(b) - batchNumber(a);
  }

  function extraFor(g, extras) {
    return (Array.isArray(extras) ? extras : []).filter(function (e) {
      return e && communityKey(e) === g.key && !g.ids[e.id];
    });
  }

  // Groups keep every batch as its own record; nothing is summed or merged.
  function groupCommunities(projects, ctx) {
    ctx = ctx || {};
    var now = ctx.now || new Date();
    var map = {}, out = [];
    projects.forEach(function (p) {
      var k = communityKey(p);
      if (!map[k]) { map[k] = { key: k, name: communityName(p), district: p.district, batches: [], ids: {} }; out.push(map[k]); }
      map[k].batches.push(p);
      map[k].ids[p.id] = true;
    });
    out.forEach(function (g) {
      g.batches.sort(function (a, b) { return latestFirst(a, b, now); });
      g.latest = g.batches[0];
      g.history = g.batches.slice(1);
      g.extra = extraFor(g, ctx.extraHistory).slice().sort(function (a, b) {
        return String(b.announcementDate || "").localeCompare(String(a.announcementDate || ""));
      });
    });
    return out;
  }

  function groupOf(p, projects, ctx) {
    var k = communityKey(p);
    var gs = groupCommunities(projects.filter(function (x) { return communityKey(x) === k; }), ctx);
    return gs[0] || null;
  }

  function sortGroups(groups, mode, now) {
    var byLatest = new Map();
    groups.forEach(function (g) { byLatest.set(g.latest, g); });
    return sortProjects(groups.map(function (g) { return g.latest; }), mode, now).map(function (p) { return byLatest.get(p); });
  }

  // Futian is surfaced as a pointer above the list, so the chosen sort order itself is never changed.
  function futianNote(groups, district, mode) {
    if ((district && district !== "all") || mode === "priority") return "";
    var ft = groups.filter(function (g) { return g.district === "福田"; });
    if (!ft.length) return "";
    return '<p class="futian"><strong>福田：</strong>' + ft.map(function (g) {
      return '<a href="' + esc(hashFor(g.latest.id)) + '">' + esc(g.name) + "</a>" +
        (batchLabel(g.latest) ? "（" + esc(batchLabel(g.latest)) + "）" : "");
    }).join("、") + "</p>";
  }

  var STAGES = [
    [/选房结果公示/, "选房结果公示"], [/选房事项|选房时间/, "选房安排"], [/选房通告/, "选房通告"],
    [/终审/, "资格终审"], [/资格审核/, "资格审核公示"], [/补充通告|延长/, "补充通告"]
  ];

  function stageOf(text) {
    for (var i = 0; i < STAGES.length; i++) if (STAGES[i][0].test(text)) return { rank: i, label: STAGES[i][1] };
    return null;
  }

  // Latest dated fact that names a stage; applicant counts in the fact text are never shown here.
  function latestStage(p) {
    var pr = progressOf(p);
    var best = null;
    (pr ? pr.facts : []).forEach(function (f) {
      var s = f.date && stageOf(f.text);
      if (!s) return;
      var t = parseDate(f.date).getTime();
      if (!best || t > best.t || (t === best.t && s.rank < best.rank)) best = { t: t, rank: s.rank, label: s.label, date: f.date, url: f.url };
    });
    return best;
  }

  function historyItem(p, ctx, detail) {
    var st = effectiveStatus(p, ctx.now);
    var stage = latestStage(p);
    var h = '<li><a href="' + esc(hashFor(p.id)) + '">' + esc(batchLabel(p) || p.name || "未命名批次") + "</a>" +
      " · 本批公告 " + esc(p.totalUnits == null ? "未公布" : p.totalUnits + " 套") + " · " + STATUS_LABEL[st];
    if (stage) {
      h += " · 最新公开进展：" + esc(stage.label + "（" + formatDate(stage.date) + "）") +
        (detail && stage.url ? ' <a href="' + esc(stage.url) + '" target="_blank" rel="noopener noreferrer">官方公告</a>' : "");
    } else {
      h += " · 原配售公告 " + esc(announcedText(p));
    }
    return h + "</li>";
  }

  function extraItem(e, detail) {
    var links = (detail && Array.isArray(e.links) ? e.links : []).filter(function (l) { return l && safeUrl(l.url); });
    return '<li class="extra">' + esc(e.batch || "历史批次") +
      " · 原配售公告 " + esc(e.announcementDate ? formatDate(e.announcementDate) : "日期待核实") +
      " · 本批公告 " + esc(e.totalUnits == null ? "未公布" : e.totalUnits + " 套") +
      (e.note ? " · " + esc(e.note) : "") +
      links.map(function (l) {
        return ' <a href="' + esc(safeUrl(l.url)) + '" target="_blank" rel="noopener noreferrer">' + esc(l.label || "官方公告") + "</a>";
      }).join("") + "</li>";
  }

  var HIST_NOTE = "各批公告套数分别列出，不是新增或剩余房源，不能相加；批次间房源关系未核实";

  // Home: collapsed one-line history with detail routes only. Detail view: same lines plus official links.
  function renderHistory(g, ctx, detail) {
    var n = g.history.length + g.extra.length;
    if (!n) return "";
    var items = g.history.map(function (p) { return { d: p.announcementDate, h: historyItem(p, ctx, detail) }; })
      .concat(g.extra.map(function (e) { return { d: e.announcementDate, h: extraItem(e, detail) }; }));
    items.sort(function (a, b) { return String(b.d || "").localeCompare(String(a.d || "")); });
    var list = "<ul>" + items.map(function (i) { return i.h; }).join("") + "</ul>";
    if (detail) return '<div class="hist detail"><h3>同名小区往期批次</h3><p class="meta">' + HIST_NOTE + "</p>" + list + "</div>";
    return '<details class="hist"><summary>往期批次 ' + n + ' 个</summary><p class="hist-label">' + HIST_NOTE + "</p>" + list + "</details>";
  }

  // "新批次" only when the community already had a batch that was not new in this check; never a "new community" claim.
  function newTagOf(g, newIds) {
    if (!g || newIds.indexOf(g.latest.id) === -1) return "";
    var prior = g.extra.length || g.history.some(function (p) { return newIds.indexOf(p.id) === -1; });
    return '<span class="tag new">' + (prior ? "新批次" : "新") + "</span>";
  }

  // A newly recorded batch that is older than another batch of the same community is a backfill, not a new opportunity.
  function splitBackfill(news, projects, ctx) {
    var fresh = [], backfill = [];
    news.forEach(function (p) {
      var g = groupOf(p, projects, ctx);
      (g && g.latest !== p ? backfill : fresh).push(p);
    });
    return { fresh: fresh, backfill: backfill };
  }

  var api = {
    renderBuyerGuide: renderBuyerGuide, priorityOf: priorityOf, parseDate: parseDate, formatDate: formatDate,
    effectiveStatus: effectiveStatus, sortProjects: sortProjects, filterProjects: filterProjects,
    districtsOf: districtsOf, FIXED_DISTRICTS: FIXED_DISTRICTS, isSunday: isSunday, newIdsOf: newIdsOf, lastCheckNewIds: lastCheckNewIds,
    weeklyNewIds: weeklyNewIds, statusRank: statusRank, renderNewSection: renderNewSection, renderLatestSummary: renderLatestSummary, esc: esc, safeUrl: safeUrl, checkBanner: checkBanner,
    emptyText: emptyText, renderProject: renderProject, renderSummary: renderSummary, renderTable: renderTable,
    neighborhoodFor: neighborhoodFor, renderNeighborhood: renderNeighborhood, renderSources: renderSources,
    TABS: TABS, renderCheck: renderCheck, statusSignature: statusSignature, tabOf: tabOf, tabHash: tabHash, tabFromHash: tabFromHash, projectsInTab: projectsInTab, renderTabs: renderTabs,
    eligibilityRules: eligibilityRules, eligibilityDeadline: eligibilityDeadline, eligibilityTitle: eligibilityTitle, renderVerdict: renderVerdict, assessEligibility: assessEligibility, renderEligibility: renderEligibility, renderMissing: renderMissing,
    hashFor: hashFor, decorationOf: decorationOf, mayListApplicants: mayListApplicants, idFromHash: idFromHash, unitsText: unitsText,
    remainingText: remainingText, progressOf: progressOf, progressCell: progressCell, renderProgress: renderProgress,
    renderLive: renderLive, communityName: communityName, groupCommunities: groupCommunities, sortGroups: sortGroups,
    renderHistory: renderHistory, homeProgressCell: homeProgressCell, newTagOf: newTagOf, latestStage: latestStage, splitBackfill: splitBackfill, futianNote: futianNote, latestNoticeDate: latestNoticeDate, batchLabel: batchLabel, isStale: isStale, STALE_HOURS: STALE_HOURS
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
    return;
  }

  var doc = root.document;
  var data = root.HOUSING_DATA;
  var projects = data && Array.isArray(data.projects) ? data.projects.filter(Boolean) : [];
  var state = { district: "all", sort: "announced", tab: DEFAULT_TAB, lastId: null, answers: {} };
  var ctx = {
    now: new Date(),
    newIds: [],
    neighborhoods: root.HOUSING_NEIGHBORHOODS,
    extraHistory: root.HOUSING_EXTRA_HISTORY,
    projects: projects
  };
  var rules = eligibilityRules(root.HOUSING_ELIGIBILITY);

  var checkEl = doc.getElementById("check");

  var banner = checkBanner(data);
  // The initial table's coverage warning now lives with its reference date.
  if (banner && !(data && data.checkStatus === "partial" && data.isInitialSnapshot)) {
    doc.getElementById("alert").innerHTML = '<div class="alert ' + banner.level + '">' + esc(banner.text) + "</div>";
  }

  function fill(id, html) {
    var el = doc.getElementById(id);
    el.innerHTML = html || "";
    el.hidden = !html;
    return el;
  }
  fill("scope", data && data.districtVerification ? "<p>覆盖范围：" + esc(data.districtVerification) + "。表中未列出的区不代表没有房源。</p>" : "");
  fill("sources", renderSources(data));

  var filtersEl = doc.getElementById("filters");
  function renderFilters() {
    var items = [["all", "全部"]].concat(districtsOf(projects).map(function (d) { return [d, d]; }));
    filtersEl.innerHTML = items.map(function (it) {
      var low = it[0] !== "all" && priorityOf(it[0]) === 3 ? " low" : "";
      return '<button type="button" class="chip' + low + '" data-d="' + esc(it[0]) + '" aria-pressed="' +
        (state.district === it[0]) + '">' + esc(it[1]) + (low ? "（低优先）" : "") + "</button>";
    }).join("");
  }

  function renderList() {
    var t = tabInfo(state.tab);
    var shown = sortGroups(groupCommunities(filterProjects(projectsInTab(projects, state.tab), state.district), ctx), state.sort, ctx.now);
    doc.getElementById("list").innerHTML = pendingTypeNote(state.tab) + futianNote(shown, state.district, state.sort) +
      (shown.length ? '<p class="meta">同名小区合并为一行，按最新批次显示；往期批次列在小区名下。公告数量不能相加，也不是实时余量。</p>' : "") + (shown.length
      ? renderTable(shown, ctx, { groups: true, caption: t.label + "汇总（点项目名看房型与详情）" })
      : '<p class="card empty">' + esc(emptyText(data, state.district === "all" ? "" : state.district, t.label)) + "</p>");
  }

  function renderHome(quiet) {
    fill("live", renderLive(projects, ctx.now));
    fill("summary", renderLatestSummary(data, projects, ctx, state.tab));
    if (quiet) {
      var dl = doc.getElementById("elig-deadline");
      if (dl && state.tab === "talent") dl.innerHTML = eligibilityDeadline(rules, projects, ctx.now);
    }
    else fill("eligibility", state.tab === "talent" ? renderEligibility(rules, state.answers, { projects: projects, now: ctx.now }) : "");
    renderList();
  }

  var lastSig = "";
  function refreshIfExpired() {
    if (statusSignature(projects, new Date(), data) !== lastSig) route(true);
  }

  var homeEl = doc.getElementById("home");
  var detailEl = doc.getElementById("detail");
  var tabsEl = doc.getElementById("tabs");
  function focusEl(el) { if (el && el.focus) el.focus(); }

  // quiet=true is the background refresh: re-render for the current time without moving focus or scroll.
  function route(quiet) {
    quiet = quiet === true;
    ctx.now = new Date();
    lastSig = statusSignature(projects, ctx.now, data);
    ctx.newIds = newIdsOf(data, ctx.now);
    var checkHtml = renderCheck(data, ctx.now);
    if (checkEl.innerHTML !== checkHtml) checkEl.innerHTML = checkHtml;
    var hash = root.location && root.location.hash;
    var id = idFromHash(hash);
    if (id !== null) {
      var p = findProject(projects, id);
      if (p) state.tab = tabOf(p);
      tabsEl.innerHTML = renderTabs(projects, state.tab, ctx, true);
      detailEl.innerHTML = p ? renderProject(p, ctx) : renderMissing(state.tab);
      detailEl.hidden = false;
      homeEl.hidden = true;
      state.lastId = p ? id : null;
      if (quiet) return;
      if (root.scrollTo) root.scrollTo(0, 0);
      focusEl(doc.getElementById("detail-title"));
      return;
    }
    state.tab = tabFromHash(hash) || DEFAULT_TAB;
    tabsEl.innerHTML = renderTabs(projects, state.tab, ctx, false);
    renderHome(quiet);
    if (quiet) return;
    detailEl.hidden = true;
    detailEl.innerHTML = "";
    homeEl.hidden = false;
    if (state.lastId !== null && doc.querySelector) {
      var link = doc.querySelector('#list a.plink[href="' + hashFor(state.lastId) + '"]');
      if (link) { focusEl(link); if (link.scrollIntoView) link.scrollIntoView({ block: "center" }); }
    }
    state.lastId = null;
  }

  filtersEl.addEventListener("click", function (e) {
    var b = e.target.closest("button[data-d]");
    if (!b) return;
    state.district = b.getAttribute("data-d");
    ctx.now = new Date();
    renderFilters();
    renderList();
  });
  var sortEl = doc.getElementById("sort");
  // Browsers may restore an old select value on back/reload; the page state is the source of truth.
  sortEl.value = state.sort;
  sortEl.addEventListener("change", function (e) {
    state.sort = e.target.value;
    ctx.now = new Date();
    renderList();
  });
  // Whole-row click is a mouse/touch convenience; the project-name link remains the keyboard path.
  homeEl.addEventListener("click", function (e) {
    if (e.target.closest("a, button, select, summary, details")) return;
    var tr = e.target.closest("tr[data-id]");
    if (tr) root.location.hash = hashFor(tr.getAttribute("data-id"));
  });
  var eligEl = doc.getElementById("eligibility");
  function updateVerdict() {
    var v = doc.getElementById("elig-verdict");
    if (!v) return;
    v.innerHTML = renderVerdict(rules, state.answers);
    v.className = "box judge " + assessEligibility(rules, state.answers).level;
  }
  eligEl.addEventListener("change", function (e) {
    var q = e.target && e.target.getAttribute && e.target.getAttribute("data-q");
    if (!q) return;
    state.answers[q] = e.target.value;
    updateVerdict();
  });
  eligEl.addEventListener("click", function (e) {
    if (!e.target.closest("button[data-reset]")) return;
    state.answers = {};
    fill("eligibility", renderEligibility(rules, state.answers, { projects: projects, now: ctx.now }));
    focusEl(doc.getElementById("elig-h"));
  });
  root.addEventListener("hashchange", function () { route(); });
  // A page left open past a deadline must not keep showing 认购中.
  if (root.setInterval) root.setInterval(refreshIfExpired, 60000);
  if (doc.addEventListener) doc.addEventListener("visibilitychange", function () { if (!doc.hidden) refreshIfExpired(); });

  renderFilters();
  route();
})(typeof window !== "undefined" ? window : this);
