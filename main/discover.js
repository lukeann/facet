'use strict';
// "发现": browse the daily-updated library (news, encyclopedia articles, classics) and add pieces to your own
// article library. Loaded before app.js; app.js calls Discover.view() and provides go().

const Discover = (() => {
  const { h, replace, icon, toast } = ui;

  const TABS = [
    { id: 'news', label: '新闻', hint: '每天更新：世界新闻、科技、科学' },
    { id: 'wiki', label: '百科', hint: '用简明英语写的百科文章（Simple English Wikipedia）' },
    { id: 'book', label: '经典', hint: '公共领域的小说、传记与思想经典，长书会分成每部分约 3000 词' },
  ];
  const LEVELS = ['入门', '中级', '较难'];
  const LEVEL_HINT = '按句子长度和单词长度估算的难度：入门 ≈ 初中，中级 ≈ 高中，较难 ≈ 大学以上。';
  const PAGE = 40;

  const tabOf = (item) => (item.kind === 'wiki' ? 'wiki' : item.type === 'book' || item.kind === 'story' ? 'book' : 'news');
  const topicsOf = (item) => (item.topics && item.topics.length ? item.topics : item.genre ? [item.genre] : []);
  const byDate = (a, b) => String(b.date || b.addedAt || '').localeCompare(String(a.date || a.addedAt || ''));
  const byTitle = (a, b) => a.title.localeCompare(b.title);

  const remember = {
    get(key, fallback) { try { return localStorage.getItem(`facet.discover.${key}`) || fallback; } catch { return fallback; } },
    set(key, value) { try { localStorage.setItem(`facet.discover.${key}`, value); } catch { /* ignore */ } },
  };

  const dateText = (iso) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
  };

  /** The next part of a book to read: the first not-yet-added part after the last one added (or the first one). */
  function nextPartOf(item) {
    const have = new Set(item.addedParts || []);
    const numbers = item.parts.map((p) => p.n);
    const last = Math.max(0, ...have);
    return numbers.find((n) => n > last && !have.has(n)) || numbers.find((n) => !have.has(n)) || null;
  }

  async function view() {
    const root = h('div.view');
    const refreshBtn = h('button.btn.sm', { title: '重新读取目录' }, icon('refresh', 14), '刷新');
    const head = h('header.page-head', h('div', h('h1', '发现'), h('p.sub', '正在读取内容库…')), h('div.head-actions', refreshBtn));
    const body = h('div');
    replace(root, head, body);

    let data = null;
    let tab = remember.get('tab', 'news');
    let topic = remember.get('topic', '');
    let level = remember.get('level', '');
    let shown = PAGE;

    const setSub = (text) => replace(head.querySelector('.sub'), text);

    async function load(refresh) {
      refreshBtn.disabled = true;
      setSub('正在读取内容库…');
      const r = await gloss.content.index({ refresh });
      refreshBtn.disabled = false;
      if (!r.ok) {
        setSub('');
        replace(body, h('div.empty', h('div.ring', icon('refresh', 26)), h('h2', '内容库暂时连不上'), h('p', r.error),
          h('button.btn.primary', { onclick: () => load(true) }, '重试')));
        return;
      }
      data = r.data;
      const day = data.generatedAt ? dateText(data.generatedAt) : '';
      setSub(`${data.items.length} 篇${day ? ` · 更新于 ${day}` : ''}`);
      paint();
    }
    refreshBtn.addEventListener('click', () => load(true));

    function actions(item) {
      const box = h('span.acts-line');
      const mark = (article) => { item.added = true; if (item.parts) item.addedParts = [...(item.addedParts || []), article.series.part]; };

      async function addPart(button, thenOpen) {
        const part = item.parts ? nextPartOf(item) : null;
        const label = button.textContent;
        button.disabled = true; button.textContent = '下载中…';
        const r = await gloss.content.add(item.id, part);
        button.disabled = false; button.textContent = label;
        if (!r.ok) { toast(r.error); return; }
        if (item.parts) mark(r.data); else item.added = true;
        if (thenOpen) go('reader', r.data.id);
        else { toast('已加入文章库'); paintActions(); }
      }
      function paintActions() {
        if (item.parts) {
          const n = nextPartOf(item);
          if (n == null) { replace(box, h('span.have', icon('check', 14), '已全部加入')); return; }
          const started = (item.addedParts || []).length > 0;
          const read = h('button.btn.sm.primary', { onclick: () => addPart(read, true) }, started ? `继续读 · 第 ${n} 部分` : '开始读 · 第 1 部分');
          replace(box, started ? h('span.have', `已加入 ${item.addedParts.length}/${item.parts.length}`) : null, read);
          return;
        }
        if (item.added) { replace(box, h('span.have', icon('check', 14), '已在文章库')); return; }
        const add = h('button.btn.sm', { onclick: () => addPart(add, false) }, icon('plus', 14), '加入');
        const read = h('button.btn.sm.primary', { onclick: () => addPart(read, true) }, '阅读');
        replace(box, add, read);
      }
      paintActions();
      return box;
    }

    function card(item) {
      const meta = [
        item.author || item.source.split(' · ')[0],
        item.parts ? `${item.parts.length} 部分 · ${item.words.toLocaleString()} 词` : `${item.words.toLocaleString()} 词`,
        item.date ? dateText(item.date) : '',
      ].filter(Boolean).join(' · ');
      return h('article.row.disc-row',
        h('div.row-top', h('span.art-title', item.title)),
        h('div.art-meta', meta,
          item.level ? h('span.fit', { title: LEVEL_HINT }, item.level.label) : null,
          h('a.lic', { title: `许可：${item.license.name}（点击查看原文）`, onclick: () => gloss.app.openExternal(item.url) }, item.license.name)),
        item.summary ? h('p.disc-sum', item.summary) : null,
        h('div.disc-acts', actions(item)));
    }

    function paint() {
      const inTab = data.items.filter((i) => tabOf(i) === tab);
      const topics = [...new Set(inTab.flatMap(topicsOf))];
      if (topic && !topics.includes(topic)) topic = '';
      const list = inTab
        .filter((i) => !topic || topicsOf(i).includes(topic))
        .filter((i) => !level || (i.level && i.level.label === level))
        .sort(tab === 'news' ? byDate : byTitle);

      const tabs = h('div.tabs', TABS.map((t) => h('button', {
        className: t.id === tab ? 'on' : '', title: t.hint,
        onclick: () => { tab = t.id; topic = ''; shown = PAGE; remember.set('tab', tab); remember.set('topic', ''); paint(); },
      }, t.label)));
      const chip = (label, active, onclick) => h('button', { className: `chipbtn${active ? ' on' : ''}`, onclick }, label);
      const topicChips = h('div.chips', chip('全部', !topic, () => { topic = ''; shown = PAGE; remember.set('topic', ''); paint(); }),
        topics.map((t) => chip(t, topic === t, () => { topic = t; shown = PAGE; remember.set('topic', t); paint(); })));
      const levelChips = h('div.chips', h('span.chips-label', { title: LEVEL_HINT }, '难度'), chip('全部', !level, () => { level = ''; shown = PAGE; remember.set('level', ''); paint(); }),
        LEVELS.map((l) => chip(l, level === l, () => { level = l; shown = PAGE; remember.set('level', l); paint(); })));

      const more = list.length > shown
        ? h('button.btn', { style: { margin: '14px auto 0', display: 'flex' }, onclick: () => { shown += PAGE; paint(); } }, `显示更多（还有 ${list.length - shown} 篇）`)
        : null;
      replace(body,
        h('div.disc-filters', tabs, topicChips, levelChips),
        h('p.note.disc-hint', TABS.find((t) => t.id === tab).hint),
        list.length ? h('div.list', list.slice(0, shown).map(card)) : h('p.muted', { style: { padding: '24px 0' } }, '这个筛选下没有内容，换一个试试。'),
        more);
    }

    await load(false);
    return root;
  }

  return { view };
})();
