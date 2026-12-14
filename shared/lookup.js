'use strict';
// Word / phrase lookup panel shared by the translation popup, the article reader, the 背词 lessons and the web app.
// Given a selection (start/end offsets into `text`), it shows the translation, dictionary entry and the
// sentence the word came from, and lets the user save it (with that sentence as context) or mark it as known.
// A selection can be a word, a phrase, a sentence or a whole paragraph; long ones are translated and saved as they are.
// All text goes through text nodes (ui.h), never innerHTML.

const Lookup = (() => {
  const { h, replace, icon, highlight, speak, toast } = ui;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const FETCH_DELAY = 120;
  const KIND_LABEL = { phrase: '词组', sentence: '句子', paragraph: '段落' };
  const wordCount = (t) => (t.match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g) || []).length;
  const clip = (t, n = 70) => { const one = t.replace(/\s+/g, ' ').trim(); return one.length > n ? `${one.slice(0, n)}…` : one; };
  const plain = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

  /**
   * @param {object} o
   * @param {HTMLElement} o.panel            element the panel renders into (hidden while nothing is selected)
   * @param {string} o.text                  the full text the offsets refer to
   * @param {{text:string,start:number,end:number}[]} o.sentences
   * @param {() => Promise<{ok:boolean,data?:{text:string}}>} [o.fullTranslation]  reused when the sentence is the whole text
   * @param {string} [o.articleId]           stored with the saved context so the word links back to its article
   * @param {boolean} [o.allowKnown]         show "I know this word"
   * @param {boolean} [o.closable]           show a close button
   * @param {boolean} [o.showExamTag]        tag words that are on an exam-preparation word list (the IELTS goal)
   * @param {() => void} [o.onChange]        called after a word is saved / removed / marked known
   * @param {() => void} [o.onClear]
   * @param {(articleId: string) => void} [o.onOpenArticle]  makes "seen before in <article>" a link
   * @param {(kind: string) => void} [o.adjust]  when given, the panel shows range controls and calls this with
   *                                         'left+' | 'left-' | 'right-' | 'right+' | 'sentence' | 'paragraph'
   * @param {number} [o.fetchDelay]          ms to wait before translating a new pick (so hopping between words
   *                                         does not spend a request per word); default FETCH_DELAY
   */
  function create(o) {
    let sel = null;
    let alive = true;

    // article id -> title, for "seen before in <article>" links (fetched once, on first use)
    let titles = null;
    const getTitles = async () => {
      if (!titles) titles = new Map((await gloss.article.list()).map((a) => [a.id, a.title]));
      return titles;
    };

    const current = () => sel;
    function clear() {
      if (sel && sel.timer) clearTimeout(sel.timer);
      sel = null;
      render();
      if (o.onClear) o.onClear();
    }

    function choose(start, end) {
      if (sel && sel.timer) clearTimeout(sel.timer);
      const text = o.text.slice(start, end);
      const found = o.sentences.find((x) => start >= x.start && start < x.end);
      const sentence = (found || { text: o.text }).text;
      const single = !/\s/.test(text);
      // A pick that runs on past the end of its first sentence has no single "context sentence"; a pick that
      // is the whole sentence needs none.
      const crosses = !!found && end > found.end + 1;
      const same = sentence.trim().toLowerCase() === text.trim().toLowerCase() || (plain(text) !== '' && plain(sentence) === plain(text));
      const kind = GlossPick.kindOf(text) === 'sentence' && crosses ? 'paragraph' : GlossPick.kindOf(text);
      const mine = {
        text, start, end, sentence, single, kind,
        hasContext: !crosses && !same && kind !== 'paragraph',
        translation: undefined, dict: single ? undefined : null, ctxTranslation: undefined, saved: null, dom: null,
      };
      sel = mine;
      let settle;
      mine.settled = new Promise((r) => { settle = r; }); // resolves once translation, dictionary and context translation have all answered
      render();
      const refresh = () => {
        if (mine.translation !== undefined && mine.dict !== undefined && mine.ctxTranslation !== undefined) settle();
        if (alive && sel === mine) render();
      };

      if (!mine.hasContext) mine.ctxTranslation = null;
      mine.timer = setTimeout(() => { // wait out a quick succession of picks before spending requests
        if (!alive || sel !== mine) return;
        gloss.translate(text).then((r) => { mine.translation = r.ok ? r.data.text : null; mine.tError = r.ok ? '' : r.error; refresh(); });
        if (single) mine.dictPromise = gloss.lookup(text).then((r) => { mine.dict = r.ok ? r.data : null; refresh(); });
        if (mine.hasContext) {
          const full = sentence.trim() === o.text.trim() && o.fullTranslation;
          mine.ctxPromise = (full ? o.fullTranslation() : gloss.translate(sentence)).then((r) => {
            mine.ctxTranslation = r.ok ? r.data.text : null; refresh();
          });
        }
      }, o.fetchDelay == null ? FETCH_DELAY : o.fetchDelay);

      // Have I met this word before? Show the other sentences it was saved from.
      gloss.vocab.find(text).then(async (entry) => {
        mine.existing = entry || null;
        mine.seen = [];
        if (entry) {
          const t = await getTitles();
          mine.seen = (entry.contexts || []).filter((c) => c.sentence !== sentence).slice(0, 3)
            .map((c) => ({ ...c, title: c.articleId ? t.get(c.articleId) : null }));
          mine.exact = entry.key === GlossText.normalizeKey(text);
          mine.alreadyHere = mine.exact && entry.contexts.some((c) => c.sentence === sentence);
        }
        if (alive && sel === mine) render();
      }).catch(() => {});
      return mine;
    }

    function render() {
      o.panel.hidden = !sel;
      if (!sel) { if (o.panel.firstChild) replace(o.panel); return; }
      const s = sel;

      // The frame (head, body, range chips, footer) is built once per pick and then updated IN PLACE. A button that is
      // detached from the page between mouse-down and mouse-up never receives its click, even if an identical one is
      // put back, and answers from the network arrive at any moment, including mid-click.
      if (!s.dom) {
        const phon = h('span.p-phon', { hidden: true });
        const tag = h('span.exam-tag', { hidden: true });
        const head = h('div.p-head',
          h('span', { className: `p-word${s.kind === 'word' || s.kind === 'phrase' ? '' : ' long'}`, title: s.kind === 'word' ? '' : s.text }, clip(s.text)),
          KIND_LABEL[s.kind] && h('span.p-kind', `${KIND_LABEL[s.kind]} · ${wordCount(s.text)} 词`),
          phon, tag,
          h('button.icon-btn', { title: '朗读', onclick: () => speak(s.text) }, icon('speaker', 16)),
          o.closable && h('span.spacer'),
          o.closable && h('button.icon-btn', { title: '关闭', onclick: clear }, icon('x', 16)));
        s.dom = { head, phon, tag, main: h('div.p-main'), adjust: o.adjust ? adjustBar(s) : null, foot: h('div.foot'), footKey: null };
        replace(o.panel, head, s.dom.main, s.dom.adjust, s.dom.foot);
      }
      const dom = s.dom;
      const phonetic = (s.dict && s.dict.phonetic) || '';
      dom.phon.textContent = phonetic;
      dom.phon.hidden = !phonetic;

      // IELTS preparation: say when the word is on one of the two exam-preparation lists
      const listed = o.showExamTag && s.single && typeof GlossWordlists !== 'undefined' ? GlossWordlists.lookup(s.text) : null;
      dom.tag.hidden = !listed;
      if (listed) {
        dom.tag.textContent = listed.list === 'nawl' ? '学术词' : '高频词';
        dom.tag.title = `雅思备考词表 ${listed.list === 'nawl' ? 'NAWL 学术词汇' : 'NGSL 通用高频词'}，原形 ${listed.head}，使用频率第 ${listed.rank} 位`;
      }

      const trans = s.translation === undefined ? h('div.skeletons', h('i.skeleton'))
        : s.translation === null ? h('div.err', s.tError || '翻译失败')
          : h('div.p-trans', s.translation);

      let defs = null;
      if (s.single && s.dict === undefined) defs = h('div.skeletons', { style: { marginTop: '8px' } }, h('i.skeleton'));
      else if (s.dict && s.dict.meanings.length) {
        defs = h('ul.defs', s.dict.meanings.map((m) => h('li', h('span.pos', m.pos), m.definition)));
      }

      let ctx = null;
      if (s.hasContext) {
        ctx = h('div.ctx',
          h('div.ctx-label', '语境'),
          h('div.ctx-s', highlight(s.sentence, s.text)),
          s.ctxTranslation === undefined ? h('div.skeletons', { style: { marginTop: '6px' } }, h('i.skeleton'))
            : s.ctxTranslation ? h('div.ctx-t', s.ctxTranslation) : null);
      }
      let seen = null;
      if (s.seen && s.seen.length) {
        seen = h('div.seen',
          h('div.ctx-label', `你之前见过它（共 ${s.existing.contexts.length} 处）`),
          s.seen.map((c) => h('div.seen-item',
            h('div.ctx-s', highlight(c.sentence, s.existing.text)),
            c.translation && h('div.ctx-t', c.translation),
            c.title && (o.onOpenArticle
              ? h('a.src', { onclick: () => o.onOpenArticle(c.articleId) }, `来自《${c.title}》`)
              : h('span.muted', `来自《${c.title}》`)))));
      }
      replace(dom.main, trans, defs, ctx, seen);

      // the footer is rebuilt only when what it shows changes, so a click on its button is never lost to a re-render
      const footKey = `${s.saving ? 1 : 0}${s.known ? 1 : 0}${s.saved ? (s.saved.created ? 2 : 3) : 0}${s.alreadyHere ? 1 : 0}${s.existing ? 1 : 0}${s.exact && s.hasContext ? 1 : 0}`;
      if (dom.footKey !== footKey) {
        dom.footKey = footKey;
        replace(dom.foot, ...Array.from(footer(s).childNodes));
      }
    }

    /** Widen / narrow the pick without redoing the gesture. */
    function adjustBar(s) {
      const chip = (label, kind, title) => h('button.chip-btn', { title, onclick: () => o.adjust(kind) }, label);
      return h('div.adjust', { role: 'group', 'aria-label': '调整选中范围' },
        h('span.adj-label', '范围'),
        chip('‹ +', 'left+', '向左多选一个词'), chip('‹ −', 'left-', '左边少选一个词'),
        chip('− ›', 'right-', '右边少选一个词'), chip('+ ›', 'right+', '向右多选一个词'),
        s.kind !== 'sentence' ? chip('整句', 'sentence', '选中整个句子') : null,
        s.kind !== 'paragraph' ? chip('整段', 'paragraph', '选中整个段落') : null);
    }

    function footer(s) {
      if (s.saving) return h('div.foot', h('span.spacer'), h('button.btn.primary', { disabled: true }, '保存中…'));
      if (s.known) return h('div.foot', h('span.state', icon('check', 16), '已标记为认识'), h('span.spacer'));
      if (s.saved) {
        const { created, id } = s.saved;
        return h('div.foot',
          h('span.state', icon('check', 16), created ? '已保存到生词本' : '已在生词本中，已补充语境'),
          created
            ? h('button.btn.ghost.sm', { onclick: async () => { await gloss.vocab.remove(id); s.saved = null; render(); if (o.onChange) o.onChange(); } }, '撤销')
            : (o.onOpenLibrary ? h('button.btn.ghost.sm', { onclick: o.onOpenLibrary }, '查看') : null));
      }
      // Already in the word list and this very sentence is saved: nothing left to do.
      if (s.alreadyHere) return h('div.foot', h('span.state', icon('check', 16), '已在生词本中'), h('span.spacer'));
      return h('div.foot',
        o.allowKnown && s.single && !s.existing ? h('button.btn.ghost.sm', { title: '不用学，以后不再标记它', onclick: () => markKnown(s) }, '我认识') : null,
        h('span.spacer'),
        h('button.btn.primary', { onclick: () => save(s) }, s.exact && s.hasContext ? '补充这条语境' : '保存到生词本'));
    }

    async function markKnown(s) {
      const r = await gloss.vocab.markKnown([s.text]);
      if (!r.ok) { toast(r.error); return; }
      s.known = true;
      if (alive && sel === s) render();
      if (o.onChange) o.onChange();
    }

    async function save(s) {
      if (sel !== s || s.saving || s.saved) return;
      s.saving = true; render();
      // Saving never waits for the network to be fast: give the translation / dictionary / context translation up to
      // 2.5 s to arrive so they are saved too, then save what there is (a later save of the same word fills the rest in).
      await Promise.race([s.settled, sleep(2500)]);
      const r = await gloss.vocab.save({
        text: s.text,
        translation: s.translation || '',
        phonetic: (s.dict && s.dict.phonetic) || '',
        meanings: (s.dict && s.dict.meanings) || [],
        context: s.hasContext ? { sentence: s.sentence, translation: s.ctxTranslation || '', articleId: o.articleId } : undefined,
      });
      s.saving = false;
      if (r.ok) s.saved = { id: r.data.entry.id, created: r.data.created };
      else toast(r.error);
      if (alive && sel === s) render();
      if (r.ok && o.onChange) o.onChange();
    }

    return {
      choose, clear, current,
      /** Enter-key shortcut: save the current selection if it can be saved. */
      saveCurrent() { if (sel && !sel.saved && !sel.known && !sel.saving && !sel.alreadyHere) save(sel); },
      destroy() { alive = false; if (sel && sel.timer) clearTimeout(sel.timer); },
    };
  }

  /**
   * Turn a mouseup (or the current text selection) over word spans into [start, end) offsets,
   * snapped to whole words. Returns null when nothing word-like was picked.
   */
  function offsetsFromEvent(e, spans) {
    let first = null, last = null;
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed && selection.rangeCount) {
      const range = selection.getRangeAt(0);
      for (const sp of spans) if (range.intersectsNode(sp)) { first = first || sp; last = sp; }
    } else {
      const sp = e.target.closest && e.target.closest('.w');
      if (sp) first = last = sp;
    }
    if (!first) return null;
    if (selection) selection.removeAllRanges();
    return { start: Number(first.dataset.s), end: Number(last.dataset.e) };
  }

  return { create, offsetsFromEvent };
})();
