/* Nhạc nền cho các trang bài thơ và trang lá thư.
   Bài: "Những Bước Trần Mộng Mị" - tập Lá Từ Bi, kênh Quỳnh Cafe.
   Tệp: audio/nhung-buoc-tran-mong-mi.mp3 (nằm trong repo, phát bằng thẻ audio, không nhúng YouTube).

   Trình duyệt chặn tự phát có tiếng nên nhạc không chạy ngay khi mở trang: nó chờ lần chạm,
   bấm phím hay cuộn đầu tiên của người xem rồi mới chạy, sau đó chạy tiếp và lặp lại.
   Âm lượng nhỏ. Có hàm duck() để trang lá thư hạ nhạc xuống khi giọng đọc cất lên. */
(function(){
  /* Chỉ dùng đoạn êm ở đầu bài: 3,4s - 19,8s của bản gốc, đã fade vào 1,5s và fade ra 1,5s.
   Bản gốc lên to đột ngột ở giây 20,0 (RMS -37,1 dB -> -21,3 dB trong nửa giây) nên vòng lặp dừng trước mốc đó. */
  var SRC = 'audio/nhung-buoc-tran-mong-mi-nen.mp3';
  var VOL = 0.25, DUCK_VOL = 0.02;
  var au = null, armed = false, started = false, ducked = false, broken = false, userStopped = false, watchers = [], pending = false;

  function build(){
    if (au || broken) return au;
    au = document.createElement('audio');
    au.id = 'btl-nhac';
    au.src = SRC;
    au.loop = true;
    au.preload = 'none';
    au.volume = VOL;
    au.setAttribute('aria-hidden', 'true');
    au.addEventListener('error', function(){ broken = true; });
    /* chỉ tháo "chờ chạm" khi nhạc thật sự chạy: cuộn trang một mình không mở khoá được âm thanh */
    au.addEventListener('playing', function(){ started = true; disarm(); notify(); });
    au.addEventListener('pause', function(){ notify(); });
    document.body.appendChild(au);
    return au;
  }

  function notify(){ for (var i = 0; i < watchers.length; i++){ try { watchers[i](isPlaying()); } catch(_){} } }
  function isPlaying(){ return !!au && !au.paused; }

  function start(){
    if (broken) return;
    userStopped = false;
    build();
    if (!au) return;
    if (!au.paused){ started = true; disarm(); return; }
    if (pending) return;
    pending = true;
    var p = au.play();
    if (p && p.then) p.then(function(){ pending = false; started = true; disarm(); notify(); },
                             function(){ pending = false; /* bị chặn: vẫn chờ cú chạm sau */ });
  }

  var once = function(e){
    /* bấm đúng nút nhạc thì để nút tự lo, tránh gọi phát hai lần trong cùng một cú chạm */
    if (e && e.target && e.target.closest && e.target.closest('#nhac-btn')) return;
    if (!started) start();
  };
  var off = function(){
    document.removeEventListener('pointerdown', once, true);
    document.removeEventListener('mousedown', once, true);
    document.removeEventListener('keydown', once, true);
    document.removeEventListener('touchstart', once, true);
    window.removeEventListener('scroll', once, true);
    window.removeEventListener('wheel', once, true);
  };
  function arm(){
    if (broken || armed || userStopped) return;
    armed = true;
    document.addEventListener('pointerdown', once, true);
    document.addEventListener('mousedown', once, true);
    document.addEventListener('keydown', once, true);
    document.addEventListener('touchstart', once, true);
    window.addEventListener('scroll', once, {capture:true, passive:true});
    window.addEventListener('wheel', once, {capture:true, passive:true});
  }
  function disarm(){ armed = false; off(); }

  function duck(on){
    if (!au) return;
    ducked = !!on;
    au.volume = ducked ? DUCK_VOL : VOL;
  }

  function stop(){
    if (au){ au.pause(); au.currentTime = 0; }
    started = false;
    notify();
  }

  /* nút nhạc trên trang: bấm một lần phát, bấm lần nữa dừng hẳn - không tự chạy lại */
  function toggle(){
    if (isPlaying()){ userStopped = true; stop(); return; }
    userStopped = false;
    start();
  }

  window.BTL_NHAC = {
    arm: arm,
    toggle: toggle,
    isPlaying: isPlaying,
    onchange: function(fn){ if (typeof fn === 'function'){ watchers.push(fn); fn(isPlaying()); } },
    disarm: disarm,
    start: start,
    stop: stop,
    duck: duck,
    /* dùng cho trang lá thư: nhạc nền lùi hẳn khi giọng đọc cất lên */
    forReading: function(on){ duck(on); },
    state: function(){
      return au ? {paused:au.paused, t:Math.round(au.currentTime*100)/100, vol:au.volume,
                   loop:au.loop, src:au.currentSrc.split('/').pop(), broken:broken}
                : {none:true, broken:broken};
    }
  };
})();
