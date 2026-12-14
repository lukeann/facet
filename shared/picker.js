'use strict';
// Picking text out of a passage with a pointer or a finger, shared by the article reader and the 背词 lessons.
//   tap / click      -> that word
//   drag             -> a phrase (the range follows the pointer; the page scrolls when it is parked near an edge)
//   press and hold   -> the word, then (keep holding) its sentence, then its paragraph
//   Shift+click, Shift+arrows, and the range chips on the sheet adjust a pick afterwards.
// The gesture itself (timings, tolerances, what counts as a click) lives in core/pick.js, so it is unit-tested without a DOM;
// this file wires it to elements: highlighting, hints, the lookup sheet, keyboard.
//
// Picker.attach({ body, tokens, spanEls, text, sentences, panel, lookup, scroller, onPick, onClear }) -> controller
//   body      element that contains the word spans (gets the pointer listeners)
//   tokens    GlossText.tokenize(text); the word tokens, in order, are the spans: words[i] <-> spanEls[i]
//   panel     the element the lookup sheet renders into
//   lookup    extra options for Lookup.create (allowKnown, closable, onChange, showExamTag ...)
//   scroller  () => the element that scrolls the page (default #content)
//   onPick    (range, text) => boolean | undefined; return false to handle the pick yourself (no lookup sheet)
//   onClear   called when the sheet is closed
// The controller: { lookup, committed(), pick(a, b), clear(), destroy() }.

