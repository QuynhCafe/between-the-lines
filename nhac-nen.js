/* Nhạc nền cho các trang bài thơ và trang lá thư.
   Bài: "Những Bước Trần Mộng Mị" - tập Lá Từ Bi, kênh Quỳnh Cafe.
   Tệp: audio/nhung-buoc-tran-mong-mi.mp3 (nằm trong repo, phát bằng thẻ audio, không nhúng YouTube).

   Trình duyệt chặn tự phát có tiếng nên nhạc không chạy ngay khi mở trang: nó chờ lần chạm,
   bấm phím hay cuộn đầu tiên của người xem rồi mới chạy, sau đó chạy tiếp và lặp lại.
   Âm lượng nhỏ. Có hàm duck() để trang lá thư hạ nhạc xuống khi giọng đọc cất lên. */
(function(){
  var SRC = 'audio/nhung-buoc-tran-mong-mi.mp3';
  var VOL = 0.25, DUCK_VOL = 0.02;
  var au = null, armed = false, started = false, ducked = false, broken = false;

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
    au.addEventListener('playing', function(){ started = true; disarm(); });
    document.body.appendChild(au);
    return au;
  }

  function start(){
    if (broken) return;
    build();
    if (!au) return;
    if (!au.paused){ started = true; disarm(); return; }
    var p = au.play();
    if (p && p.catch) p.catch(function(){ /* bị chặn thì vẫn chờ cú chạm sau */ });
  }

  var once = function(){ if (!started) start(); };
  var off = function(){
    document.removeEventListener('pointerdown', once, true);
    document.removeEventListener('mousedown', once, true);
    document.removeEventListener('keydown', once, true);
    document.removeEventListener('touchstart', once, true);
    window.removeEventListener('scroll', once, true);
    window.removeEventListener('wheel', once, true);
  };
  function arm(){
    if (broken || armed) return;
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
  }

  window.BTL_NHAC = {
    arm: arm,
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
