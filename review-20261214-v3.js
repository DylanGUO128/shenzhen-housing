(function (root) {
  'use strict';
  const KEY = 'shenzhen-housing:reviews:v1';
  const choices = { pending: '待审核', discard: '舍弃', omission: '有遗漏' };
  const officialHosts = new Set(['zjj.sz.gov.cn', 'www.szft.gov.cn', 'www.szns.gov.cn', 'www.baoan.gov.cn', 'www.szlh.gov.cn', 'www.sz.gov.cn']);
  const token = /^[a-z0-9][a-z0-9-]{0,79}$/;
  const decision = value => Object.prototype.hasOwnProperty.call(choices, value);
  const detail = value => typeof value === 'string' ? value.slice(0, 500) : '';
  function safeSource(raw) {
    try {
      const url = new URL(raw);
      if (url.protocol !== 'https:' || url.username || url.password || url.port || !officialHosts.has(url.hostname)) return '';
      if (/\/attachments?\/|\.(pdf|xlsx?|docx?|zip)(?:$|\/)/i.test(decodeURIComponent(url.pathname))) return '';
      return url.href;
    } catch (_) { return ''; }
  }
  function loadRecords(raw) {
    const records = Object.create(null);
    if (!raw) return records;
    const incoming = JSON.parse(raw);
    if (!incoming || incoming.schemaVersion !== 1 || !Array.isArray(incoming.records)) throw new Error('invalid records');
    for (const row of incoming.records) {
      if (!row || typeof row.id !== 'string' || !token.test(row.id) || typeof row.revision !== 'string' || !token.test(row.revision) || !decision(row.decision)) continue;
      records[row.id] = { id: row.id, revision: row.revision, decision: row.decision, note: detail(row.note) };
    }
    return records;
  }
  const stored = records => JSON.stringify({ schemaVersion: 1, records: Object.values(records) });
  const current = (item, records) => records[item.id]?.revision === item.revision ? records[item.id] : null;
  const stateOf = (item, records) => current(item, records)?.decision || 'pending';
  function exportFeedback(data, records, date) {
    const reviews = data.items.flatMap(item => {
      const row = current(item, records);
      if (!row || (row.decision === 'pending' && !row.note.trim())) return [];
      return [{ id: item.id, revision: item.revision, decision: row.decision, note: row.note.trim() }];
    });
    return { kind: 'shenzhen-housing-review-feedback', schemaVersion: 1, release: data.release, exportedAt: date.toISOString(), reviews };
  }
  function focusIndex(hidden, from) {
    for (let i = from + 1; i < hidden.length; i++) if (!hidden[i]) return i;
    for (let i = from - 1; i >= 0; i--) if (!hidden[i]) return i;
    return -1;
  }
  if (typeof module === 'object' && module.exports) {
    module.exports = { safeSource, loadRecords, stored, current, stateOf, exportFeedback, focusIndex };
    return;
  }
  const doc = root.document;
  const byId = id => doc.getElementById(id);
  const data = root.HOUSING_REVIEW;
  const list = byId('items'), filter = byId('filter'), feedback = byId('feedback'), button = byId('export');
  if (!data || !Array.isArray(data.items)) {
    list.textContent = '审核清单未加载，请刷新后再试。';
    return;
  }
  const make = (tag, text, className) => {
    const n = doc.createElement(tag);
    if (text) n.textContent = text;
    if (className) n.className = className;
    return n;
  };
  let records = Object.create(null), storage = null;
  function tell(text, error) {
    feedback.textContent = text;
    feedback.dataset.error = String(Boolean(error));
  }
  try {
    storage = root.localStorage;
    const raw = storage.getItem(KEY);
    try { records = loadRecords(raw); }
    catch (_) {
      try { storage.setItem(KEY + ':unreadable', raw); } catch (_) { /* Best effort; keep the original until a new choice. */ }
      tell('此前保存的审核结果无法读取。原记录会尽力备份在本机，新选择会替换旧记录；如有之前下载的结果，请保留。', true);
    }
  } catch (_) { storage = null; tell('无法读取本机保存的审核结果。本页仍可操作，请离开前下载。', true); }
  byId('release-info').textContent = data.checkedAt + '（北京时间）';
  byId('coverage').textContent = data.coverage;
  const entries = [];
  for (const item of data.items) {
    const entry = make('article', '', 'entry');
    entry.id = 'review-' + item.id;
    const title = make('h3', item.title);
    title.id = 'title-' + item.id;
    entry.setAttribute('aria-labelledby', title.id);
    entry.append(make('p', item.category, 'label'), title, make('p', item.evidence, 'detail'), make('p', item.question));
    if (records[item.id] && !current(item, records)) {
      const prior = records[item.id];
      entry.append(make('p', '线索已更新，请重新审核。上次选择：' + choices[prior.decision] + (prior.note ? '；备注：' + prior.note : '') + '。', 'prior'));
    }
    const sources = make('div', '', 'sources');
    for (const source of item.sources || []) {
      const href = safeSource(source.url);
      if (!href) continue;
      const a = make('a', source.label);
      a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer';
      sources.append(a);
    }
    if (sources.childElementCount) entry.append(sources);
    const field = make('fieldset', '', 'choices'), options = make('div', '', 'options');
    field.append(make('legend', item.title + '：审核结论'), options);
    field.querySelector('legend').textContent = '审核结论';
    field.setAttribute('aria-describedby', title.id);
    const noteLabel = make('label', '补充说明（可选，请勿填写个人信息）', 'note');
    const note = make('textarea');
    note.rows = 2; note.maxLength = 500; note.value = current(item, records)?.note || '';
    noteLabel.append(note);
    for (const value of ['pending', 'discard', 'omission']) {
      const label = make('label', '', 'option'), input = make('input');
      input.type = 'radio'; input.name = 'decision-' + item.id; input.value = value;
      input.checked = stateOf(item, records) === value;
      label.append(input, doc.createTextNode(choices[value]));
      options.append(label);
      input.addEventListener('change', () => save(item, value, note.value));
    }
    note.addEventListener('input', () => save(item, stateOf(item, records), note.value));
    entry.append(field, noteLabel);
    entries.push([item, entry]);
  }
  const empty = make('p', '这个分类暂无条目。');
  list.replaceChildren(...entries.map(([, entry]) => entry), empty);
  function update(filterList) {
    const nums = { pending: 0, omission: 0, discard: 0 };
    for (const [item, entry] of entries) {
      const state = stateOf(item, records); nums[state]++;
      if (filterList) entry.hidden = filter.value !== 'all' && filter.value !== state;
    }
    empty.hidden = entries.some(([, entry]) => !entry.hidden);
    byId('counts').textContent = `待审核 ${nums.pending} · 有遗漏 ${nums.omission} · 已舍弃 ${nums.discard}`;
    button.disabled = !exportFeedback(data, records, new Date()).reviews.length;
  }
  function save(item, value, note) {
    records[item.id] = { id: item.id, revision: item.revision, decision: value, note: detail(note) };
    let saved = false;
    if (storage) {
      try { storage.setItem(KEY, stored(records)); saved = true; } catch (_) { storage = null; }
    }
    if (!saved) tell('此浏览器无法保存。请离开前下载审核结果。', true);
    else if (feedback.textContent) tell('', false);
    const focused = doc.activeElement;
    update(true);
    const from = entries.findIndex(([, entry]) => entry.contains(focused));
    if (from < 0 || !entries[from][1].hidden) return;
    const to = focusIndex(entries.map(([, entry]) => entry.hidden), from);
    if (to < 0) { filter.focus(); return; }
    const title = byId('title-' + entries[to][0].id);
    title.tabIndex = -1;
    title.focus();
  }
  filter.addEventListener('change', () => update(true));
  button.addEventListener('click', () => {
    const output = exportFeedback(data, records, new Date());
    if (!output.reviews.length) return;
    const url = root.URL.createObjectURL(new Blob([JSON.stringify(output, null, 2) + '\n'], { type: 'application/json' }));
    const a = make('a'); a.href = url; a.download = '深圳安居房-审核结果-' + data.release + '.json';
    doc.body.append(a); a.click(); a.remove();
    root.setTimeout(() => root.URL.revokeObjectURL(url), 1000);
    tell('已发起下载（' + output.reviews.length + ' 项）。发回 JSON 后才能纳入下一版。', false);
  });
  update(true);
})(typeof window === 'object' ? window : globalThis);