const Picker = (() => {
  const { h, toast } = ui;
  const P = GlossPick;

  const HINTS = {
    hold: '已选中 · 继续按住选整句 · 或拖动选词组',
    sentence: '整句 · 继续按住选整段',
    paragraph: '整段 · 松开查词',
    drag: '拖动选择，松开查词',
  };

  function attach(o) {
    const { body, tokens, spanEls, panel } = o;
    const scroller = o.scroller || (() => document.getElementById('content'));
    const words = P.wordsOf(tokens); // words[i] <-> spanEls[i]
    const pickCtx = { words, text: o.text, sentences: o.sentences };
    let committed = null; // {a,b}: the pick the sheet is showing
    let painted = null;   // {a,b}: what is highlighted right now (can lead `committed` in the middle of a gesture)

    function paintSel(next) {
      const prev = painted;
      painted = next;
      if (prev) for (let i = prev.a; i <= prev.b; i++) if (!next || i < next.a || i > next.b) spanEls[i].classList.remove('sel');
      if (next) for (let i = next.a; i <= next.b; i++) if (!prev || i < prev.a || i > prev.b) spanEls[i].classList.add('sel');
    }

    const lookup = Lookup.create({
      ...(o.lookup || {}),
      panel, text: o.text, sentences: o.sentences,
      onClear: () => { committed = null; paintSel(null); if (o.onClear) o.onClear(); },
      adjust: (kind) => adjustPick(kind),
    });

    function commitPick(r) {
      const prev = committed;
      committed = r;
      paintSel(r);
      const s = P.span(words, r.a, r.b);
      const cur = lookup.current();
      const handled = o.onPick ? o.onPick(r, o.text.slice(s.start, s.end)) === false : false;
      if (handled) { if (cur) lookup.clear(); committed = r; paintSel(r); return; }
      if (!(prev && cur && prev.a === r.a && prev.b === r.b)) lookup.choose(s.start, s.end); // the same pick again: keep what is on screen
      // keep the first picked word above the sheet
      const rect = spanEls[r.a].getBoundingClientRect();
      const box = scroller();
      if (rect.bottom > window.innerHeight * 0.5) box.scrollBy({ top: rect.bottom - window.innerHeight * 0.4, behavior: 'smooth' });
    }

    function adjustPick(kind) {
      if (!committed) return;
      let r;
      if (kind === 'sentence' || kind === 'paragraph') {
        const u = P.unitRange(kind, pickCtx, committed.a);
        if (u.clamped) toast(u.unit === 'word' ? '这一句太长，没法一次选中' : '段落太长，已选到整句');
        r = { a: u.a, b: u.b };
      } else r = P.adjust(words, committed, kind);
      if (r.a === committed.a && r.b === committed.b) { if (kind !== 'sentence' && kind !== 'paragraph') toast('不能再调了'); return; }
      commitPick(r);
    }

    // ---- the pointer gesture ----
    const hint = h('div.pick-hint', { hidden: true, role: 'status' });
    document.body.append(hint);
    let rects = null; // word boxes in the scroller's own coordinates (rebuilt when a gesture starts between words / a drag begins)
    let g = null;     // per-gesture scratch: anchor index, last pointer position, range, timers
    const local = (x, y) => { const c = scroller(), b = c.getBoundingClientRect(); return { x: x - b.left + c.scrollLeft, y: y - b.top + c.scrollTop }; };
    function buildRects() {
      const c = scroller(), b = c.getBoundingClientRect();
      rects = spanEls.map((el) => {
        const r = el.getBoundingClientRect();
        return { left: r.left - b.left + c.scrollLeft, right: r.right - b.left + c.scrollLeft, top: r.top - b.top + c.scrollTop, bottom: r.bottom - b.top + c.scrollTop };
      });
    }
    function showHint(text) {
      if (!g) return;
      hint.textContent = text;
      hint.hidden = false;
      const r = spanEls[g.anchor].getBoundingClientRect();
      const w = hint.offsetWidth;
      hint.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - w - 8))}px`;
      hint.style.top = `${r.top > 48 ? r.top - 38 : r.bottom + 8}px`;
    }
    function endGesture() {
      if (!g) return;
      clearInterval(g.scroller);
      spanEls[g.anchor].classList.remove('pressing', 'holding');
      body.classList.remove('picking');
      hint.hidden = true;
      document.removeEventListener('pointermove', onMove, true);
      document.removeEventListener('pointerup', onUp, true);
      document.removeEventListener('pointercancel', onCancelEvt, true);
      g = null;
    }
    function dragTo() {
      if (!g || !g.last) return;
      const p = local(g.last.x, g.last.y);
      const i = P.nearestIndex(rects, p.x, p.y);
      if (i < 0) return;
      g.range = P.dragRange(words, g.anchor, i, g.range);
      paintSel(g.range);
    }
    const gesture = P.createGesture({ on: {
      press: () => spanEls[g.anchor].classList.add('pressing'),
      hold: () => {
        spanEls[g.anchor].classList.remove('pressing');
        spanEls[g.anchor].classList.add('holding');
        g.range = { a: g.anchor, b: g.anchor };
        paintSel(g.range);
        showHint(HINTS.hold);
        if (navigator.vibrate) navigator.vibrate(12);
      },
      unit: ({ unit }) => {
        const r = P.unitRange(unit, pickCtx, g.anchor);
        g.range = { a: r.a, b: r.b };
        paintSel(g.range);
        showHint(r.clamped ? (r.unit === 'word' ? '这一句太长，只选中了单词' : '段落太长，已选整句') : HINTS[r.unit]);
        if (navigator.vibrate) navigator.vibrate(12);
      },
      dragStart: () => {
        spanEls[g.anchor].classList.remove('pressing');
        if (!rects) buildRects();
        body.classList.add('picking');
        g.range = { a: g.anchor, b: g.anchor };
        paintSel(g.range);
        showHint(HINTS.drag);
        g.scroller = setInterval(() => { // scroll while the pointer is parked near the top / bottom edge of the page
          const box = scroller().getBoundingClientRect();
          const bottom = panel.hidden ? box.bottom : panel.getBoundingClientRect().top;
          const y = g.last.y;
          const speed = y < box.top + 36 ? -(box.top + 36 - y) : y > bottom - 36 ? y - (bottom - 36) : 0;
          if (speed) { scroller().scrollBy({ top: Math.max(-24, Math.min(24, speed / 2)) }); dragTo(); }
        }, 16);
      },
      drag: () => dragTo(),
      commit: ({ mode }) => {
        const r = mode === 'click' ? { a: g.anchor, b: g.anchor } : g.range || { a: g.anchor, b: g.anchor };
        if (g.extend && committed) commitPick({ a: Math.min(committed.a, r.a), b: Math.max(committed.b, r.b) });
        else commitPick(r);
      },
      cancel: () => paintSel(committed),
    } });
    const onMove = (e) => {
      if (!g || e.pointerId !== g.pointerId) return;
      g.last = { x: e.clientX, y: e.clientY };
      gesture.move(g.last);
    };
    const onUp = (e) => {
      if (!g || e.pointerId !== g.pointerId) return;
      gesture.up();
      endGesture();
    };
    const onCancelEvt = (e) => {
      if (!g || e.pointerId !== g.pointerId) return;
      gesture.cancel('pointercancel');
      endGesture();
    };
    body.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !e.isPrimary || e.ctrlKey || e.metaKey || e.altKey || !e.target.closest) return;
      let anchor = spanEls.indexOf(e.target.closest('.w'));
      if (anchor < 0) { // pressed between words: use the nearest word on that line, but not blank space far from any text
        if (!e.target.closest('p')) return;
        buildRects();
        const p = local(e.clientX, e.clientY);
        anchor = P.nearestIndex(rects, p.x, p.y);
        if (anchor < 0) return;
        const r = rects[anchor];
        if (Math.abs(p.y - (r.top + r.bottom) / 2) > 30) return;
      } else rects = null;
      if (gesture.phase !== 'idle') { gesture.cancel('restart'); endGesture(); }
      g = { anchor, pointerId: e.pointerId, last: { x: e.clientX, y: e.clientY }, range: null, extend: e.shiftKey };
      document.addEventListener('pointermove', onMove, true);
      document.addEventListener('pointerup', onUp, true);
      document.addEventListener('pointercancel', onCancelEvt, true);
      gesture.down({ x: e.clientX, y: e.clientY, type: e.pointerType || 'mouse' });
    });
    // while holding / dragging a finger the page must not scroll, and a long press must not open the context menu
    body.addEventListener('touchmove', (e) => { if (gesture.phase === 'hold' || gesture.phase === 'drag') e.preventDefault(); }, { passive: false });
    body.addEventListener('contextmenu', (e) => { if (gesture.phase !== 'idle' || e.pointerType === 'touch') e.preventDefault(); });
    const onBlur = () => { if (g) { gesture.cancel('blur'); endGesture(); } };
    window.addEventListener('blur', onBlur);

    const onKey = (e) => {
      if (e.target.closest && e.target.closest('input, textarea, select, button, a')) return;
      if (e.key === 'Escape') {
        if (gesture.phase !== 'idle') { gesture.cancel('esc'); endGesture(); } else lookup.clear();
      } else if (e.key === 'Enter') { if (!e.repeat) lookup.saveCurrent(); }
      else if (e.shiftKey && committed && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
        e.preventDefault();
        adjustPick(e.altKey ? (e.key === 'ArrowLeft' ? 'left+' : 'left-') : (e.key === 'ArrowRight' ? 'right+' : 'right-'));
      }
    };
    window.addEventListener('keydown', onKey);

    return {
      lookup,
      committed: () => committed,
      /** pick words a..b (indexes into the word list) from code, e.g. after a tap on a listed word */
      pick: (a, b = a) => commitPick({ a, b }),
      clear: () => lookup.clear(),
      destroy() {
        window.removeEventListener('keydown', onKey);
        window.removeEventListener('blur', onBlur);
        if (g) { gesture.cancel('leave'); endGesture(); }
        hint.remove();
        lookup.destroy();
      },
    };
  }

  return { attach, HINTS };
})();
