'use strict';
// 背词: study a word pack (books of IELTS words) one card at a time, on the forgetting curve, with a record of what was
// studied. The pack is the learner's own file, imported once and kept in this browser (see web/entry.js, decision D-015);
// the record (words + days) is ordinary learner data: backed up, merged and synced like the word book.
// Three tabs: 学习 (today + start), 词书 (choose a book, search, manage the pack), 记录 (streak, last days, backup).
// Loaded before app.js; app.js calls Study.view() and Study.settingsGroup().

const Study = (() => {
  const { h, replace, icon, highlight, speak, toast, duration } = ui;

  const TABS = [['learn', '学习'], ['lessons', '课文'], ['books', '词书'], ['record', '记录']];
  const NEW_CHOICES = [10, 20, 30, 50, 100];
  const GRADES = [['again', '忘了', '1'], ['hard', '模糊', '2'], ['good', '记得', '3'], ['known', '太简单', '4']];
  const MAX_REPEAT = 3; // a forgotten card comes back at most this many times in one session

  const remember = {
    get(key, fallback) { try { return localStorage.getItem(`facet.study.${key}`) || fallback; } catch { return fallback; } },
    set(key, value) { try { localStorage.setItem(`facet.study.${key}`, value); } catch { /* ignore */ } },
  };

  // ---- the pack, in memory ---------------------------------------------------------------------------------------------
  let loaded = null; // { meta, pack, keys, byKey }
  function adopt(data) {
    if (!data) { loaded = null; return null; }
    const keys = data.pack.words.map((x) => x.w.toLowerCase());
    const byKey = new Map();
    keys.forEach((k, i) => { if (!byKey.has(k)) byKey.set(k, i); });
    // lessons: the sentence each lesson word was met in (shown on its card as the example)
    const lessons = data.pack.lessons || [];
    const sentence = new Map();
    for (const l of lessons) {
      for (const i of l.words) {
        const k = keys[i];
        if (!sentence.has(k)) sentence.set(k, { lesson: l, text: GlossLesson.sentenceWith(l.text, k) });
      }
    }
    loaded = { meta: data.meta, pack: data.pack, keys, byKey, lessons, sentence };
    return loaded;
  }
  const lessonKeys = (l) => l.words.map((i) => loaded.keys[i]);
  let openLessonId = null; // the lesson being read in the 课文 tab
  async function loadPack() {
    const r = await gloss.study.pack();
    return adopt(r.ok ? r.data : null);
  }
  const bookKeys = (book) => book.words.map((i) => loaded.keys[i]);
  const entryOf = (key) => { const i = loaded.byKey.get(key); return i === undefined ? { w: key } : loaded.pack.words[i]; };

  const minutes = (secs) => (secs >= 3600 ? `${Math.floor(secs / 3600)} 小时 ${Math.round((secs % 3600) / 60)} 分` : `${Math.max(secs ? 1 : 0, Math.round(secs / 60))} 分钟`);
  const dayLabel = (key) => { const [, m, d] = key.split('-').map(Number); return `${m}月${d}日`; };

  /** the meaning lines, with the part of speech set apart */
  function meaningLines(x) {
    if (!x.m) return h('p.muted', '词库里没有这个词的释义，点下面的“查词典”看看。');
    return h('ul.defs.big', x.m.split('\n').map((line) => {
      const m = /^((?:[a-z]{1,6}\.)(?:\/[a-z]{1,6}\.)*)\s*(.*)$/i.exec(line);
      return h('li', m ? [h('span.pos', m[1]), m[2]] : line);
    }));
  }
  /** how the word is built / where it comes from (written for the lessons), for understanding instead of rote */
  const rootBlock = (x) => (x.r ? h('div.sc-root', h('b', '词根 · 联想'), h('span', x.r)) : null);

  // ---- importing the pack -----------------------------------------------------------------------------------------------
  async function importPack() {
    const r = await gloss.study.importPack();
    if (!r.ok) { toast(r.error); return false; }
    if (!r.data) return false;
    adopt(r.data);
    toast(`已导入：${r.data.meta.words} 个词，${r.data.meta.books.length} 本书`);
    return true;
  }

  // The pack kept (gzipped) in the private sync repo: one request, unzipped on the device.
  async function downloadPack(button) {
    const label = button && button.textContent;
    if (button) { button.disabled = true; replace(button, icon('refresh', 14), '下载中…'); }
    const r = await gloss.study.downloadPack();
    if (button) { button.disabled = false; replace(button, icon('download', 14), label); }
    if (!r.ok) { toast(r.error); return false; }
    adopt(r.data);
    toast(`已下载：${r.data.meta.words} 个词，${r.data.meta.books.length} 本书`);
    return true;
  }

  const syncReady = async () => { try { return !!(await gloss.sync.status()).configured; } catch { return false; } };
  function downloadButton(ready, after, cls = 'btn sm') {
    if (!ready) return null;
    const btn = h('button', { className: cls, onclick: async () => { if (await downloadPack(btn)) after(); } }, icon('download', 14), '从同步仓库下载词库');
    return btn;
  }

  function importHelp() {
    return h('details.adv', h('summary', '怎么把词库包放进手机？'),
      h('ol.steps',
        h('li', '最快：先在 设置 → 同步 里连接你的私有仓库，再点“从同步仓库下载词库”。电脑上运行 npm run pack:publish -- 用户名/仓库名 就会把词库（压缩后不到 1 MB）传到那里。'),
        h('li', '或者：在电脑上运行 npm run pack，会在雅思资料文件夹里生成「词库包」文件夹和 雅思词库.facet-pack.json。'),
        h('li', '用微信“文件传输助手”、网盘或数据线，把这个文件发到手机，并保存到手机的“文件”里。'),
        h('li', '回到这里点“导入词库包”，选中这个文件。导入一次就够了，之后离线也能用。'),
        h('li', '注意：从浏览器打开和“添加到主屏幕”的图标，是两份互相独立的数据，只在你日常用的那一个里导入。')));
  }

  // ---- the page ---------------------------------------------------------------------------------------------------------
  async function view(setTeardown) {
    await loadPack();
    const root = h('div.view.study');
    let tab = remember.get('tab', 'learn');
    if (!TABS.some(([id]) => id === tab)) tab = 'learn';
    let session = null; // the running session's teardown

    const stop = () => { if (session) { session(); session = null; } };

    async function paint() {
      stop();
      if (!loaded) { replace(root, header('背词'), emptyPack(await syncReady())); return; }
      const shown = TABS.filter(([id]) => id !== 'lessons' || loaded.lessons.length);
      if (!shown.some(([id]) => id === tab)) tab = 'learn';
      const tabs = h('div.tabs.study-tabs', shown.map(([id, label]) => h('button', {
        className: id === tab ? 'on' : '',
        onclick: () => { tab = id; remember.set('tab', id); paint(); },
      }, label)));
      const body = h('div.study-body');
      replace(root, header('背词'), tabs, body);
      const page = await ({ learn: learnTab, lessons: lessonsTab, books: booksTab, record: recordTab }[tab])({ repaint: paint, start, body });
      replace(body, page);
    }

    function header(title, sub) { return h('header.page-head', h('div', h('h1', title), sub && h('p.sub', sub))); }

    function emptyPack(ready) {
      return h('div.empty',
        h('div.ring', icon('cards', 26)),
        h('h2', '还没有词库'),
        h('p', '把你自己的雅思词汇书生成的词库包导入进来，就能在这里一张张背，并记录每天的学习。词库只保存在这台设备上。'),
        ready ? downloadButton(ready, () => go('study'), 'btn primary') : null,
        h('button', { className: ready ? 'btn sm' : 'btn primary', onclick: async () => { if (await importPack()) go('study'); } }, icon('plus', 16), '导入词库包文件'),
        ready ? null : h('p.note', '词库放在你的私有仓库里的话：先到 设置 → 同步 连接那个仓库，这里就会出现“下载词库”。'),
        importHelp());
    }

    // -- starting a session replaces the page with the cards; leaving puts the tabs back
    function start(opts) {
      stop();
      session = runSession(root, opts, (next) => {
        session = null;
        if (opts.lesson) { remember.set('tab', 'lessons'); if (next !== undefined) openLessonId = next; }
        go('study');
      });
    }

    await paint();
    setTeardown(() => stop()); // leaving the page ends a running session's keyboard handlers
    return root;
  }

  // ---- 学习 -------------------------------------------------------------------------------------------------------------
  async function learnTab({ start }) {
    const settings = await gloss.settings.get();
    const books = loaded.pack.books;
    const book = books.find((b) => b.id === settings.studyBook) || books[0];
    const limit = Number(settings.studyNew) || 20;
    const keys = bookKeys(book);
    const [planR, overR, progR] = await Promise.all([gloss.study.plan(keys, { newLimit: limit }), gloss.study.overview(14), gloss.study.progress([keys])]);
    const plan = planR.data; const over = overR.data; const prog = progR.data[0];
    const save = async (patch) => { await gloss.settings.set(patch); go('study'); };

    const next = loaded.lessons.length ? await nextLesson() : null;
    const todo = plan.due.length + plan.fresh.length;
    const done = over.today.n + over.today.r;
    const startBtn = todo
      ? h('button.btn.primary.big', { onclick: () => start({ book, limit, extra: 0 }) }, '开始学习', h('small', `复习 ${plan.due.length} · 新词 ${plan.fresh.length}`))
      : h('div.rest',
        h('p', plan.newToday >= limit ? `今天的 ${limit} 个新词都学完了，也没有到期要复习的词。` : '这本书的词都已经开始学了，也没有到期的词。'),
        plan.unseen ? h('button.btn.primary', { onclick: () => start({ book, limit, extra: 10 }) }, '再学 10 个新词') : null);

    const quotaPct = Math.min(100, (plan.newToday / Math.max(1, limit)) * 100);
    return h('div.study-learn',
      h('section.today',
        h('div.today-top', h('b', '今天'), over.streak ? h('span.streak', `连续 ${over.streak} 天`) : h('span.muted', '今天开始，连上第一天')),
        h('div.today-nums',
          h('div', h('b', String(over.today.n)), h('span', '新学')),
          h('div', h('b', String(over.today.r)), h('span', '复习')),
          h('div', h('b', over.today.t ? minutes(over.today.t).replace(' 分钟', '') : '0'), h('span', over.today.t >= 3600 ? '用时' : '分钟'))),
        h('div.xbar', { title: `新词 ${plan.newToday} / ${limit}` }, h('i.k', { style: { width: `${quotaPct}%` } })),
        h('p.muted.today-sub', `今日新词 ${plan.newToday} / ${limit}${plan.dueTotal > plan.due.length ? ` · 还有 ${plan.dueTotal - plan.due.length} 个到期词排在后面` : ''}`),
        startBtn),
      next ? h('section.group',
        h('h2', '读文章学词'),
        h('div.bookline', h('div', h('b', next.title), h('span.muted', `  ${next.topic}`)),
          h('button.btn.sm.primary', { onclick: () => { openLessonId = next.id; remember.set('tab', 'lessons'); go('study'); } }, '去读')),
        h('p.note', { style: { paddingTop: 0 } }, `把 ${next.words.length} 个词放进一篇短文里，在上下文里理解，再背。`)) : null,
      h('section.group',
        h('h2', '正在学的书'),
        h('div.bookline',
          h('div', h('b', book.name), h('span.muted', ` ${book.group}`)),
          h('button.btn.sm', { onclick: () => { remember.set('tab', 'books'); go('study'); } }, '换一本')),
        h('div.xnum', h('b', String(prog.mastered + prog.learning)), h('span', ` / ${prog.total} 已开始`), h('span.muted', ` · 已掌握 ${prog.mastered}`)),
        h('div.xbar', h('i.k', { style: { width: `${(prog.mastered / prog.total) * 100}%` } }), h('i.l', { style: { width: `${(prog.learning / prog.total) * 100}%` } }))),
      h('section.group',
        h('h2', '每天的新词数'),
        h('div.chips', NEW_CHOICES.map((n) => h('button', { className: `chipbtn${n === limit ? ' on' : ''}`, onclick: () => save({ studyNew: n }) }, `${n} 个`))),
        h('div.field',
          h('div.l', h('b', '出现单词时自动朗读'), h('span', '在地铁上不方便出声就关掉')),
          h('label.switch', h('input', { type: 'checkbox', checked: !!settings.studyAutoSpeak, onchange: (e) => gloss.settings.set({ studyAutoSpeak: e.target.checked }) }), h('i')))),
      h('p.note', '复习按遗忘曲线安排：20 分钟 → 8 小时 → 1 天 → 2 天 → 6 天 → 14 天 → 31 天 → 90 天。到期的词不分来自哪本书，都会先出现。'));
  }

  // ---- 课文: read a passage that uses a few words, then study exactly those words -----------------------------------------
  /** the first lesson that still has words not started, or null */
  async function nextLesson() {
    const prog = (await gloss.study.progress(loaded.lessons.map(lessonKeys))).data;
    const i = prog.findIndex((p) => p.fresh > 0);
    return i < 0 ? null : loaded.lessons[i];
  }

  async function lessonsTab({ start, repaint }) {
    const ls = loaded.lessons;
    const open = openLessonId && ls.find((l) => l.id === openLessonId);
    if (open) return lessonView(open, { start, repaint });
    const prog = (await gloss.study.progress(ls.map(lessonKeys))).data;
    const nextIdx = prog.findIndex((p) => p.fresh > 0);
    return h('div.study-lessons',
      h('p.note', { style: { paddingTop: 0, marginBottom: '12px' } }, `${ls.length} 篇课文，每篇把 ${ls[0].words.length} 个词放进一段话里：先读文章，在上下文里认识它们，再背这几个词。`),
      ls.map((l, i) => {
        const p = prog[i];
        return h('button.bookrow', { className: `bookrow${i === nextIdx ? ' on' : ''}`, onclick: () => { openLessonId = l.id; repaint(); } },
          h('div.bk-top', h('b', l.title), i === nextIdx && h('span.goal-tag', '下一篇'), h('span.grow'), h('span.muted', `${p.mastered + p.learning} / ${p.total}`)),
          h('div.muted.bk-desc', [l.topic, lessonKeys(l).slice(0, 4).join(' · ') + ' …'].filter(Boolean).join('　')),
          h('div.xbar', h('i.k', { style: { width: `${(p.mastered / p.total) * 100}%` } }), h('i.l', { style: { width: `${(p.learning / p.total) * 100}%` } })));
      }));
  }

  async function lessonView(l, { start, repaint }) {
    const keys = lessonKeys(l);
    const states = await Promise.all(keys.map((k) => gloss.study.state(k)));
    const fresh = keys.filter((k, i) => !states[i]);
    const panel = h('section.group.lw-detail', { hidden: true });
    let zhOpen = false;
    const zhBox = h('div.l-zh', { hidden: true }, l.zh.split(/\n\n+/).map((t) => h('p', t)));

    function showWord(key) {
      const x = entryOf(key);
      panel.hidden = false;
      replace(panel,
        h('div.sc-word', h('b', x.w), h('button.icon-btn', { title: '朗读', onclick: () => speak(x.w) }, icon('speaker', 18))),
        x.u ? h('div.sc-phon', h('i', `/${x.u}/`)) : null,
        h('div.answer', meaningLines(x), rootBlock(x)),
        h('button.icon-btn.lw-x', { title: '关闭', onclick: () => { panel.hidden = true; } }, icon('x', 16)));
    }

    const text = l.text.split(/\n\n+/).map((para) => h('p', GlossLesson.split(para, keys).map((part) => (part.key
      ? h('span', { className: 'tw', onclick: () => showWord(part.key) }, part.text) : part.text))));
    const idx = loaded.lessons.indexOf(l);
    const state = (i) => (!states[i] ? '' : GlossSrs.isMastered(states[i]) ? '已掌握' : '学习中');

    return h('div.lesson',
      h('div.l-bar',
        h('button.btn.sm.ghost', { onclick: () => { openLessonId = null; repaint(); } }, icon('back', 14), '全部课文'),
        h('span.muted', `${idx + 1} / ${loaded.lessons.length}`)),
      h('h2.l-title', l.title),
      l.topic ? h('span.goal-tag', l.topic) : null,
      h('div.l-text', text),
      h('button.btn.sm.ghost', { onclick: () => { zhOpen = !zhOpen; zhBox.hidden = !zhOpen; } }, '显示 / 隐藏译文'),
      zhBox,
      h('p.note', '点文中带下划线的词，看释义和词根。'),
      h('div.lw-list', keys.map((k, i) => {
        const x = entryOf(k);
        const first = (x.m || '').split('\n')[0];
        return h('button.lw', { onclick: () => showWord(k) },
          h('b', x.w), h('span.lw-m', first), state(i) && h('span.xs', state(i)));
      })),
      panel,
      h('div.actions.sess-actions',
        fresh.length
          ? h('button.btn.primary', { onclick: () => start({ keys: fresh, lesson: l, label: l.title }) }, `背这 ${fresh.length} 个词`)
          : h('button.btn', { onclick: () => start({ keys, lesson: l, label: l.title }) }, '再过一遍这几个词')));
  }

  // ---- 词书 -------------------------------------------------------------------------------------------------------------
  async function booksTab({ repaint }) {
    const ready = await syncReady();
    const settings = await gloss.settings.get();
    const books = loaded.pack.books;
    const current = (books.find((b) => b.id === settings.studyBook) || books[0]).id;
    const progR = await gloss.study.progress(books.map(bookKeys));
    const prog = progR.data;

    const search = h('input', { type: 'search', placeholder: '在词库里查词（单词或中文）', oninput: () => paintFound() });
    const found = h('div.list');
    function paintFound() {
      const q = search.value.trim().toLowerCase();
      if (!q) { replace(found); return; }
      const out = [];
      for (let i = 0; i < loaded.pack.words.length && out.length < 40; i++) {
        const x = loaded.pack.words[i];
        if (loaded.keys[i].startsWith(q) || (q.length > 1 && (loaded.keys[i].includes(q) || (x.m || '').includes(q)))) out.push(x);
      }
      replace(found, ...(out.length
        ? out.map((x) => h('article.row.found', h('div.row-top', h('span.word', x.w), x.u && h('span.phon', `/${x.u}/`)), x.m && h('div.trans.multi', x.m)))
        : [h('p.muted', { style: { padding: '20px 4px' } }, '词库里没有这个词')]));
    }

    const groups = [];
    for (const b of books) {
      let g = groups.find((x) => x.name === b.group);
      if (!g) { g = { name: b.group, books: [] }; groups.push(g); }
      g.books.push(b);
    }
    const shelf = groups.map((g) => h('section.group',
      h('h2', g.name),
      g.books.map((b) => {
        const p = prog[books.indexOf(b)];
        return h('button.bookrow', {
          className: `bookrow${b.id === current ? ' on' : ''}`,
          onclick: async () => { await gloss.settings.set({ studyBook: b.id }); remember.set('tab', 'learn'); toast(`已选「${b.name}」`); go('study'); },
        },
        h('div.bk-top', h('b', b.name), b.id === current && h('span.goal-tag', '在学'), h('span.grow'), h('span.muted', `${p.mastered + p.learning} / ${p.total}`)),
        b.desc && h('div.muted.bk-desc', b.desc),
        h('div.xbar', h('i.k', { style: { width: `${(p.mastered / p.total) * 100}%` } }), h('i.l', { style: { width: `${(p.learning / p.total) * 100}%` } })));
      })));

    const meta = loaded.meta;
    const manage = h('section.group',
      h('h2', '词库包'),
      h('div.field', h('div.l', h('b', meta.name), h('span', `${meta.words} 个词 · ${meta.books.length} 本书${meta.builtAt ? ` · 生成于 ${meta.builtAt.slice(0, 10)}` : ''}`)),
        h('div.btns',
          downloadButton(ready, repaint),
          h('button.btn.sm', { onclick: async () => { if (await importPack()) repaint(); } }, icon('refresh', 14), '导入文件'),
          removeButton(() => repaint()))),
      h('p.note', '更新或移除词库不会影响学习记录：记录是按单词保存的，重新导入后进度原样还在。'));

    return h('div.study-books', h('label.search.wide', icon('search', 15), search), found, shelf, manage);
  }

  function removeButton(after) {
    let armed = null;
    const btn = h('button.btn.ghost.sm', { onclick: async () => {
      if (!armed) { replace(btn, '确认移除'); armed = setTimeout(() => { armed = null; replace(btn, '移除'); }, 3000); return; }
      clearTimeout(armed);
      await gloss.study.removePack();
      adopt(null);
      toast('已移除词库，学习记录还在');
      after();
      go('study');
    } }, '移除');
    return btn;
  }

  // ---- 记录 -------------------------------------------------------------------------------------------------------------
  async function recordTab() {
    const [overR, settings] = await Promise.all([gloss.study.overview(30), gloss.settings.get()]);
    const o = overR.data;
    const max = Math.max(10, ...o.recent.map((d) => d.n + d.r));
    const chart = h('div.daychart', o.recent.map((d) => h('div.daycol', {
      title: `${dayLabel(d.day)}：新学 ${d.n} · 复习 ${d.r}${d.t ? ` · ${minutes(d.t)}` : ''}`,
    }, h('div.dayfill', h('i.r', { style: { height: `${(d.r / max) * 100}%` } }), h('i.n', { style: { height: `${(d.n / max) * 100}%` } })))));

    const stat = (value, label) => h('div.stat', h('b', String(value)), h('span', label));
    const days = o.recent.filter((d) => d.n + d.r > 0).reverse().slice(0, 14);
    const backup = settings.backupAt
      ? `上次备份：${ui.timeAgo(settings.backupAt)}`
      : '还没有备份过';

    return h('div.study-record',
      h('div.stats',
        stat(o.streak, '连续天数'), stat(o.daysStudied, '累计学习天数'), stat(o.started, '已开始的词'),
        stat(o.mastered, '已掌握'), stat(o.due, '现在到期'), stat(minutes(o.totalSecs), '累计用时')),
      h('section.group', h('h2', '最近 30 天'), chart,
        h('p.note.legend', h('i.dot.n'), '新学  ', h('i.dot.r'), '复习')),
      h('section.group', h('h2', '每日明细'),
        days.length
          ? h('div.daytable',
            h('div.dayrow.head', h('span', '日期'), h('span', '新学'), h('span', '复习'), h('span', '忘了'), h('span', '用时')),
            days.map((d) => h('div.dayrow', h('span', dayLabel(d.day)), h('span', String(d.n)), h('span', String(d.r)), h('span', String(d.a)), h('span', d.t ? minutes(d.t) : '—'))))
          : h('p.muted', { style: { padding: '12px 0' } }, '还没有学习记录，去学第一组词吧。')),
      h('section.group', h('h2', '备份学习记录'),
        h('p.note', { style: { paddingTop: 0 } }, `学习记录保存在这个浏览器里，更新应用不会清掉它；但清除浏览器数据或换手机会丢。${backup}。想自动备份到云端，在「设置 → 同步」连接你的私有 GitHub 仓库，学习记录会一起同步。`),
        h('div.btns', { style: { marginTop: '10px' } },
          h('button.btn.sm', { onclick: async () => { const r = await gloss.data.exportFile(); if (!r.ok) toast(r.error); else if (r.data) { toast('已导出备份'); go('study'); } } }, icon('download', 14), '导出备份'),
          h('button.btn.sm', { onclick: async () => { const r = await gloss.data.importFile(); if (!r.ok) toast(r.error); else if (r.data) { toast('已合并备份'); go('study'); } } }, icon('plus', 14), '导入备份'))));
  }

  // ---- a session ----------------------------------------------------------------------------------------------------------
  /** Runs the cards inside `root`. Returns a teardown function. `exit` leaves back to the tabs. */
  function runSession(root, { book, limit, extra: extra0, keys: fixedKeys, lesson }, exit) {
    let extra = extra0 || 0;
    let queue = []; // [{ key, tries }]
    let i = 0;
    let revealed = false;
    let busy = false;
    let shownAt = Date.now();
    let total = 0;
    const history = []; // answered cards, newest last: { token, requeued }
    const tally = { cards: 0, again: 0, known: 0, fresh: 0 };
    let sheet = null;
    let alive = true;
    const panel = h('section.panel.sheet', { hidden: true });

    const closeSheet = () => { if (sheet) { sheet.destroy(); sheet = null; } panel.hidden = true; };

    async function init() {
      const settings = await gloss.settings.get();
      if (fixedKeys) { // a lesson: exactly its words, whatever today's quota says
        const st = await Promise.all(fixedKeys.map((k) => gloss.study.state(k)));
        queue = fixedKeys.map((key, n) => ({ key, tries: 0, fresh: !st[n] }));
        total = queue.length;
        auto = !!settings.studyAutoSpeak;
        await show();
        return;
      }
      const plan = (await gloss.study.plan(bookKeys(book), { newLimit: limit, extra })).data;
      queue = [...plan.due.map((key) => ({ key, tries: 0, fresh: false })), ...plan.fresh.map((key) => ({ key, tries: 0, fresh: true }))];
      total = queue.length;
      auto = !!settings.studyAutoSpeak;
      if (!queue.length) { exit(); return; }
      await show();
    }
    let auto = false;
    let preview = null;

    async function show() {
      closeSheet();
      revealed = false;
      shownAt = Date.now();
      preview = i < queue.length ? await gloss.study.preview(queue[i].key) : null;
      paint();
      if (auto && i < queue.length) speak(entryOf(queue[i].key).w);
    }

    function paint() {
      if (!alive) return;
      if (i >= queue.length) { finished(); return; }
      const item = queue[i];
      const x = entryOf(item.key);
      const phon = x.u && x.a ? [h('span', '英 ', h('i', `/${x.u}/`)), h('span', '美 ', h('i', `/${x.a}/`))] : (x.u ? [h('i', `/${x.u}/`)] : []);
      const card = h('div.card.studycard', { onclick: () => { if (!revealed) reveal(); } },
        h('div.sc-tags', h('span.goal-tag', item.tries ? '再看一遍' : item.fresh ? '新词' : '复习'),
          x.c ? h('span.muted', `${x.c} 本书收录`) : null),
        h('div.sc-word', h('b', x.w), h('button.icon-btn', { title: '朗读', onclick: (e) => { e.stopPropagation(); speak(x.w); } }, icon('speaker', 18))),
        phon.length ? h('div.sc-phon', phon) : null,
        !revealed ? h('p.hint', COARSE ? '先想想它的意思，再点一下显示释义' : '先想想它的意思，再按空格显示释义') : null,
        revealed ? h('div.answer',
          meaningLines(x),
          rootBlock(x),
          exampleOf(x, item.key),
          x.n ? h('div.sc-note', x.n) : null,
          h('button.btn.sm.ghost', { onclick: (e) => { e.stopPropagation(); lookup(x.w); } }, icon('search', 14), '查词典 / 保存到生词本')) : null);

      const grade = ([g, label, key]) => h('button.btn', { className: `btn${g === 'good' ? ' primary' : ''}`, disabled: busy, onclick: () => answer(g) },
        h('span', label), h('small', COARSE ? duration(preview[g]) : `${key} · ${duration(preview[g])}`));

      replace(root,
        h('div.sess-bar',
          h('button.icon-btn', { title: '结束本轮', onclick: () => { alive = false; exit(); } }, icon('back', 18)),
          h('span.sess-count', `${Math.min(i + 1, total)} / ${total}`),
          h('div.bar', h('i', { style: { width: `${(i / Math.max(1, total)) * 100}%` } })),
          h('button.icon-btn', { title: '撤销上一张', disabled: !history.length || busy, onclick: undo }, icon('refresh', 16))),
        card,
        h('div.actions.sess-actions', revealed ? GRADES.map(grade) : h('button.btn.primary', { onclick: reveal }, '显示释义')),
        panel);
    }

    function reveal() { if (revealed || busy) return; revealed = true; paint(); }

    /** the sentence the word was met in (its lesson), else the book's own example */
    function exampleOf(x, key) {
      const hit = loaded.sentence.get(key);
      if (hit && hit.text) return h('div.sc-ex', highlight(hit.text, x.w), h('span.sc-src', `《${hit.lesson.title}》`));
      return x.e ? h('div.sc-ex', highlight(x.e, x.w)) : null;
    }

    function lookup(word) {
      closeSheet();
      sheet = Lookup.create({ panel, text: word, sentences: [], allowKnown: false, closable: true, onChange: () => {}, onClear: () => { panel.hidden = true; } });
      sheet.choose(0, word.length);
      panel.hidden = false;
      panel.scrollIntoView({ block: 'nearest' });
    }

    async function answer(g) {
      if (busy || i >= queue.length) return;
      busy = true;
      const item = queue[i];
      const wasNew = item.fresh && item.tries === 0;
      const secs = (Date.now() - shownAt) / 1000;
      const r = await gloss.study.review(item.key, g, secs);
      if (!r.ok) { toast(r.error); busy = false; return; }
      tally.cards++;
      if (wasNew) tally.fresh++;
      if (g === 'again') tally.again++;
      if (g === 'known') tally.known++;
      let requeued = false;
      if (g === 'again' && item.tries < MAX_REPEAT) { queue.push({ key: item.key, tries: item.tries + 1, fresh: false }); total = queue.length; requeued = true; }
      history.push({ token: r.data.undo, requeued, g, wasNew });
      i += 1;
      busy = false;
      await show();
    }

    async function undo() {
      const last = history.pop();
      if (!last || busy) return;
      busy = true;
      await gloss.study.undo(last.token);
      if (last.requeued) { queue.pop(); total = queue.length; }
      i -= 1;
      tally.cards--; if (last.wasNew) tally.fresh--; if (last.g === 'again') tally.again--; if (last.g === 'known') tally.known--;
      busy = false;
      await show();
      toast('已撤销');
    }

    async function finished() {
      closeSheet();
      if (lesson) {
        const o = (await gloss.study.overview(1)).data;
        const ls = loaded.lessons;
        const nextL = ls[ls.indexOf(lesson) + 1];
        replace(root, h('div.done.sess-done',
          h('div.ring', icon('check', 26)),
          h('h2', '这篇学完了'),
          h('p', `《${lesson.title}》的 ${fixedKeys.length} 个词：新学 ${tally.fresh}，忘了 ${tally.again}，太简单 ${tally.known}`),
          h('p', `今天一共：新学 ${o.today.n} · 复习 ${o.today.r}${o.streak ? ` · 连续 ${o.streak} 天` : ''}`),
          nextL ? h('button.btn.primary', { onclick: () => { alive = false; exit(nextL.id); } }, `下一篇：${nextL.title}`) : null,
          h('button.btn', { style: { marginTop: '8px' }, onclick: () => { alive = false; exit(lesson.id); } }, '回到这篇课文'),
          h('p.muted', { style: { marginTop: '10px' } }, '学习记录已保存。今天晚些时候和明天，这几个词会按遗忘曲线再出现。')));
        return;
      }
      const [over, plan] = await Promise.all([gloss.study.overview(1), gloss.study.plan(bookKeys(book), { newLimit: limit, extra })]);
      const o = over.data; const p = plan.data;
      replace(root, h('div.done.sess-done',
        h('div.ring', icon('check', 26)),
        h('h2', '本轮完成'),
        h('p', `这一轮看了 ${tally.cards} 张：新学 ${tally.fresh}，忘了 ${tally.again}，太简单 ${tally.known}`),
        h('p', `今天一共：新学 ${o.today.n} · 复习 ${o.today.r}${o.today.t ? ` · ${minutes(o.today.t)}` : ''}${o.streak ? ` · 连续 ${o.streak} 天` : ''}`),
        p.fresh.length + p.due.length
          ? h('button.btn.primary', { onclick: () => restart(0) }, `继续（还有 ${p.due.length + p.fresh.length} 张）`)
          : (p.unseen ? h('button.btn.primary', { onclick: () => restart(10) }, '再学 10 个新词') : null),
        h('button.btn', { style: { marginTop: '8px' }, onclick: () => { alive = false; exit(); } }, '返回'),
        h('p.muted', { style: { marginTop: '10px' } }, '学习记录已保存。新学的词会在 20 分钟到 8 小时后再次出现。')));
    }

    /** go on in the same place: a fresh plan (extra new words if asked) */
    function restart(more) {
      extra += more;
      i = 0; revealed = false; busy = false;
      history.length = 0;
      Object.assign(tally, { cards: 0, again: 0, known: 0, fresh: 0 });
      init();
    }

    const onKey = (e) => {
      if (!alive || (sheet && document.activeElement && /INPUT|TEXTAREA/.test(document.activeElement.tagName))) return;
      if (i >= queue.length) return;
      if (!revealed && (e.code === 'Space' || e.key === 'Enter')) { e.preventDefault(); reveal(); return; }
      if (revealed) { const g = { 1: 'again', 2: 'hard', 3: 'good', 4: 'known' }[e.key]; if (g) answer(g); }
      if (e.key === 'z' || e.key === 'Z') undo();
    };
    window.addEventListener('keydown', onKey);
    init();
    return () => { alive = false; closeSheet(); window.removeEventListener('keydown', onKey); };
  }

  return {
    view,
    /** the 设置 page: import / replace the pack even before the 背词 tab exists */
    async settingsGroup() {
      const r = await gloss.study.pack();
      const have = r.ok && r.data ? r.data.meta : null;
      const ready = await syncReady();
      const group = h('section.group');
      replace(group,
        h('h2', '背词（个人词库）'),
        h('div.field', h('div.l', h('b', have ? have.name : '词库包'), h('span', have ? `${have.words} 个词 · ${have.books.length} 本书` : '还没有导入。导入你自己的词汇书词库后，导航栏会出现“背词”')),
          h('div.btns',
            downloadButton(ready, () => go('study')),
            h('button.btn.sm', { onclick: async () => { if (await importPack()) go('study'); } }, icon('plus', 14), have ? '导入新文件' : '导入词库包文件'))),
        h('p.note', ready
          ? '词库包是你自己的词汇书做成的文件。“下载”会从你的私有同步仓库取（电脑上 npm run pack:publish 上传，压缩后不到 1 MB）；下载下来的词库只保存在这台设备上，不在这个网站里。'
          : '词库包是你自己的词汇书做成的文件，只保存在这台设备上，不在这个网站里。把它放进私有同步仓库并在这里连接同步，就能一键下载。'),
        have ? null : importHelp());
      return group;
    },
    has: async () => { const r = await gloss.study.pack(); return !!(r.ok && r.data); },
  };
})();
