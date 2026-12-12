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

  // Only auto-downgrade to closed; never infer "open" from dates, since that would overstate availability.
  // The deadline instant itself counts as closed: notices require submission before it.
  function effectiveStatus(project, now) {
    var status = STATUS_LABEL[project.status] ? project.status : "unknown";
    var sub = project.subscription || {};
    var end = parseDate(sub.end, true);
    if ((status === "open" || status === "upcoming") && end && end <= now) return "closed";
    return status;
  }

  function statusSignature(projects, now) {
    return projects.map(function (p) { return effectiveStatus(p, now); }).join(",");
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
      var d = parseDate(p.announcementDate);
      return d ? d.getTime() : 0;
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
    list.sort(function (a, b) {
      var r = 0;
      if (mode === "deadline") {
        r = statusRank(a, now) - statusRank(b, now);
        if (r === 0) r = cmp(deadlineDistance(a), deadlineDistance(b));
      }
      else if (mode === "updated") r = cmp(updated(b), updated(a));
      else if (mode === "announced") r = cmp(announced(b), announced(a));
      if (r === 0) r = priorityOf(a.district) - priorityOf(b.district);
      if (r === 0) r = statusRank(a, now) - statusRank(b, now);
      if (r === 0) r = cmp(deadline(a), deadline(b));
      if (r === 0) r = String(a.name || "").localeCompare(String(b.name || ""), "zh-CN");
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

  // The first snapshot is a baseline, not a full-coverage scan, so it must not be called "上次检查".
  function checkLine(data) {
    var when = data && data.lastCheckedAt ? formatDate(data.lastCheckedAt, true) : "未知";
    if (data && data.isInitialSnapshot) {
      return "首次资料整理（基准）：" + when + (checkComplete(data) ? "" : "，覆盖范围不完整");
    }
    return "上次检查：" + when;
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

  function newIdsOf(data) {
    var out = lastCheckNewIds(data).slice();
    weeklyNewIds(data).forEach(function (id) { if (out.indexOf(id) === -1) out.push(id); });
    return out;
  }

  var PRIORITY_LABEL = { 1: "高优先", 2: "中优先", 3: "低优先", 4: "未列优先" };

  function districtText(p) {
    return p.district ? p.district + "区" : "地区未知";
  }

  function announcedText(p) {
    return p.announcementDate ? formatDate(p.announcementDate) : "日期待核实";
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

  function batchLabel(p) {
    var m = /^szjj-(\d{4})-(\d{3})-/.exec(String((p && p.id) || ""));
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
    if (st === "upcoming" && sub.start) h += '<span class="line">开始：' + esc(formatDate(sub.start, true)) + "</span>";
    h += '<span class="line">截止：' + esc(sub.end ? formatDate(sub.end, true) : "未公布") + "</span>";
    return h;
  }

  function td(label, html, cls) {
    return '<td data-label="' + esc(label) + '"' + (cls ? ' class="' + cls + '"' : "") + ">" + html + "</td>";
  }

  // compact=true is used for the new/weekly lists, which only need enough to identify the project.
  function renderTable(list, ctx, opts) {
    opts = opts || {};
    var cols = ["项目", "区域与优先级", "公告日", "状态与截止"];
    if (!opts.compact) cols.push("房型数量", "配售均价与价格说明");
    var h = '<table class="rtable' + (opts.compact ? " compact" : "") + '">';
    if (opts.caption) h += "<caption>" + esc(opts.caption) + "</caption>";
    h += "<thead><tr>" + cols.map(function (c) { return '<th scope="col">' + c + "</th>"; }).join("") + "</tr></thead><tbody>";
    list.forEach(function (p) {
      var pr = priorityOf(p.district);
      var isNew = ctx.newIds.indexOf(p.id) !== -1;
      var name = (isNew ? '<span class="tag new">新</span>' : "") +
        '<a class="plink" href="' + esc(hashFor(p.id)) + '">' + esc(p.name || "未命名项目") + "</a>" +
        (batchLabel(p) ? '<span class="line meta">' + esc(batchLabel(p)) + "</span>" : "") +
        (p.housingType ? '<span class="line meta">' + esc(p.housingType) + "</span>" : "") +
        (opts.compact ? "" : '<span class="line more" aria-hidden="true">看房型与详情 ›</span>');
      h += '<tr class="p' + pr + '" data-id="' + esc(p.id) + '">' +
        '<th scope="row" data-label="项目">' + name + "</th>" +
        td("区域与优先级", districtCell(p)) +
        td("公告日", esc(announcedText(p))) +
        td("状态与截止", statusCell(p, ctx.now));
      if (!opts.compact) h += td("房型数量", esc(unitsText(p))) + td("配售均价与价格说明", priceCell(p), "pricecol");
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

  function renderProject(p, ctx) {
    var pr = priorityOf(p.district);
    var st = effectiveStatus(p, ctx.now);
    var sub = p.subscription || {};
    var isNew = ctx.newIds.indexOf(p.id) !== -1;
    var period = periodText(sub);

    var back = backLink(tabOf(p));
    var h = '<article class="card project p' + pr + '" data-id="' + esc(p.id) + '">';
    h += back;
    h += '<h2 id="detail-title" tabindex="-1">' + (isNew ? '<span class="tag new">新</span>' : "") + esc(p.name || "未命名项目") + "</h2>";
    if (batchLabel(p)) h += '<p class="meta">' + esc(batchLabel(p)) + "</p>";
    h += '<p class="meta ann">官方公告：' + esc(announcedText(p)) + "</p>";
    h += '<p class="meta">' + districtCell(p);
    if (p.housingType) h += " · " + esc(p.housingType);
    h += '</p><p class="meta">' + tag(st) + "认购：" + esc(period) + "</p>";
    if (p.statusNote) {
      var stale = st !== (STATUS_LABEL[p.status] ? p.status : "unknown");
      h += '<p class="meta' + (stale ? " stale" : "") + '">' +
        (stale ? "整理时的备注（已过截止时间，以下文字可能过时，状态以上方为准）：" : "") + esc(p.statusNote) + "</p>";
    }

    if (p.address) h += "<h3>地址</h3><p>" + esc(p.address) + "</p>";
    h += renderUnits(p);
    h += "<h3>认购时间</h3><p>" + esc(period) + "</p>";
    if (sub.note) h += "<p>" + esc(sub.note) + "</p>";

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
      return "<h2>近期公告整理</h2><p>这是第一次整理，下方列出的是近期官方公告，不是新增房源。" +
        "以后每次检查会在这里列出新出现的房源。</p>";
    }
    var sc = tabScope(lastCheckNewIds(data), projects, key);
    var h = "<h2>上次检查后的新房源" + esc(sc.suffix) + "</h2>";
    if (sc.news.length) {
      h += renderTable(sc.news, ctx, { compact: true, caption: "上次检查后的新房源" + sc.suffix });
      if (!checkComplete(data)) h += "<p>本次检查不完整，可能还有未发现的新房源。</p>";
    } else if (checkComplete(data)) {
      h += "<p>这次检查没有发现" + esc(sc.noun) + "。</p>";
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

  // Links, not ARIA tabs: each tab is a real URL (#t-...), so browser back, deep links and keyboard work natively.
  function renderTabs(projects, current, ctx, inDetail) {
    var newIds = (ctx && ctx.newIds) || [];
    return TABS.filter(function (t) {
      return t.key !== "pending" || current === "pending" || projectsInTab(projects, "pending").length;
    }).map(function (t) {
      var list = projectsInTab(projects, t.key);
      var fresh = list.filter(function (p) { return newIds.indexOf(p.id) !== -1; }).length;
      var cur = t.key === current ? ' aria-current="' + (inDetail ? "true" : "page") + '"' : "";
      return '<a class="tab' + (t.key === "pending" ? " pend" : "") + '" href="' + tabHash(t.key) + '"' + cur + ">" +
        esc(t.label) + '<span class="count">' + list.length + " 批</span>" +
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
      reviewedAt: parseDate(raw.reviewedAt) ? raw.reviewedAt : null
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

  function renderEligibility(rules, answers, opts) {
    var h = '<h2 id="elig-h" tabindex="-1">申请条件与初步判断</h2>';
    if (!rules) {
      return h + '<div class="box pending"><p class="box-label">待核实</p>' +
        "<p>人才住房申请条件资料尚未整理核实，本页暂不列出条件，也不做判断。请以各项目官方公告为准。</p></div>";
    }
    opts = opts || {};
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

  function renderSources(data) {
    var list = (data && Array.isArray(data.sources) ? data.sources : []).filter(function (s) { return s && safeUrl(s.url); });
    if (!list.length) return "";
    return "<h2>官方来源</h2><ul>" + list.map(function (s) {
      return '<li><a href="' + esc(safeUrl(s.url)) + '" target="_blank" rel="noopener noreferrer">' + esc(s.name || "官方网站") + "</a></li>";
    }).join("") + "</ul>";
  }

  var api = {
    priorityOf: priorityOf, parseDate: parseDate, formatDate: formatDate,
    effectiveStatus: effectiveStatus, sortProjects: sortProjects, filterProjects: filterProjects,
    districtsOf: districtsOf, FIXED_DISTRICTS: FIXED_DISTRICTS, isSunday: isSunday, newIdsOf: newIdsOf, lastCheckNewIds: lastCheckNewIds,
    weeklyNewIds: weeklyNewIds, statusRank: statusRank, renderNewSection: renderNewSection, esc: esc, safeUrl: safeUrl, checkBanner: checkBanner,
    emptyText: emptyText, renderProject: renderProject, renderSummary: renderSummary, renderTable: renderTable,
    neighborhoodFor: neighborhoodFor, renderNeighborhood: renderNeighborhood, renderSources: renderSources,
    TABS: TABS, checkLine: checkLine, statusSignature: statusSignature, tabOf: tabOf, tabHash: tabHash, tabFromHash: tabFromHash, projectsInTab: projectsInTab, renderTabs: renderTabs,
    eligibilityRules: eligibilityRules, eligibilityDeadline: eligibilityDeadline, renderVerdict: renderVerdict, assessEligibility: assessEligibility, renderEligibility: renderEligibility, renderMissing: renderMissing,
    hashFor: hashFor, decorationOf: decorationOf, mayListApplicants: mayListApplicants, idFromHash: idFromHash, unitsText: unitsText
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
    return;
  }

  var doc = root.document;
  var data = root.HOUSING_DATA;
  var projects = data && Array.isArray(data.projects) ? data.projects.filter(Boolean) : [];
  var state = { district: "all", sort: "priority", tab: DEFAULT_TAB, lastId: null, answers: {} };
  var ctx = {
    now: new Date(),
    newIds: newIdsOf(data),
    neighborhoods: root.HOUSING_NEIGHBORHOODS
  };
  var rules = eligibilityRules(root.HOUSING_ELIGIBILITY);

  doc.getElementById("check").textContent = checkLine(data);

  var banner = checkBanner(data);
  if (banner) doc.getElementById("alert").innerHTML = '<div class="alert ' + banner.level + '">' + esc(banner.text) + "</div>";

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
    var shown = sortProjects(filterProjects(projectsInTab(projects, state.tab), state.district), state.sort, ctx.now);
    doc.getElementById("list").innerHTML = pendingTypeNote(state.tab) + (shown.length ? '<p class="meta">按配售批次列出；同项目不同批次可能包含重复房源，公告数量不能相加，也不是实时余量。</p>' : "") + (shown.length
      ? renderTable(shown, ctx, { caption: t.label + "汇总（点项目名看房型与详情）" })
      : '<p class="card empty">' + esc(emptyText(data, state.district === "all" ? "" : state.district, t.label)) + "</p>");
  }

  function renderHome(quiet) {
    fill("new", renderNewSection(data, projects, ctx, state.tab));
    fill("summary", renderSummary(data, projects, ctx, state.tab));
    if (quiet) {
      var dl = doc.getElementById("elig-deadline");
      if (dl && state.tab === "talent") dl.innerHTML = eligibilityDeadline(rules, projects, ctx.now);
    }
    else fill("eligibility", state.tab === "talent" ? renderEligibility(rules, state.answers, { projects: projects, now: ctx.now }) : "");
    renderList();
  }

  var lastSig = "";
  function refreshIfExpired() {
    if (statusSignature(projects, new Date()) !== lastSig) route(true);
  }

  var homeEl = doc.getElementById("home");
  var detailEl = doc.getElementById("detail");
  var tabsEl = doc.getElementById("tabs");
  function focusEl(el) { if (el && el.focus) el.focus(); }

  // quiet=true is the background refresh: re-render for the current time without moving focus or scroll.
  function route(quiet) {
    quiet = quiet === true;
    ctx.now = new Date();
    lastSig = statusSignature(projects, ctx.now);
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
  doc.getElementById("sort").addEventListener("change", function (e) {
    state.sort = e.target.value;
    ctx.now = new Date();
    renderList();
  });
  // Whole-row click is a mouse/touch convenience; the project-name link remains the keyboard path.
  homeEl.addEventListener("click", function (e) {
    if (e.target.closest("a, button, select")) return;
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
