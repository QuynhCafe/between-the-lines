(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const closed = $('closed'), reader = $('reader'), book = $('book'), position = $('position');
  const previous = $('prev'), next = $('next'), spread = $('spread'), sound = $('sound'), columnsBtn = $('columns');
  const wide = matchMedia('(min-width: 721px)');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let mode = wide.matches ? 'spread' : 'single';
  let columns = 1;
  let manuallySet = false, open = false, active = 1;
  let audioEnabled = true, context, buffer;
  try { audioEnabled = localStorage.getItem('btl-prototype-paper') !== 'off'; } catch (_) {}

  // Năm vị trí tranh cho cả tập, không đặt ở mỗi đầu chương.
  // Mẫu chỉ có năm bài nên ba vị trí rơi vào mẫu; hai vị trí còn lại nằm ngoài mẫu.
  // Đổi danh sách này để thử cách rải khác.
  const plateTotal = 5;
  const plates = [
    { after: 'title', n: 1 },
    { before: 'Tuyệt Giao', n: 3 },
    { before: 'Đốm Sáng Vô Hình', n: 4 }
  ];
  const plateAfterTitle = plates.find(p => p.after === 'title');
  const plateBefore = new Map(plates.filter(p => p.before).map(p => [p.before, p]));
  const chapterNumerals = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX'];

  // Cỡ chữ cố định: không bao giờ thu nhỏ chữ để nhồi cho vừa trang.
  // Trang thơ chỉ được cắt ở ranh giới khổ thơ, không cắt giữa khổ.
  const geom = { pageH: 600, padTop: 27, padBottom: 35, innerW: 310, colGap: 24, titleFirst: 60, titleCont: 34, lineH: 32 };

  function probeLeaf() {
    const el = document.createElement('article');
    el.className = 'leaf measuring';
    el.setAttribute('aria-hidden', 'true');
    el.style.cssText = 'position:absolute;left:0;top:0;visibility:hidden;pointer-events:none;z-index:-1';
    el.innerHTML = '<p class="eyebrow">Chương IV</p><h2 class="poemtitle">Đốm Sáng Vô Hình</h2>' +
      '<div class="words"><p class="stanza">Một dòng chữ để đo nhịp đọc</p></div>';
    return el;
  }
  function boxHeight(el) {
    const c = getComputedStyle(el);
    return el.getBoundingClientRect().height + (parseFloat(c.marginTop) || 0) + (parseFloat(c.marginBottom) || 0);
  }
  function measure() {
    if (!open) return;
    const probe = probeLeaf();
    book.append(probe);
    const cs = getComputedStyle(probe);
    geom.padTop = parseFloat(cs.paddingTop) || 0;
    geom.padBottom = parseFloat(cs.paddingBottom) || 0;
    const minH = parseFloat(cs.minHeight);
    const rectH = probe.getBoundingClientRect().height;
    geom.pageH = isNaN(minH) ? rectH : Math.max(minH, rectH);
    const padLeft = parseFloat(cs.paddingLeft) || 0, padRight = parseFloat(cs.paddingRight) || 0;
    geom.innerW = probe.clientWidth - padLeft - padRight;
    const stanza = probe.querySelector('.stanza');
    geom.lineH = parseFloat(getComputedStyle(stanza).lineHeight) || 32;
    geom.titleFirst = boxHeight(probe.querySelector('.poemtitle')) + boxHeight(probe.querySelector('.eyebrow'));
    // continuation title is smaller
    probe.classList.add('cont');
    geom.titleCont = boxHeight(probe.querySelector('.poemtitle'));
    probe.remove();
    const gapVar = getComputedStyle(document.documentElement).getPropertyValue('--col-gap');
    geom.colGap = parseFloat(gapVar) || 24;
  }

  function newColumnBox(width, height) {
    const box = document.createElement('div');
    box.className = 'words';
    box.style.cssText = 'position:absolute;left:0;top:0;visibility:hidden;pointer-events:none;overflow:hidden;' +
      'width:' + width + 'px;height:' + height + 'px';
    book.append(box);
    return box;
  }
  function fits(box, stanza) {
    const p = document.createElement('p');
    p.className = 'stanza';
    p.textContent = stanza;
    box.append(p);
    if (box.scrollHeight > box.clientHeight + .5) { p.remove(); return false; }
    return true;
  }
  // Chia một bài thành các cột, mỗi cột chỉ cắt ở ranh giới khổ thơ.
  function columnize(stanzas, cols) {
    const availFirst = geom.pageH - geom.padTop - geom.padBottom - geom.titleFirst;
    const availCont = geom.pageH - geom.padTop - geom.padBottom - geom.titleCont;
    const width = cols === 1 ? geom.innerW : (geom.innerW - geom.colGap) / 2;
    const out = [];
    let box = null, blocks = null;
    const openColumn = pageIndex => {
      box = newColumnBox(width, (pageIndex === 0 ? availFirst : availCont) - 10);
      blocks = [];
    };
    openColumn(0);
    stanzas.forEach(stanza => {
      if (fits(box, stanza)) { blocks.push(stanza); return; }
      box.remove();
      out.push(blocks);
      openColumn(Math.floor(out.length / cols));
      if (fits(box, stanza)) { blocks.push(stanza); return; }
      // Khổ dài hơn một cột: để nguyên khổ trên trang riêng, không cắt giữa khổ.
      blocks.push(stanza);
      box.remove();
      out.push(blocks);
      openColumn(Math.floor(out.length / cols));
    });
    if (box) { box.remove(); out.push(blocks); }
    return out.filter(blocks => blocks.length);
  }
  function planPoem(stanzas, cols) {
    const colsList = columnize(stanzas, cols);
    const pages = [];
    for (let i = 0; i < colsList.length; i += cols) {
      const group = colsList.slice(i, i + cols);
      if (group.length) pages.push(group);
    }
    return pages;
  }

  function buildPages() {
    const list = [{ kind: 'inside' }, { kind: 'title' }];
    if (plateAfterTitle) list.push({ kind: 'plate', n: plateAfterTitle.n });
    let chapterSeen;
    (window.readerSample || []).forEach((p, order) => {
      if (chapterSeen !== p.chapterNumber) {
        list.push({ kind: 'chapter', name: p.chapter, chapterNumber: p.chapterNumber });
        chapterSeen = p.chapterNumber;
      }
      const plate = plateBefore.get(p.title);
      if (plate) list.push({ kind: 'plate', n: plate.n });
      const parts = planPoem(p.stanzas, columns);
      parts.forEach((group, part) => list.push({ kind: 'poem', p, order, part, total: parts.length, columns: group }));
    });
    list.push({ kind: 'end' });
    return list;
  }

  let pages = buildPages();

  function element(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  }
  function folio(index) { return element('p', 'folio', String(index).padStart(2, '0')); }
  function leaf(index, side) {
    const p = pages[index]; const el = element('article', 'leaf' + (side ? ' side-' + side : ''));
    if (!p) { el.setAttribute('aria-hidden', 'true'); return el; }
    el.dataset.page = String(index);
    if (p.kind === 'inside') {
      el.classList.add('coverleaf');
      el.append(element('p', 'eyebrow', 'Giữa Những Dòng'), element('p', 'author', 'Bản đọc thử'));
    } else if (p.kind === 'title') {
      const title = element('h2', 'leaf-title title-main');
      title.append(element('span', '', 'Lòng Đã Cháy'), ' ', element('span', '', 'Khản Mùa Hoang'));
      el.classList.add('titleleaf');
      el.append(element('p', 'eyebrow', 'Thơ tuyển tập'), title, element('p', 'author', 'Tuệ Hương'));
    } else if (p.kind === 'chapter') {
      el.classList.add('chapterleaf');
      el.append(element('p', 'eyebrow', 'Chương ' + chapterNumerals[p.chapterNumber]), element('h2', 'leaf-title', p.name), folio(index));
    } else if (p.kind === 'plate') {
      el.classList.add('plateleaf');
      const slot = element('div', 'plate-slot');
      slot.append(element('span', 'plate-note', 'Vị trí tranh · chờ J chọn'));
      el.append(element('p', 'eyebrow', 'Tranh ' + p.n + ' / ' + plateTotal), slot, folio(index));
    } else if (p.kind === 'end') {
      el.classList.add('coverleaf');
      el.append(element('h2', 'leaf-title', 'Hết bản đọc thử'));
    } else {
      el.classList.add(p.p.layout);
      if (p.part > 0) el.classList.add('cont');
      if (!p.part) el.append(element('p', 'eyebrow', p.p.chapter));
      el.append(element('h2', 'poemtitle', p.p.title));
      const words = element('div', 'words cols' + (p.columns.length > 1 ? ' two' : ''));
      p.columns.forEach(blocks => {
        const col = element('div', 'col');
        blocks.forEach(block => col.append(element('p', 'stanza', block)));
        words.append(col);
      });
      el.append(words);
      el.append(p.total > 1 ? element('p', 'folio', String(index).padStart(2, '0') + ' · ' + (p.part + 1) + '/' + p.total) : folio(index));
    }
    return el;
  }
  function base() { return mode === 'spread' ? active - active % 2 : Math.max(active, 1); }
  function updateSound() {
    sound.setAttribute('aria-pressed', String(audioEnabled));
    sound.textContent = audioEnabled ? 'Tiếng giấy: bật' : 'Tiếng giấy: tắt';
  }
  function updateColumns() {
    columnsBtn.setAttribute('aria-pressed', String(columns === 2));
    columnsBtn.textContent = columns === 2 ? 'Một cột' : 'Hai cột';
  }
  function render() {
    const n = base(), double = mode === 'spread';
    book.classList.toggle('is-spread', double);
    book.replaceChildren(leaf(n, double ? 'l' : ''));
    if (double) book.append(leaf(n + 1, 'r'));
    const end = double ? Math.min(n + 1, pages.length - 1) : n;
    position.textContent = n === 0 ? 'Trang tựa' : 'Trang ' + (double && n !== end ? n + '–' + end : n) + ' / ' + (pages.length - 1);
    spread.setAttribute('aria-pressed', String(double));
    spread.textContent = double ? 'Đọc một trang' : 'Xem hai trang';
    previous.disabled = double ? n === 0 : n === 1;
    next.disabled = end >= pages.length - 1;
    book.dataset.mode = mode;
  }
  function repaginate() {
    measure();
    pages = buildPages();
    active = Math.max(1, Math.min(active, pages.length - 1));
    render();
  }

  function trySound() {
    if (!audioEnabled) return;
    try {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) return;
      if (!context) context = new Context();
      const play = () => {
        if (context.state !== 'running' || !audioEnabled) return;
        if (!buffer) {
          buffer = context.createBuffer(1, Math.ceil(context.sampleRate * .25), context.sampleRate);
          const samples = buffer.getChannelData(0);
          for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
        }
        const source = context.createBufferSource(), filter = context.createBiquadFilter(), gain = context.createGain();
        const now = context.currentTime;
        source.buffer = buffer; filter.type = 'bandpass'; filter.Q.value = .74;
        filter.frequency.setValueAtTime(2110, now); filter.frequency.exponentialRampToValueAtTime(630, now + .19);
        gain.gain.setValueAtTime(.0001, now); gain.gain.linearRampToValueAtTime(.125, now + .032);
        gain.gain.exponentialRampToValueAtTime(.04, now + .093); gain.gain.linearRampToValueAtTime(.065, now + .125);
        gain.gain.exponentialRampToValueAtTime(.0001, now + .244);
        source.connect(filter); filter.connect(gain); gain.connect(context.destination); source.start(now);
      };
      if (context.state === 'running') play();
      else context.resume().then(play).catch(() => {});
    } catch (_) {/* Reading works even if audio is blocked or unsupported. */}
  }
  function show() {
    if (open) return;
    open = true; active = 1; closed.hidden = true; reader.hidden = false;
    repaginate();
    trySound();
    book.classList.add('opening'); setTimeout(() => book.classList.remove('opening'), 450);
    next.focus({ preventScroll: true });
  }
  function hide() {
    open = false; reader.hidden = true; closed.hidden = false; $('open-book').focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
  function turn(direction) {
    if (!open || (direction < 0 && previous.disabled) || (direction > 0 && next.disabled)) return;
    const double = mode === 'spread', begin = base();
    const old = book.querySelector(double ? (direction > 0 ? '.side-r' : '.side-l') : '.leaf');
    const target = double ? begin + 2 * direction : begin + direction;
    active = double ? Math.max(0, Math.min(pages.length - 1, target)) : Math.max(1, Math.min(pages.length - 1, target));
    render(); trySound();
    if (old && !reduced.matches) {
      const shell = old.cloneNode(true);
      shell.classList.add('turn-surface', direction > 0 ? 'forward' : 'backward');
      shell.removeAttribute('data-page'); shell.setAttribute('aria-hidden', 'true');
      book.append(shell); setTimeout(() => shell.remove(), 510);
    }
    if (reader.getBoundingClientRect().top < 0) reader.scrollIntoView({ block: 'start', behavior: 'instant' });
  }
  $('open-book').addEventListener('click', show);
  $('open-label').addEventListener('click', show);
  $('close-book').addEventListener('click', hide);
  next.addEventListener('click', () => turn(1));
  previous.addEventListener('click', () => turn(-1));
  sound.addEventListener('click', () => {
    audioEnabled = !audioEnabled;
    try { localStorage.setItem('btl-prototype-paper', audioEnabled ? 'on' : 'off'); } catch (_) {}
    updateSound();
    if (audioEnabled && open) trySound();
  });
  columnsBtn.addEventListener('click', () => {
    columns = columns === 2 ? 1 : 2;
    updateColumns();
    if (open) repaginate(); else render();
  });
  spread.addEventListener('click', () => {
    mode = mode === 'spread' ? 'single' : 'spread'; manuallySet = true;
    if (open) repaginate(); else render();
  });
  wide.addEventListener('change', () => {
    if (!manuallySet) { mode = wide.matches ? 'spread' : 'single'; if (open) repaginate(); }
  });
  let resizeTimer;
  window.addEventListener('resize', () => {
    if (!open) return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(repaginate, 220);
  });
  document.addEventListener('keydown', e => {
    if (!open || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); turn(e.key === 'ArrowRight' ? 1 : -1); }
    if (e.key === 'Escape') hide();
  });
  let gesture = null;
  book.addEventListener('touchstart', e => {
    if (e.touches.length === 1) { const p = e.touches[0]; gesture = [p.clientX, p.clientY]; } else gesture = null;
  }, { passive: true });
  book.addEventListener('touchend', e => {
    if (!gesture) return;
    const p = e.changedTouches[0], dx = p.clientX - gesture[0], dy = p.clientY - gesture[1]; gesture = null;
    if (Math.abs(dx) > 54 && Math.abs(dx) > 1.45 * Math.abs(dy)) turn(dx < 0 ? 1 : -1);
  }, { passive: true });
  book.addEventListener('touchcancel', () => { gesture = null; }, { passive: true });
  updateSound();
  updateColumns();
})();
