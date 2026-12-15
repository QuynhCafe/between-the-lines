(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const closed = $('closed'), reader = $('reader'), book = $('book'), position = $('position');
  const previous = $('prev'), next = $('next'), spread = $('spread'), sound = $('sound');
  const wide = matchMedia('(min-width: 721px)');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let mode = wide.matches ? 'spread' : 'single';
  let manuallySet = false, open = false, active = 1;
  let audioEnabled = true, context, buffer;
  try { audioEnabled = localStorage.getItem('btl-prototype-paper') !== 'off'; } catch (_) {}

  // Change this to [1,3,5,7,9] to test the alternate five-slot rhythm.
  const artChapters = new Set([1,2,3,4,5,6,7,8,9]);
  const chapterNumerals=['','I','II','III','IV','V','VI','VII','VIII','IX'];
  const pages = [{kind:'inside'}, {kind:'title'}];
  function chunks(source, lineLimit) {
    const all = source.split('\n');
    const result = [];
    let start=0, lines=0;
    for (let i=0; i<all.length; i++) {
      if (!all[i].trim()) continue;
      if (lines===lineLimit) {result.push(all.slice(start,i).join('\n'));start=i;lines=0;}
      lines++;
    }
    result.push(all.slice(start).join('\n'));
    return result;
  }
  let chapterSeen;
  (window.readerSample || []).forEach((p, order) => {
    if(chapterSeen!==p.chapterNumber){
      pages.push({kind:'chapter',name:p.chapter,chapterNumber:p.chapterNumber});
      chapterSeen=p.chapterNumber;
    }
    const source = p.stanzas.join('\n\n');
    const lineCount=source.split('\n').filter(line=>line.trim()).length;
    const pieces = lineCount<=14 ? [source] : chunks(source,Math.ceil(lineCount/Math.ceil(lineCount/11)));
    pieces.forEach((text, part) => pages.push({kind:'poem',p,order,part,total:pieces.length,text}));
  });
  pages.push({kind:'end'});

  function element(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className=cls;
    if (text != null) el.textContent=text;
    return el;
  }
  function leaf(index, side) {
    const p=pages[index]; const el=element('article','leaf'+(side?' side-'+side:''));
    if (!p) {el.setAttribute('aria-hidden','true');return el;}
    el.dataset.page=String(index);
    if (p.kind==='inside') {
      el.classList.add('coverleaf');el.append(element('p','eyebrow','Giữa Những Dòng'),element('p','author','Bản đọc thử'));
    } else if (p.kind==='title') {
      const title=element('h2','leaf-title title-main');
      title.append(element('span','','Lòng Đã Cháy'),' ',element('span','','Khản Mùa Hoang'));
      el.classList.add('titleleaf');el.append(element('p','eyebrow','Thơ tuyển tập'),title,element('p','author','Tuệ Hương'));
    } else if (p.kind==='chapter') {
      el.classList.add('chapterleaf');
      el.append(element('p','eyebrow','Chương '+chapterNumerals[p.chapterNumber]),element('h2','leaf-title',p.name));
      if(artChapters.has(p.chapterNumber)) el.append(element('p','art-slot','Vị trí tranh · chờ J chọn'));
      el.append(element('p','folio',String(index).padStart(2,'0')));
    } else if (p.kind==='end') {
      el.classList.add('coverleaf');el.append(element('h2','leaf-title','Hết bản đọc thử'));
    } else {
      el.classList.add(p.p.layout);
      if (p.part>0) el.classList.add('cont');
      if (p.total===1 && p.text.split('\n').length<=6) el.classList.add('compact');
      if (!p.part) el.append(element('p','eyebrow',p.p.chapter));
      el.append(element('h2','poemtitle',p.p.title),element('p','words',p.text));
      if (p.total>1) el.append(element('p','folio',String(index).padStart(2,'0')+' · '+(p.part+1)+'/'+p.total));
      else el.append(element('p','folio',String(index).padStart(2,'0')));
    }
    return el;
  }
  function base() {return mode==='spread' ? active-active%2 : Math.max(active,1);}
  function updateSound() {
    sound.setAttribute('aria-pressed',String(audioEnabled));
    sound.textContent=audioEnabled?'Tiếng giấy: bật':'Tiếng giấy: tắt';
  }
  function render() {
    const n=base(), double=mode==='spread';
    book.classList.toggle('is-spread',double);
    const first=leaf(n,double?'l':'');
    book.replaceChildren(first);
    if (double) book.append(leaf(n+1,'r'));
    const end = double ? Math.min(n+1,pages.length-1) : n;
    position.textContent = n===0 ? 'Trang tựa' : 'Trang '+(double && n!==end ? n+'–'+end : n)+' / '+(pages.length-1);
    spread.setAttribute('aria-pressed',String(double));
    spread.textContent=double?'Đọc một trang':'Xem hai trang';
    previous.disabled=double?n===0:n===1;
    next.disabled=end>=pages.length-1;
    book.dataset.mode=mode;
  }

  function trySound() {
    if (!audioEnabled) return;
    try {
      const Context=window.AudioContext || window.webkitAudioContext;
      if (!Context) return;
      if (!context) context=new Context();
      const play=() => {
        if (context.state!=='running' || !audioEnabled) return;
        if (!buffer) {
          buffer=context.createBuffer(1,Math.ceil(context.sampleRate*.25),context.sampleRate);
          const samples=buffer.getChannelData(0);
          for (let i=0;i<samples.length;i++) samples[i]=Math.random()*2-1;
        }
        const source=context.createBufferSource(), filter=context.createBiquadFilter(), gain=context.createGain();
        const now=context.currentTime;
        source.buffer=buffer;filter.type='bandpass';filter.Q.value=.74;
        filter.frequency.setValueAtTime(2110,now);filter.frequency.exponentialRampToValueAtTime(630,now+.19);
        gain.gain.setValueAtTime(.0001,now);gain.gain.linearRampToValueAtTime(.125,now+.032);
        gain.gain.exponentialRampToValueAtTime(.04,now+.093);gain.gain.linearRampToValueAtTime(.065,now+.125);
        gain.gain.exponentialRampToValueAtTime(.0001,now+.244);
        source.connect(filter);filter.connect(gain);gain.connect(context.destination);source.start(now);
      };
      if(context.state==='running') play();
      else context.resume().then(play).catch(()=>{});
    } catch (_) {/* Reading works even if audio is blocked or unsupported. */}
  }
  function show() {
    if (open) return;
    open=true;active=1;closed.hidden=true;reader.hidden=false;render();trySound();
    book.classList.add('opening');setTimeout(()=>book.classList.remove('opening'),450);
    next.focus({preventScroll:true});
  }
  function hide() {
    open=false;reader.hidden=true;closed.hidden=false;$('open-book').focus({preventScroll:true});
    window.scrollTo({top:0,behavior:'instant'});
  }
  function turn(direction) {
    if (!open || (direction<0 && previous.disabled) || (direction>0 && next.disabled)) return;
    const double=mode==='spread', begin=base();
    const old=book.querySelector(double?(direction>0?'.side-r':'.side-l'):'.leaf');
    const target=double?begin+2*direction:begin+direction;
    active=double?Math.max(0,Math.min(pages.length-1,target)):Math.max(1,Math.min(pages.length-1,target));
    render();trySound();
    if (old&&!reduced.matches) {
      const shell=old.cloneNode(true);
      shell.classList.add('turn-surface',direction>0?'forward':'backward');
      shell.removeAttribute('data-page');shell.setAttribute('aria-hidden','true');
      book.append(shell);setTimeout(()=>shell.remove(),510);
    }
    if (reader.getBoundingClientRect().top<0) reader.scrollIntoView({block:'start',behavior:'instant'});
  }
  $('open-book').addEventListener('click',show);
  $('open-label').addEventListener('click',show);
  $('close-book').addEventListener('click',hide);
  next.addEventListener('click',()=>turn(1));
  previous.addEventListener('click',()=>turn(-1));
  sound.addEventListener('click',()=> {
    audioEnabled=!audioEnabled;
    try {localStorage.setItem('btl-prototype-paper',audioEnabled?'on':'off');} catch (_) {}
    updateSound();
    if(audioEnabled&&open)trySound();
  });
  spread.addEventListener('click',()=>{
    mode=mode==='spread'?'single':'spread';manuallySet=true;
    active=Math.max(1,active);render();
  });
  wide.addEventListener('change',()=>{
    if(!manuallySet){mode=wide.matches?'spread':'single';if(open)render();}
  });
  document.addEventListener('keydown',e=>{
    if(!open||e.altKey||e.ctrlKey||e.metaKey)return;
    if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();turn(e.key==='ArrowRight'?1:-1);}
    if(e.key==='Escape')hide();
  });
  let gesture=null;
  book.addEventListener('touchstart',e=>{
    if(e.touches.length===1){const p=e.touches[0];gesture=[p.clientX,p.clientY];}else gesture=null;
  },{passive:true});
  book.addEventListener('touchend',e=>{
    if(!gesture)return;
    const p=e.changedTouches[0], dx=p.clientX-gesture[0], dy=p.clientY-gesture[1];gesture=null;
    if(Math.abs(dx)>54&&Math.abs(dx)>1.45*Math.abs(dy))turn(dx<0?1:-1);
  },{passive:true});
  book.addEventListener('touchcancel',()=>{gesture=null;},{passive:true});
  updateSound();
})();
