'use strict';
// Review screen. Three kinds of card, chosen per word (see core/quiz.js pickMode):
//   recognize  see the word in its sentence, recall the meaning, grade yourself          (看字识义)
//   dictation  hear the word, type its spelling                                          (听音拼写)
//   cloze      read the sentence it came from with the word blanked out, type the word   (语境拼写)
// Loaded before app.js; app.js calls Review.view(env) and uses its globals go / refreshMeta / settings / stats / COARSE.
// env: { queue: due words, scopeBar: element | null (the IELTS scope switch), mode: saved card type, emptyView: () => element, setTeardown }

const Review = (() => {
  const { h, replace, icon, highlight, speak, duration, toast } = ui;
  const Q = GlossQuiz;
  const MODE_LABELS = { mixed: '混合', recognize: '看字识义', dictation: '听音拼写', cloze: '语境拼写' };
  const GRADE_LABELS = { good: '记得', hard: '模糊', again: '忘了' };
  /** Ignore "next" keypresses this soon after an answer appears, so a double Enter does not skip the feedback. */
  const NEXT_GUARD_MS = 350;

  function view({ queue, scopeBar, mode: saved, emptyView, setTeardown }) {
    const root = h('div.review');
    if (!queue.length) { replace(root, scopeBar, emptyView()); return root; }

    let total = queue.length;
    const tally = { good: 0, hard: 0, again: 0 };
    let mode = Q.MODES.includes(saved) ? saved : 'mixed';
    let canSpeak = true; // turns false when the system has no English voice
    let i = 0;
    let c = null;        // the card on screen

    function open(index) {
      const w = queue[index];
      let type = Q.pickMode(w, mode, { canSpeak });
      let cz = type === 'cloze' ? Q.cloze(w) : null;
      if (type === 'cloze' && !cz) type = Q.pickMode(w, 'dictation', { canSpeak });
      c = { w, type, cz, phase: 'ask', revealed: false, wrong: 0, hints: 0, typed: '', note: '', spoken: false, grade: null, correct: false, resultAt: 0, shake: false };
    }
    open(0);

    const answerOf = () => (c.type === 'cloze' ? c.cz.surface : c.w.text);

    // ---- painting --------------------------------------------------------------------------------
    function modeTabs() {
      return h('div.tabs.mode-tabs', { role: 'tablist' }, Q.MODES.map((m) => h('button', {
        className: m === mode ? 'on' : '', role: 'tab', 'aria-selected': m === mode ? 'true' : 'false', title: m === 'mixed' ? '按复习次数轮换三种题型' : '',
        onclick: () => setMode(m),
      }, MODE_LABELS[m])));
    }
    function setMode(m) {
      if (m === mode) return;
      mode = m;
      settings.reviewMode = m;
      gloss.settings.set({ reviewMode: m });
      if (c.phase === 'ask' && c.wrong === 0 && c.hints === 0 && !c.revealed) open(i); // re-pick, unless already in progress
      paint();
    }

    function paint() {
      if (i >= total) return paintDone();
      const progress = h('div.progress', h('span', `${i + 1} / ${total}`), h('div.bar', h('i', { style: { width: `${(i / total) * 100}%` } })));
      const [body, actions] = c.type === 'recognize' ? recognizeCard() : spellCard();
      replace(root, scopeBar, modeTabs(), progress, body, actions);
      if (c.type !== 'recognize' && c.phase === 'ask') {
        focusInput();
        if (c.type === 'dictation' && !c.spoken) { c.spoken = true; const mine = c; setTimeout(() => autoplay(mine), 150); }
      }
    }
    function focusInput() {
      const el = root.querySelector('input.spell, input.blank');
      if (!el || !el.isConnected) return;
      el.focus({ preventScroll: true });
      el.setSelectionRange(el.value.length, el.value.length);
      if (c.shake) { el.classList.add('shake'); c.shake = false; el.select(); }
    }

    function paintDone() {
      const nextEl = h('p');
      const parts = ['good', 'hard', 'again'].filter((g) => tally[g]).map((g) => `${GRADE_LABELS[g]} ${tally[g]}`);
      replace(root, scopeBar, h('div.done',
        h('div.ring', icon('check', 26)), h('h2', '本轮完成'),
        h('p', `复习了 ${new Set(queue.map((q) => q.id)).size} 个词${parts.length ? ` · ${parts.join(' · ')}` : ''}`), nextEl,
        h('div', { style: { display: 'flex', gap: '8px', marginTop: '12px' } },
          h('button.btn.primary', { onclick: () => go('vocab') }, '返回生词本')),
        rhythmNote()));
      refreshMeta().then(() => { nextEl.textContent = nextDueText(); });
    }

    // ---- recognise (unchanged behaviour) ---------------------------------------------------------------
    function recognizeCard() {
      const w = c.w, ctx = w.contexts[0];
      const card = h('div.card',
        h('div.prompt', ctx ? highlight(ctx.sentence, w.text) : h('b', w.text)),
        !c.revealed && h('p.hint', COARSE ? '回忆这个词的意思，再点下面的按钮显示答案' : '回忆这个词的意思，然后按空格显示答案'));
      if (c.revealed) card.append(answerBlock(w, ctx));
      const grade = (g, label, key) => h('button.btn', { className: `btn${g === 'good' ? ' primary' : ''}`, onclick: () => gradeRecognize(g) },
        h('span', label), h('small', COARSE ? duration(w.preview[g]) : `${key} · ${duration(w.preview[g])}`));
      return [card, h('div.actions', c.revealed
        ? [grade('again', '忘了', '1'), grade('hard', '模糊', '2'), grade('good', '记得', '3')]
        : h('button.btn.primary', { onclick: reveal }, '显示答案'))];
    }
    function answerBlock(w, ctx) {
      const def = (w.meanings || [])[0];
      return h('div.answer',
        h('div.w', h('b', w.text), w.phonetic && h('span.muted', w.phonetic),
          h('button.icon-btn', { title: '朗读', onclick: () => speak(w.text) }, icon('speaker', 16))),
        h('div.tr', w.translation || '（没有保存释义）'),
        def && h('div.df', `${def.pos ? `${def.pos}. ` : ''}${def.definition}`),
        ctx && ctx.translation && h('div.ct', ctx.translation));
    }
    /** A forgotten word comes back before the session ends (it is due again in 10 minutes anyway). */
    function requeue(g, r, w) {
      if (g === 'again' && r.data) { queue.push({ ...w, ...r.data }); total = queue.length; }
    }
    function reveal() { if (c.revealed) return; c.revealed = true; paint(); }
    let busy = false;
    async function gradeRecognize(g) {
      if (busy) return;
      busy = true;
      const r = await gloss.vocab.review(c.w.id, g);
      if (!r.ok) toast(r.error);
      else requeue(g, r, c.w);
      tally[g]++;
      busy = false;
      next();
    }

    // ---- spelling cards -------------------------------------------------------------------------------------
    function makeInput(cls, placeholder) {
      const el = h('input', {
        className: cls, type: 'text', value: c.typed, placeholder, spellcheck: false, autocomplete: 'off', autocapitalize: 'off', 'aria-label': '拼写答案',
      });
      el.setAttribute('autocorrect', 'off');
      el.addEventListener('input', () => { c.typed = el.value; if (c.note) { c.note = ''; const n = root.querySelector('.note-line'); if (n) n.textContent = ''; } });
      return el;
    }

    function spellCard() {
      const w = c.w, ans = answerOf();
      const asking = c.phase === 'ask';
      let prompt;
      if (c.type === 'dictation') {
        const n = w.text.split(/\s+/).length;
        prompt = h('div.listen',
          h('button.big-speaker', { title: '重听', 'aria-label': '重听发音', onclick: () => speak(w.text) }, icon('speaker', 28)),
          h('p.listen-tip', n > 1 ? `听发音，拼写这个词组（${n} 个词）` : '听发音，拼写你听到的单词'));
      } else {
        const input = asking ? makeInput('blank') : null;
        if (input) input.style.width = `${Math.max(5, ans.length + 2)}ch`;
        prompt = h('div.prompt.cloze', c.cz.before,
          asking ? input : h('mark', { className: c.correct ? 'right' : 'wrong' }, ans), c.cz.after);
      }

      const card = h('div.card.spell', prompt);
      if (c.type === 'cloze' && c.cz.translation) card.append(h('div.ct.cloze-t', c.cz.translation));
      if (asking) {
        if (c.type === 'dictation') card.append(makeInput('spell', '输入拼写…'));
        if (c.hints > 0) {
          card.append(h('div.hintline', Q.mask(ans, c.hints)), w.translation ? h('div.meaning', `释义：${w.translation}`) : null);
        }
        card.append(h('div.note-line', { 'aria-live': 'polite' }, c.note));
      } else {
        card.append(resultBlock(ans));
      }

      let actions;
      if (asking) {
        actions = h('div.actions',
          h('button.btn.ghost', { onclick: giveUp }, '不会'),
          h('button.btn', { onclick: hint, disabled: c.hints >= ans.replace(/[^A-Za-z0-9]/g, '').length - 1 }, '提示'),
          c.type === 'dictation' ? h('button.btn.inline', { onclick: () => speak(c.w.text) }, icon('speaker', 15), '重听') : null,
          h('button.btn.primary', { onclick: submit }, '提交'));
      } else {
        actions = h('div.actions', h('button.btn.primary', { onclick: next }, h('span', '下一个'), h('small', 'Enter')));
      }
      return [card, actions];
    }

    function resultBlock(ans) {
      const w = c.w;
      const wrap = h('div.answer.result');
      const speakBtn = h('button.icon-btn', { title: '朗读', onclick: () => speak(w.text) }, icon('speaker', 16));
      if (c.correct) {
        wrap.append(h('div.banner.ok', icon('check', 18), c.wrong || c.hints ? '拼对了（用了提示或重试）' : '拼对了'),
          h('div.w', h('b', w.text), w.phonetic && h('span.muted', w.phonetic), speakBtn));
      } else {
        const d = Q.diff(c.typed, ans);
        const letters = (cells) => h('span.letters', cells.map((x) => h('span', { className: x.ok ? '' : 'bad' }, x.ch)));
        wrap.append(h('div.banner.bad', '正确拼写是'),
          h('div.spelled', h('b', ans), w.phonetic && h('span.muted', w.phonetic), speakBtn));
        if (c.typed.trim()) wrap.append(h('div.diffrow', h('span.muted', '你写的 '), letters(d.typed), h('span.muted', '  →  '), letters(d.answer)));
      }
      wrap.append(h('div.tr', w.translation || '（没有保存释义）'));
      const def = (w.meanings || [])[0];
      if (def) wrap.append(h('div.df', `${def.pos ? `${def.pos}. ` : ''}${def.definition}`));
      if (c.type === 'dictation' && w.contexts[0]) wrap.append(h('div.ct', highlight(w.contexts[0].sentence, w.text)));
      wrap.append(h('div.gradeline', `已记为「${GRADE_LABELS[c.grade]}」· 下次复习 ${duration(w.preview[c.grade])}后`));
      return wrap;
    }

    function submit() {
      if (c.phase !== 'ask') return;
      const ans = answerOf();
      const r = Q.check(c.typed, [ans]);
      if (r.status === 'empty') { c.note = '先输入你的拼写'; c.shake = true; paint(); return; }
      if (r.status === 'correct') { finish(true); return; }
      c.wrong++;
      if (c.wrong >= Q.MAX_WRONG) { finish(false); return; }
      const lemma = c.type === 'cloze' && Q.normalize(c.typed) === Q.normalize(c.w.text);
      c.note = lemma ? '句子里要用变化后的形式，再想想' : r.status === 'close' ? '差一点点——检查一下字母，再试一次' : '不对，再试一次';
      c.shake = true;
      paint();
    }
    function hint() {
      if (c.phase !== 'ask') return;
      const letters = answerOf().replace(/[^A-Za-z0-9]/g, '').length;
      if (c.hints < letters - 1) c.hints++;
      c.note = '';
      paint();
    }
    function giveUp() { if (c.phase === 'ask') finish(false, true); }

    function finish(correct, gaveUp = false) {
      c.phase = 'result';
      c.correct = correct;
      c.grade = Q.grade({ correct, wrong: c.wrong, hints: c.hints, gaveUp });
      c.resultAt = performance.now();
      tally[c.grade]++;
      const { w, grade } = c;
      gloss.vocab.review(w.id, grade).then((r) => { if (!r.ok) toast(r.error); else requeue(grade, r, w); });
      paint();
    }

    async function autoplay(card) {
      const ok = await speak(card.w.text);
      if (ok || c !== card || card.phase !== 'ask' || card.type !== 'dictation') return;
      canSpeak = false; // no English voice: switch this card (and the rest of the session) to something that works silently
      const fallback = Q.pickMode(card.w, mode === 'dictation' ? 'cloze' : mode, { canSpeak });
      card.type = fallback;
      card.cz = fallback === 'cloze' ? Q.cloze(card.w) : null;
      if (fallback === 'cloze' && !card.cz) card.type = 'recognize';
      card.note = '没有可用的英文语音，这张卡改为不需要发音的题型';
      paint();
    }

    function next() {
      if (busy) return;
      i += 1;
      if (i < total) open(i);
      paint();
    }

    // ---- keyboard ------------------------------------------------------------------------------------------------
    const onKey = (e) => {
      if (i >= total || e.isComposing || e.keyCode === 229) return; // 229 / isComposing: an IME is still choosing characters
      const inButton = e.target.closest && e.target.closest('button');
      if (c.type === 'recognize') {
        if (inButton) return;
        if (!c.revealed && (e.code === 'Space' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); reveal(); }
        else if (c.revealed) {
          const g = { 1: 'again', 2: 'hard', 3: 'good' }[e.key];
          if (g && !e.repeat) gradeRecognize(g);
        }
      } else if (c.phase === 'ask') {
        if (e.key === 'Enter' && !e.repeat && !inButton) { e.preventDefault(); submit(); }
      } else if ((e.key === 'Enter' || e.code === 'Space') && !e.repeat && !inButton && performance.now() - c.resultAt > NEXT_GUARD_MS) {
        e.preventDefault();
        next();
      }
    };
    window.addEventListener('keydown', onKey);
    setTeardown(() => window.removeEventListener('keydown', onKey));
    paint();
    // the first paint happens before app.js has put `root` on the page, where focus() does nothing: try again once it is there
    setTimeout(focusInput, 0);
    setTimeout(focusInput, 150);
    return root;
  }

  return { view };
})();
