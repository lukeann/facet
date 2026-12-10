'use strict';
// The "雅思词表" tab of the word book (IELTS goal): the two exam-preparation word lists (NGSL general high-frequency
// words, NAWL academic words) with the learner's progress through each. IELTS publishes no official word list, so the
// page says what these lists are. Tapping a word opens the usual lookup sheet, where it can be saved to the word book
// or marked as known. Loaded before app.js; app.js calls Exam.body().

const Exam = (() => {
  const { h, replace, icon } = ui;
  const W = GlossWordlists;
  const PAGE = 60;
  const FILTERS = [['all', '全部'], ['new', '还没学'], ['learning', '学习中'], ['known', '已认识']];
  const LABEL = { new: '', learning: '学习中', known: '已认识' };

  const remember = {
    get(key, fallback) { try { return localStorage.getItem(`facet.exam.${key}`) || fallback; } catch { return fallback; } },
    set(key, value) { try { localStorage.setItem(`facet.exam.${key}`, value); } catch { /* ignore */ } },
  };

  /** form of a word -> 'new' | 'lv1'..'lv3' | 'known', from the word book (same rule the reader uses to mark words) */
  async function loadStatus() {
    const [vocab, keys] = await Promise.all([gloss.vocab.list(), gloss.vocab.known()]);
    const learning = new Map(vocab.filter((w) => w.kind === 'word').map((w) => {
      const lv = GlossSrs.level(w.srs);
      return [w.key, lv >= 4 ? 'known' : `lv${lv}`];
    }));
    const known = new Set(keys);
    return (form) => learning.get(form) || (known.has(form) ? 'known' : 'new');
  }
  const group = (s) => (s === 'known' ? 'known' : s === 'new' ? 'new' : 'learning');

  /** The tab's content: list switch, progress, filters, the words, and the licence credit. */
  async function body() {
    const root = h('div.exam');
    let getStatus = await loadStatus();
    const lists = W.lists().slice().sort((a, b) => (a.id === 'nawl' ? -1 : 1) - (b.id === 'nawl' ? -1 : 1)); // academic first
    let listId = remember.get('list', 'nawl');
    if (!lists.some((l) => l.id === listId)) listId = 'nawl';
    let filter = remember.get('filter', 'all');
    if (!FILTERS.some(([id]) => id === filter)) filter = 'all';
    let query = '';
    let shown = PAGE;
    let selected = null;
    let sheet = null;

    const panel = h('section.panel.sheet', { hidden: true });
    const listsEl = h('div.chips');
    const progressEl = h('div.xprogress');
    const chipsEl = h('div.chips');
    const listEl = h('div.xlist');
    const moreEl = h('div.xmore');
    const search = h('input', { type: 'search', placeholder: '搜索单词', oninput: (e) => { query = e.target.value.trim().toLowerCase(); shown = PAGE; paintList(); } });

    function paintLists() {
      replace(listsEl, lists.map((l) => h('button', {
        className: `chipbtn${l.id === listId ? ' on' : ''}`,
        onclick: () => { listId = l.id; remember.set('list', l.id); shown = PAGE; closeSheet(); paintAll(); },
      }, `${l.name} ${l.size}`)));
    }

    function paintProgress() {
      const l = lists.find((x) => x.id === listId);
      const s = W.summary(listId, getStatus);
      const pct = (n) => `${(n / s.total) * 100}%`;
      replace(progressEl,
        h('p.xdesc', l.desc),
        h('div.xnum', h('b', `${s.known}`), h('span', ` / ${s.total} 已认识`), h('span.muted', ` · 学习中 ${s.learning} · 还没学 ${s.new}`)),
        h('div.xbar', { title: `已认识 ${s.known} · 学习中 ${s.learning} · 还没学 ${s.new}` },
          h('i.k', { style: { width: pct(s.known) } }), h('i.l', { style: { width: pct(s.learning) } })));
    }

    function paintChips() {
      replace(chipsEl, h('span.chips-label', '显示'), FILTERS.map(([id, label]) => h('button', {
        className: `chipbtn${id === filter ? ' on' : ''}`,
        onclick: () => { filter = id; remember.set('filter', id); shown = PAGE; paintChips(); paintList(); },
      }, label)));
    }

    function paintList() {
      const rows = [];
      for (const e of W.entries(listId)) {
        if (query && !e.head.includes(query) && !e.forms.some((f) => f.startsWith(query))) continue;
        const s = group(W.statusOf(e, getStatus));
        if (filter !== 'all' && s !== filter) continue;
        rows.push({ e, s });
      }
      const page = rows.slice(0, shown);
      replace(listEl, ...(page.length ? page.map(({ e, s }) => row(e, s)) : [h('p.muted', { style: { padding: '24px 4px' } }, '没有匹配的词')]));
      replace(moreEl, rows.length > shown
        ? h('button.btn.sm', { onclick: () => { shown += PAGE * 2; paintList(); } }, `显示更多（还有 ${rows.length - shown} 个）`)
        : null);
    }

    function row(e, s) {
      const forms = e.forms.filter((f) => f !== e.head).slice(0, 3).join(', ');
      return h('button.xrow', { className: `xrow${selected === e.head ? ' sel' : ''}${s === 'known' ? ' done' : ''}`, onclick: () => open(e) },
        h('span.rk', String(e.rank)),
        h('span.xw', e.head),
        forms && h('span.xf', forms),
        h('span.grow'),
        LABEL[s] && h('span', { className: `xs ${s}` }, LABEL[s]));
    }

    function closeSheet() {
      if (sheet) { sheet.destroy(); sheet = null; }
      selected = null;
      panel.hidden = true;
    }

    async function refresh() {
      getStatus = await loadStatus();
      paintProgress();
      paintList();
    }

    function open(e) {
      if (sheet) sheet.destroy();
      selected = e.head;
      sheet = Lookup.create({ panel, text: e.head, sentences: [], allowKnown: true, closable: true, showExamTag: true, onChange: refresh, onClear: () => { selected = null; paintList(); } });
      sheet.choose(0, e.head.length);
      paintList();
    }

    function paintAll() { paintLists(); paintProgress(); paintChips(); paintList(); }

    replace(root,
      h('p.sub.xintro', '雅思官方没有公布词表。这是两份公开授权、按使用频率排序的词表，适合作为雅思备考的起点；文章里的学术词会用虚线下划线标出。'),
      h('div.xtools', listsEl, h('label.search', icon('search', 15), search)),
      progressEl, chipsEl, listEl, moreEl,
      h('p.muted.xcredit', '词表：NGSL 与 NAWL 1.2，Browne, Culligan & Phillips，',
        h('a.src', { onclick: () => gloss.app.openExternal('https://www.newgeneralservicelist.com/') }, 'newgeneralservicelist.com'),
        '，',
        h('a.src', { onclick: () => gloss.app.openExternal('https://creativecommons.org/licenses/by-sa/4.0/') }, 'CC BY-SA 4.0'),
        '。格式经过整理（去掉了 m、s 这类单字母缩写形式），其余内容未改动。'),
      panel);
    paintAll();
    return root;
  }

  return { body };
})();
