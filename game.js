(() => {
  "use strict";
  const $ = s => document.querySelector(s);
  const canvas = $("#gameCanvas"), ctx = canvas.getContext("2d");
  const W = canvas.width, H = canvas.height;
  const COLS = 9, ROWS = 5, CW = 94, CH = 100, GX = 130, GY = 50;
  const TYPES = [
    { id: "sunflower",  name: "向日葵",   cost: 50,  hp: 180, cooldown: 7,  key: "1" },
    { id: "peashooter", name: "豌豆射手", cost: 100, hp: 170, cooldown: 7,  key: "2" },
    { id: "wallnut",    name: "坚果墙",   cost: 50,  hp: 950, cooldown: 40, key: "3" },
    { id: "frost",      name: "寒冰豌豆", cost: 175, hp: 170, cooldown: 7,  key: "4" },
    { id: "repeater",   name: "双发射手", cost: 200, hp: 170, cooldown: 7,  key: "5" },
    { id: "cherry",     name: "樱桃炸弹", cost: 150, hp: 999, cooldown: 30, key: "6" },
    { id: "potatomine", name: "土豆地雷", cost: 50,  hp: 300, cooldown: 30, key: "7" }
  ];
  const SHOOTERS = ["peashooter", "frost", "repeater"];
  const state = {
    running: false, paused: false, over: false, time: 0, sun: 150, wave: 0,
    totalWaves: 10, waveDuration: 18, waveElapsed: 0,
    kills: 0, lives: 5, selected: null, shovel: false, plants: [], zombies: [], shots: [], suns: [],
    particles: [], texts: [], mowers: Array(ROWS).fill(true), queue: [],
    skyTimer: 5, waveActive: false, hover: null, shake: 0,
    readyAt: Object.fromEntries(TYPES.map(t => [t.id, 0])), bannerTimer: 0
  };
  let last = performance.now(), audio = null, raf = 0;

  function beep(freq = 440, duration = .07, type = "sine", gain = .025) {
    try {
      if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
      if (audio.state === "suspended") audio.resume();
      const o = audio.createOscillator(), g = audio.createGain();
      o.type = type; o.frequency.value = freq; g.gain.value = gain;
      o.connect(g); g.connect(audio.destination); o.start();
      g.gain.exponentialRampToValueAtTime(.0001, audio.currentTime + duration);
      o.stop(audio.currentTime + duration);
    } catch (_) {}
  }
  const cell = (r, c) => ({ x: GX + c * CW + CW / 2, y: GY + r * CH + CH / 2 });
  const typeOf = id => TYPES.find(t => t.id === id);
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

  function makeCards() {
    const wrap = $("#seedCards"); wrap.textContent = "";
    TYPES.forEach((t, i) => {
      const b = document.createElement("button");
      b.className = "seed-card"; b.type = "button"; b.dataset.type = t.id;
      b.title = `${t.name} · ${t.cost} 阳光 · 快捷键 ${t.key}`;
      b.innerHTML = `<span class="seed-key">${t.key}</span><canvas width="104" height="84" aria-hidden="true"></canvas><span class="seed-card-name">${t.name}</span><span class="seed-card-cost">☀ ${t.cost}</span>`;
      b.addEventListener("click", () => selectPlant(t.id));
      wrap.append(b);
      requestAnimationFrame(() => drawPlantIcon(b.querySelector("canvas"), t.id));
    });
  }
  function drawPlantIcon(c, id) {
    const g = c.getContext("2d"); g.clearRect(0, 0, c.width, c.height);
    g.save(); g.translate(c.width / 2, c.height / 2 + 8); g.scale(.72, .72);
    drawPlant(g, { type: id, hp: 999, maxHp: 999, born: -99 }, state.time, true); g.restore();
  }
  function selectPlant(id) {
    if (!state.running || state.paused || state.over) return;
    const t = typeOf(id);
    if (state.readyAt[id] > 0) { toast("还在冷却"); return; }
    if (state.sun < t.cost) { toast("阳光不够"); beep(160, .08, "square"); return; }
    setShovel(false);
    state.selected = state.selected === id ? null : id;
    document.querySelectorAll(".seed-card").forEach(n => n.classList.toggle("selected", n.dataset.type === state.selected));
    beep(560, .04);
  }
  function setShovel(on) {
    state.shovel = on;
    if (on) { state.selected = null; document.querySelectorAll(".seed-card").forEach(n => n.classList.remove("selected")); }
    $("#shovelBtn").classList.toggle("on", on);
  }
  function removePlant(r, c) {
    if (!state.running || state.paused || state.over || !state.shovel) return false;
    const p = state.plants.find(p => p.row === r && p.col === c);
    if (!p) return false;
    state.plants = state.plants.filter(q => q !== p);
    burst(p.x, p.y, "#c98b4a", 10); floatText(p.x, p.y - 26, "铲除", "#8a5a2b");
    beep(200, .1, "triangle"); setShovel(false); updateHUD(); return true;
  }
  function plantAt(r, c) {
    if (!state.running || state.paused || state.over || !state.selected) return false;
    if (r < 0 || r >= ROWS || c < 0 || c >= COLS || state.plants.some(p => p.row === r && p.col === c)) return false;
    const t = typeOf(state.selected);
    if (state.sun < t.cost || state.readyAt[t.id] > 0) return false;
    const timer = t.id === "sunflower" ? 5 : t.id === "potatomine" ? 3 : t.id === "cherry" ? 0 : .6;
    const p = { type: t.id, row: r, col: c, x: cell(r, c).x, y: cell(r, c).y, hp: t.hp, maxHp: t.hp, timer, born: state.time, flash: 0 };
    state.plants.push(p); state.sun -= t.cost; state.readyAt[t.id] = t.cooldown; state.selected = null;
    document.querySelectorAll(".seed-card").forEach(n => n.classList.remove("selected"));
    burst(p.x, p.y, "#9bcf62", 10); floatText(p.x, p.y - 30, `-${t.cost}`, "#775b16");
    beep(330, .08, "triangle"); updateHUD(); return true;
  }
  function collectSun(s) {
    if (!s || s.dead) return;
    s.dead = true; state.sun += 25; floatText(s.x, s.y, "+25", "#8a6910"); burst(s.x, s.y, "#ffd84d", 9); beep(780, .06); updateHUD();
  }
  function addSun(x, y, falling = true) {
    state.suns.push({ x, y, targetY: falling ? 95 + Math.random() * 390 : y, life: 13, phase: Math.random() * 6, falling, dead: false });
  }
  function startGame() {
    const chosen = Number($("#waveMode .mode-btn.on")?.dataset.waves || 10);
    const total = chosen === 20 ? 20 : 10;
    Object.assign(state, { running: true, paused: false, over: false, time: 0, sun: 150, wave: 0,
      totalWaves: total, waveDuration: total === 20 ? 14 : 18, waveElapsed: 0,
      kills: 0, lives: 5, selected: null,
      plants: [], zombies: [], shots: [], suns: [], particles: [], texts: [], mowers: Array(ROWS).fill(true), queue: [],
      skyTimer: 4, waveActive: false, hover: null, shake: 0,
      readyAt: Object.fromEntries(TYPES.map(t => [t.id, 0])) });
    setShovel(false);
    $("#gameOverlay").hidden = true; $("#waveBtn").disabled = false;
    banner(`共 ${total} 波 · 准备好了就迎敌`); beep(520, .12, "triangle"); updateHUD();
  }
  function togglePause() {
    if (!state.running || state.over) return;
    state.paused = !state.paused; $("#pauseBtn").textContent = state.paused ? "继续" : "暂停";
    if (state.paused) showOverlay("PAUSED", "歇一会儿", "花园已暂停。准备好后继续守卫。", "继续游戏", togglePause);
    else $("#gameOverlay").hidden = true;
  }
  function showOverlay(kicker, title, text, button, action) {
    $("#overlayKicker").textContent = kicker; $("#overlayTitle").textContent = title;
    $("#overlayText").textContent = text; $("#startBtn").textContent = button;
    $("#startBtn").onclick = action; $("#gameOverlay").hidden = false;
  }
  function endGame(win) {
    state.over = true; state.running = false; state.selected = null; setShovel(false);
    const best = Number(localStorage.getItem("gardenBest") || 0);
    if (win) localStorage.setItem("gardenBest", String(Math.max(best, state.kills)));
    showOverlay(win ? "GARDEN SAVED" : "GAME OVER", win ? "花园守住了！" : "防线被突破了", win ? `你击退了 ${state.kills} 只僵尸。试试更紧凑的阵型，再挑战一次吧。` : `本轮击退 ${state.kills} 只。多种向日葵，记得用坚果墙拖住它们。`, "再玩一局", startGame);
    beep(win ? 660 : 130, .35, win ? "triangle" : "sawtooth");
  }
  function banner(text) {
    const n = $("#waveBanner"); n.textContent = text; n.hidden = false; n.style.animation = "none"; void n.offsetWidth; n.style.animation = "";
    clearTimeout(banner.timer); banner.timer = setTimeout(() => { n.hidden = true; }, 2200);
  }
  function toast(text) {
    let n = $("#gameToast");
    if (!n) { n = document.createElement("div"); n.id = "gameToast"; n.style.cssText = "position:absolute;left:50%;bottom:18px;transform:translateX(-50%);background:#14130fe8;color:white;padding:8px 16px;border-radius:99px;font-size:.78rem;pointer-events:none;z-index:5"; $("#boardWrap").append(n); }
    n.textContent = text; n.style.opacity = "1"; clearTimeout(toast.timer); toast.timer = setTimeout(() => n.style.opacity = "0", 900);
  }
  function buildWave(wave) {
    // 波长机制：数量和强度随波次递增，20 波模式整体更密集
    const count = Math.min(34, Math.round(5 + wave * 1.5 + (state.totalWaves === 20 ? wave * .45 : 0)));
    const dur = state.waveDuration * .82;
    const arr = [];
    for (let i = 0; i < count; i++) {
      let kind = "basic";
      const r = Math.random();
      if (wave >= 6 && r < .22) kind = "bucket";
      else if (wave >= 3 && r < .5) kind = "cone";
      arr.push({ at: (i / count) * dur + Math.random() * .5, row: Math.floor(Math.random() * ROWS), kind });
    }
    arr.sort((a, b) => a.at - b.at);
    return arr;
  }
  function startWave(early = false) {
    if (!state.running || state.waveActive || state.over || state.wave >= state.totalWaves) return;
    state.wave++; state.waveActive = true; state.waveElapsed = 0;
    state.queue = buildWave(state.wave);
    if (early) state.sun += 35;
    const last = state.wave === state.totalWaves;
    banner(last ? `最后一波 · 第 ${state.wave} 波！` : `第 ${state.wave} / ${state.totalWaves} 波来袭`);
    beep(220, .18, "sawtooth"); updateHUD();
  }
  function spawnZombie(row, kind = "basic") {
    const stats = { basic: [110, 15], cone: [240, 13], bucket: [460, 11] }[kind];
    state.zombies.push({ row, kind, x: 1010, y: cell(row, 0).y, hp: stats[0], maxHp: stats[0], speed: stats[1], attack: 0, slow: 0, flash: 0, phase: Math.random() * 6, dead: false });
  }
  function burst(x, y, color, count = 8) {
    for (let i = 0; i < count; i++) state.particles.push({ x, y, vx: (Math.random() - .5) * 110, vy: -30 - Math.random() * 100, life: .5 + Math.random() * .4, max: .9, color, size: 2 + Math.random() * 4 });
  }
  function floatText(x, y, text, color) { state.texts.push({ x, y, text, color, life: 1 }); }

  function update(dt) {
    state.time += dt; state.shake = Math.max(0, state.shake - dt * 15);
    TYPES.forEach(t => {
      if (state.readyAt[t.id] > 0) {
        state.readyAt[t.id] = Math.max(0, state.readyAt[t.id] - dt);
        if (state.readyAt[t.id] < 1e-6) state.readyAt[t.id] = 0;
      }
    });
    state.skyTimer -= dt;
    if (state.skyTimer <= 0) { addSun(180 + Math.random() * 760, -30, true); state.skyTimer = 7 + Math.random() * 3; }
    state.suns.forEach(s => { s.phase += dt; if (s.falling && s.y < s.targetY) s.y = Math.min(s.targetY, s.y + 38 * dt); s.life -= dt; if (s.life <= 0) s.dead = true; });
    state.suns = state.suns.filter(s => !s.dead);
    state.plants.forEach(p => {
      if (p.type !== "potatomine") p.timer -= dt; p.flash = Math.max(0, p.flash - dt);
      if (p.type === "sunflower" && p.timer <= 0) { addSun(p.x + 12, p.y - 22, false); p.timer = 12; }
      if (SHOOTERS.includes(p.type) && p.timer <= 0) {
        if (state.zombies.some(z => !z.dead && z.row === p.row && z.x > p.x - 10)) {
          const dmg = p.type === "frost" ? 18 : 22, frost = p.type === "frost";
          state.shots.push({ x: p.x + 28, y: p.y - 17, row: p.row, damage: dmg, frost, dead: false });
          if (p.type === "repeater") state.shots.push({ x: p.x + 16, y: p.y - 17, row: p.row, damage: dmg, frost: false, delay: .18, dead: false });
          p.timer = p.type === "frost" ? 1.75 : p.type === "repeater" ? 1.5 : 1.45;
          p.flash = .12; beep(p.type === "frost" ? 610 : 480, .035, "square", .008);
        } else p.timer = .15;
      }
      if (p.type === "cherry" && state.time - p.born > 1) {
        state.zombies.forEach(z => { if (Math.abs(z.row - p.row) <= 1 && Math.abs(z.x - p.x) < CW * 1.8) { z.hp -= 1200; z.flash = .2; } });
        burst(p.x, p.y, "#ff6a3d", 40); state.shake = 1.2; p.hp = 0; beep(80, .4, "sawtooth", .06);
      }
      if (p.type === "potatomine") {
        if (p.timer > 0) { p.timer = Math.max(0, p.timer - dt); if (p.timer === 0) beep(720, .08, "triangle"); }
        else if (state.zombies.some(z => !z.dead && z.row === p.row && Math.abs(z.x - p.x) < 46)) {
          state.zombies.forEach(z => { if (Math.abs(z.row - p.row) <= 1 && Math.abs(z.x - p.x) < CW * 1.3) { z.hp -= 999; z.flash = .2; } });
          burst(p.x, p.y, "#c98b4a", 36); state.shake = .8; p.hp = 0; beep(95, .3, "sawtooth", .05);
          floatText(p.x, p.y - 28, "轰！", "#8a5a2b");
        }
      }
    });
    state.plants = state.plants.filter(p => p.hp > 0);
    state.shots.forEach(s => {
      if (s.delay > 0) { s.delay -= dt; return; }
      s.x += 320 * dt;
      const hit = state.zombies.filter(z => !z.dead && z.row === s.row && Math.abs(z.x - s.x) < 22).sort((a, b) => a.x - b.x)[0];
      if (hit) { hit.hp -= s.damage; hit.flash = .12; if (s.frost) hit.slow = 4; s.dead = true; burst(s.x, s.y, s.frost ? "#8fe5ff" : "#b6e46d", 4); }
      if (s.x > W + 20) s.dead = true;
    });
    state.shots = state.shots.filter(s => !s.dead);
    state.zombies.forEach(z => {
      z.phase += dt * (z.slow > 0 ? 2 : 4); z.flash = Math.max(0, z.flash - dt); z.slow = Math.max(0, z.slow - dt);
      const target = state.plants.filter(p => p.row === z.row && z.x - p.x < 42 && z.x - p.x > -24).sort((a, b) => b.x - a.x)[0];
      if (target) { target.hp -= 34 * dt; target.flash = Math.random() < .08 ? .08 : target.flash; z.attack = .2; }
      else { z.x -= z.speed * (z.slow > 0 ? .43 : 1) * dt; z.attack = 0; }
      if (z.x < 126 && state.mowers[z.row]) {
        state.mowers[z.row] = false; state.zombies.forEach(q => { if (q.row === z.row && q.x < 760) q.hp = 0; });
        state.shake = .9; banner("割草机启动！"); beep(110, .3, "sawtooth", .05);
      } else if (z.x < 40) {
        z.dead = true; state.lives--; state.shake = 1; beep(90, .3, "square"); updateHUD();
        if (state.lives <= 0) endGame(false);
      }
      if (z.hp <= 0) { z.dead = true; state.kills++; burst(z.x, z.y, "#7c9b62", 10); }
    });
    state.zombies = state.zombies.filter(z => !z.dead);
    state.particles.forEach(p => { p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 220 * dt; p.life -= dt; });
    state.particles = state.particles.filter(p => p.life > 0);
    state.texts.forEach(t => { t.y -= 32 * dt; t.life -= dt; }); state.texts = state.texts.filter(t => t.life > 0);

    if (state.waveActive) {
      state.waveElapsed += dt;
      while (state.queue.length && state.queue[0].at <= state.waveElapsed) { const q = state.queue.shift(); spawnZombie(q.row, q.kind); }
      const queueDone = state.queue.length === 0;
      if (state.wave >= state.totalWaves) {
        // 最后一波：全部出场后清场即胜利（不等时间）
        if (queueDone && state.zombies.length === 0) { state.waveActive = false; updateHUD(); endGame(true); return; }
      } else if (queueDone && state.waveElapsed >= state.waveDuration) {
        // 波长到点即进入下一波，无需等上一波死完
        state.waveActive = false; startWave();
      }
    }
    updateHUD();
  }

  function updateHUD() {
    $("#sunCount").textContent = state.sun;
    $("#killText").textContent = state.kills;
    $("#lifeText").textContent = `${state.lives} / 5`;
    $("#waveText").textContent = state.wave === 0 ? "准备中" : state.waveActive ? `第 ${state.wave} / ${state.totalWaves} 波` : (state.wave >= state.totalWaves ? "已完成" : `第 ${state.wave} / ${state.totalWaves} 波`);
    const perWave = 100 / state.totalWaves;
    const inWave = state.waveActive ? Math.min(1, state.waveElapsed / state.waveDuration) : (state.wave >= state.totalWaves && state.over ? 1 : 0);
    $("#progressBar").style.width = `${Math.min(100, (state.wave - (state.waveActive ? 1 : 0) + inWave) * perWave)}%`;
    $("#waveBtn").disabled = state.over || !state.running;
    $("#waveBtn").textContent = state.wave >= state.totalWaves ? "最终波" : "提前迎敌 +35";
    document.querySelectorAll(".seed-card").forEach(n => {
      const t = typeOf(n.dataset.type); n.classList.toggle("poor", state.sun < t.cost || state.readyAt[t.id] > 0);
      n.title = `${t.name} · ${t.cost} 阳光${state.readyAt[t.id] > 0 ? " · 冷却 " + Math.ceil(state.readyAt[t.id]) + "s" : ""}`;
    });
  }

  function roundRect(g, x, y, w, h, r, fill, stroke) {
    g.beginPath(); g.roundRect(x, y, w, h, r); if (fill) { g.fillStyle = fill; g.fill(); } if (stroke) { g.strokeStyle = stroke; g.stroke(); }
  }
  function ellipse(g, x, y, rx, ry, fill, stroke) { g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); g.fillStyle = fill; g.fill(); if (stroke) { g.strokeStyle = stroke; g.stroke(); } }
  function drawPlant(g, p, time, icon = false) {
    g.save(); g.translate(p.x, p.y); const t = icon ? 0 : (time - p.born), pop = Math.min(1, t * 4 + .3);
    g.scale(pop, pop); if (p.flash > 0) g.globalAlpha = .65;
    const sway = Math.sin(time * 2.3 + (p.col || 0)) * .035; g.rotate(sway);
    g.lineWidth = 2; g.strokeStyle = "#285c2a";
    if (p.type === "sunflower") {
      g.strokeStyle = "#3e843e"; g.lineWidth = 7; g.beginPath(); g.moveTo(0, 23); g.lineTo(0, 36); g.stroke();
      ellipse(g, -13, 30, 12, 6, "#73b84f"); ellipse(g, 13, 27, 12, 6, "#84c95c");
      for (let i = 0; i < 10; i++) { g.save(); g.rotate(i * Math.PI / 5); ellipse(g, 0, -24, 8, 14, i % 2 ? "#ffc83d" : "#ffd95a"); g.restore(); }
      ellipse(g, 0, -3, 20, 20, "#8b592d", "#66401f"); ellipse(g, -6, -8, 4, 5, "#24170e"); ellipse(g, 7, -8, 4, 5, "#24170e");
      g.strokeStyle = "#24170e"; g.lineWidth = 2; g.beginPath(); g.arc(1, -2, 7, .2, Math.PI - .2); g.stroke();
    } else if (p.type === "wallnut") {
      ellipse(g, 0, 4, 25, 34, "#c98b4a", "#855329"); ellipse(g, -7, -8, 12, 18, "#dda562");
      ellipse(g, -8, -3, 3, 5, "#2c2117"); ellipse(g, 8, -3, 3, 5, "#2c2117"); g.beginPath(); g.arc(0, 5, 7, .2, Math.PI - .2); g.strokeStyle = "#5e3a20"; g.stroke();
      g.strokeStyle = "#a66b36"; g.beginPath(); g.moveTo(-15, 16); g.lineTo(-8, 20); g.moveTo(12, 20); g.lineTo(18, 15); g.stroke();
    } else if (p.type === "cherry") {
      g.strokeStyle = "#3d7d35"; g.lineWidth = 3; g.beginPath(); g.moveTo(-10, -8); g.quadraticCurveTo(0, -35, 13, -12); g.moveTo(10, -7); g.quadraticCurveTo(9, -29, 13, -12); g.stroke();
      ellipse(g, 17, -24, 10, 5, "#6eb84d"); ellipse(g, -12, 7, 19, 20, "#d83d38", "#8f2425"); ellipse(g, 13, 9, 19, 20, "#ed5148", "#8f2425");
      ellipse(g, -17, 0, 3, 4, "#2b1717"); ellipse(g, -7, 0, 3, 4, "#2b1717"); ellipse(g, 8, 2, 3, 4, "#2b1717"); ellipse(g, 18, 2, 3, 4, "#2b1717");
    } else if (p.type === "potatomine") {
      const armed = !icon && p.timer <= 0;
      ellipse(g, 0, 20, 27, 11, "#8b6438", "#5e4326");
      ellipse(g, 0, 14, 22, 10, "#a97c46", "#7a5730");
      ellipse(g, 0, 8, 15, 13, armed ? "#d94b3a" : "#8c8f86", armed ? "#7a241b" : "#5a5d55");
      if (armed) { ellipse(g, -4, 4, 3, 4, "#ffe08a"); ellipse(g, 5, 6, 3, 4, "#ffe08a"); g.fillStyle = "#ffd23d"; g.beginPath(); g.arc(0, -6, 4, 0, Math.PI * 2); g.fill(); }
      else { g.strokeStyle = "#5a5d55"; g.lineWidth = 2; g.beginPath(); g.moveTo(-5, 6); g.lineTo(5, 10); g.moveTo(5, 6); g.lineTo(-5, 10); g.stroke(); }
    } else {
      const frost = p.type === "frost", dual = p.type === "repeater";
      g.strokeStyle = "#3e843e"; g.lineWidth = 7; g.beginPath(); g.moveTo(0, 22); g.lineTo(0, 35); g.stroke();
      ellipse(g, -14, 30, 13, 6, frost ? "#65b9a0" : "#73b84f"); ellipse(g, 14, 27, 13, 6, frost ? "#7bcdb3" : "#84c95c");
      ellipse(g, -4, -5, 24, 22, frost ? "#8de1ed" : dual ? "#6fae46" : "#78bf4f", frost ? "#3b94ad" : dual ? "#35682c" : "#3b7734");
      ellipse(g, 12, -7, 14, 13, frost ? "#a4ecf4" : dual ? "#8cc961" : "#91d266");
      ellipse(g, 14, -12, 6, 8, frost ? "#c6f7ff" : dual ? "#b6e788" : "#b5e78b"); ellipse(g, 16, -12, 3, 5, "#23351d");
      g.strokeStyle = frost ? "#3b94ad" : dual ? "#35682c" : "#3b7734"; g.lineWidth = 5;
      g.beginPath(); g.moveTo(15, -3); g.lineTo(30, -3); g.stroke();
      if (dual) { g.beginPath(); g.moveTo(15, 5); g.lineTo(30, 5); g.stroke(); }
      g.lineWidth = 3; g.beginPath(); g.moveTo(18, -3); g.lineTo(33, -3); g.stroke();
      if (dual) { g.beginPath(); g.moveTo(18, 5); g.lineTo(33, 5); g.stroke(); }
      ellipse(g, 34, -3, 7, 8, frost ? "#b4f0fa" : dual ? "#a5dd77" : "#9bd873", frost ? "#3b94ad" : dual ? "#35682c" : "#3b7734");
      if (dual) ellipse(g, 34, 5, 6, 7, "#a5dd77", "#35682c");
    }
    g.restore();
    if (!icon && p.hp < p.maxHp * .65) {
      roundRect(g, p.x - 22, p.y + 34, 44, 5, 3, "#14130f55"); roundRect(g, p.x - 22, p.y + 34, 44 * Math.max(0, p.hp / p.maxHp), 5, 3, p.hp / p.maxHp < .3 ? "#ef634b" : "#c8f169");
    }
  }
  function drawZombie(g, z) {
    g.save(); g.translate(z.x, z.y); const walk = Math.sin(z.phase) * 4;
    if (z.flash > 0) g.globalAlpha = .6;
    g.strokeStyle = "#394337"; g.lineWidth = 7; g.lineCap = "round";
    g.beginPath(); g.moveTo(-7, 24); g.lineTo(-10 + walk, 42); g.moveTo(8, 24); g.lineTo(12 - walk, 42); g.stroke();
    g.strokeStyle = "#5d5362"; g.lineWidth = 6; g.beginPath(); g.moveTo(-12, -3); g.lineTo(-25, 11 + walk * .4); g.moveTo(12, -3); g.lineTo(23, 10 - walk * .4); g.stroke();
    roundRect(g, -17, -15, 34, 43, 10, z.kind === "bucket" ? "#726a78" : "#75617a", "#44394b");
    g.fillStyle = "#d8c7a5"; g.beginPath(); g.moveTo(-13, -9); g.lineTo(12, -9); g.lineTo(8, 8); g.lineTo(-8, 8); g.closePath(); g.fill();
    ellipse(g, -2, -29, 20, 22, z.slow > 0 ? "#9bc6c1" : "#a4b58a", "#56664d");
    ellipse(g, -12, -31, 5, 6, "#f4f0d8"); ellipse(g, 7, -31, 5, 6, "#f4f0d8"); ellipse(g, -13, -30, 2, 3, "#282820"); ellipse(g, 6, -30, 2, 3, "#282820");
    g.strokeStyle = "#3f4436"; g.lineWidth = 2; g.beginPath(); g.moveTo(-11, -15); g.lineTo(8, -14); g.stroke(); g.fillStyle = "#eee6cc"; g.fillRect(-7, -15, 4, 5); g.fillRect(2, -15, 4, 5);
    if (z.kind === "cone") { g.fillStyle = "#e98a36"; g.beginPath(); g.moveTo(-18, -43); g.lineTo(-1, -76); g.lineTo(17, -43); g.closePath(); g.fill(); g.strokeStyle = "#bd6029"; g.lineWidth = 3; g.stroke(); roundRect(g, -21, -46, 42, 7, 3, "#f4a24e"); }
    if (z.kind === "bucket") { roundRect(g, -20, -61, 40, 29, 4, "#9aa1a3", "#596164"); roundRect(g, -23, -63, 46, 7, 3, "#c0c6c6"); g.strokeStyle = "#6d7577"; g.beginPath(); g.arc(0, -59, 20, Math.PI, 0); g.stroke(); }
    if (z.slow > 0) { g.strokeStyle = "#a9efff"; g.lineWidth = 2; g.beginPath(); g.moveTo(-18, -48); g.lineTo(-10, -40); g.lineTo(-17, -33); g.stroke(); }
    g.restore();
    if (z.hp < z.maxHp) { roundRect(g, z.x - 20, z.y - 78, 40, 5, 3, "#14130f55"); roundRect(g, z.x - 20, z.y - 78, 40 * Math.max(0, z.hp / z.maxHp), 5, 3, "#ff8060"); }
  }
  function drawSun(g, s) {
    g.save(); g.translate(s.x, s.y); g.rotate(Math.sin(s.phase) * .12);
    g.shadowColor = "#ffe473"; g.shadowBlur = 18;
    for (let i = 0; i < 10; i++) { g.save(); g.rotate(i * Math.PI / 5); g.fillStyle = "#ffd84d"; g.beginPath(); g.moveTo(-4, -15); g.lineTo(0, -28); g.lineTo(4, -15); g.closePath(); g.fill(); g.restore(); }
    ellipse(g, 0, 0, 16, 16, "#ffe36a", "#e7b52c"); g.shadowBlur = 0; ellipse(g, -5, -5, 5, 4, "#fff4b0"); g.restore();
  }
  function drawBackground(g) {
    g.fillStyle = "#89b95b"; g.fillRect(0, 0, W, H);
    // house wall and path
    g.fillStyle = "#d9c9a2"; g.fillRect(0, 0, 125, H); g.fillStyle = "#c4ac7d"; g.fillRect(0, 0, 22, H);
    for (let y = 0; y < H; y += 54) { g.strokeStyle = "#bda67b"; g.lineWidth = 1; g.beginPath(); g.moveTo(23, y); g.lineTo(125, y); g.stroke(); }
    roundRect(g, 46, 218, 61, 150, 6, "#77553d", "#5d3f2c"); ellipse(g, 92, 295, 4, 4, "#e8c566");
    roundRect(g, 34, 172, 85, 29, 5, "#eee5cb", "#ac9976"); g.fillStyle = "#716047"; g.font = "bold 12px sans-serif"; g.textAlign = "center"; g.fillText("HOME", 76, 191);
    // lawn stripes
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      g.fillStyle = (r + c) % 2 ? "#83b653" : "#8dc15c"; g.fillRect(GX + c * CW, GY + r * CH, CW, CH);
    }
    g.fillStyle = "#6c9d45"; g.fillRect(GX, GY, COLS * CW, 4); g.fillRect(GX, GY + ROWS * CH - 4, COLS * CW, 4);
    // right dirt and fence
    g.fillStyle = "#a88658"; g.fillRect(GX + COLS * CW, 0, W - GX - COLS * CW, H);
    g.fillStyle = "#8e6d44"; for (let y = 0; y < H; y += 42) g.fillRect(GX + COLS * CW + 8, y, 14, 24);
    for (let i = 0; i < 14; i++) { const x = GX + 12 + i * 64, y = (i * 83) % 530 + 25; g.fillStyle = i % 3 ? "#f6e6a0" : "#f5f1df"; for (let k = 0; k < 5; k++) { g.save(); g.translate(x, y); g.rotate(k * Math.PI * 2.5 / 5); ellipse(g, 0, -4, 2, 4, g.fillStyle); g.restore(); } ellipse(g, x, y, 2.5, 2.5, "#e7ad35"); }
    // top soil edge
    g.fillStyle = "#759d4d"; g.fillRect(125, 0, W - 125, GY);
    g.fillStyle = "#587d39"; for (let x = 130; x < W; x += 18) { g.beginPath(); g.moveTo(x, GY); g.lineTo(x + 5, GY - 9 - (x % 7)); g.lineTo(x + 10, GY); g.fill(); }
  }
  function drawMowers(g) {
    state.mowers.forEach((alive, r) => {
      const y = cell(r, 0).y + 22; g.save(); g.translate(86, y);
      if (alive) { g.strokeStyle = "#44483e"; g.lineWidth = 3; g.beginPath(); g.moveTo(-8, -6); g.lineTo(-22, -28); g.lineTo(-5, -28); g.stroke(); roundRect(g, -22, -9, 40, 17, 5, "#d64b3e", "#8e2d27"); ellipse(g, -13, 10, 7, 7, "#343832"); ellipse(g, 10, 10, 7, 7, "#343832"); ellipse(g, -13, 10, 3, 3, "#a4a69b"); ellipse(g, 10, 10, 3, 3, "#a4a69b"); }
      else { g.globalAlpha = .18; roundRect(g, -18, -4, 34, 8, 3, "#343832"); }
      g.restore();
    });
  }
  function render() {
    ctx.save(); if (state.shake > 0) ctx.translate((Math.random() - .5) * state.shake * 7, (Math.random() - .5) * state.shake * 7);
    drawBackground(ctx);
    if (state.hover && state.selected) {
      const { r, c } = state.hover, valid = !state.plants.some(p => p.row === r && p.col === c);
      ctx.fillStyle = valid ? "#ffffff35" : "#e54b3b55"; ctx.fillRect(GX + c * CW, GY + r * CH, CW, CH);
      ctx.strokeStyle = valid ? "#f7ffe0" : "#e54b3b"; ctx.lineWidth = 2; ctx.strokeRect(GX + c * CW + 2, GY + r * CH + 2, CW - 4, CH - 4);
      ctx.globalAlpha = .5; const pos = cell(r, c); drawPlant(ctx, { type: state.selected, x: pos.x, y: pos.y, hp: 1, maxHp: 1, born: -99 }, state.time, true); ctx.globalAlpha = 1;
    }
    if (state.hover && state.shovel) {
      const { r, c } = state.hover, target = state.plants.find(p => p.row === r && p.col === c);
      ctx.fillStyle = target ? "#ff6a3d55" : "#ffffff18"; ctx.fillRect(GX + c * CW, GY + r * CH, CW, CH);
      ctx.strokeStyle = target ? "#ff6a3d" : "#ffffff88"; ctx.lineWidth = 2; ctx.strokeRect(GX + c * CW + 2, GY + r * CH + 2, CW - 4, CH - 4);
      if (target) { ctx.strokeStyle = "#ff6a3d"; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(target.x - 22, target.y - 22); ctx.lineTo(target.x + 22, target.y + 22); ctx.moveTo(target.x + 22, target.y - 22); ctx.lineTo(target.x - 22, target.y + 22); ctx.stroke(); }
    }
    const actors = [...state.plants.map(p => ({ y: p.y, draw: () => drawPlant(ctx, p, state.time) })), ...state.zombies.map(z => ({ y: z.y, draw: () => drawZombie(ctx, z) }))].sort((a, b) => a.y - b.y);
    actors.forEach(a => a.draw());
    state.shots.forEach(s => { ellipse(ctx, s.x, s.y, 7, 7, s.frost ? "#a9edff" : "#a8df68", s.frost ? "#4c9bb5" : "#56863b"); });
    state.suns.forEach(s => drawSun(ctx, s));
    drawMowers(ctx);
    state.particles.forEach(p => { ctx.globalAlpha = Math.max(0, p.life / p.max); ctx.fillStyle = p.color; ctx.fillRect(p.x, p.y, p.size, p.size); }); ctx.globalAlpha = 1;
    state.texts.forEach(t => { ctx.globalAlpha = Math.min(1, t.life * 2); ctx.fillStyle = t.color; ctx.font = "bold 17px sans-serif"; ctx.textAlign = "center"; ctx.strokeStyle = "#ffffffbb"; ctx.lineWidth = 3; ctx.strokeText(t.text, t.x, t.y); ctx.fillText(t.text, t.x, t.y); }); ctx.globalAlpha = 1;
    ctx.restore();
  }
  function frame(now) {
    const dt = Math.min(.05, (now - last) / 1000); last = now;
    if (state.running && !state.paused) update(dt);
    render(); raf = requestAnimationFrame(frame);
  }
  function pointFromEvent(e) {
    const r = canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left) * W / r.width, y: (e.clientY - r.top) * H / r.height };
  }
  canvas.addEventListener("pointermove", e => {
    const p = pointFromEvent(e), c = Math.floor((p.x - GX) / CW), r = Math.floor((p.y - GY) / CH);
    state.hover = r >= 0 && r < ROWS && c >= 0 && c < COLS ? { r, c } : null;
  });
  canvas.addEventListener("pointerleave", () => state.hover = null);
  canvas.addEventListener("pointerdown", e => {
    e.preventDefault(); beep(520, .02); const p = pointFromEvent(e);
    const sun = state.suns.filter(s => distance(s, p) < 33).sort((a, b) => distance(a, p) - distance(b, p))[0];
    if (sun && !state.shovel) { collectSun(sun); return; }
    const c = Math.floor((p.x - GX) / CW), r = Math.floor((p.y - GY) / CH);
    if (state.shovel) { removePlant(r, c); return; }
    plantAt(r, c);
  });
  $("#startBtn").onclick = startGame;
  document.querySelectorAll("#waveMode .mode-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#waveMode .mode-btn").forEach(b => b.classList.toggle("on", b === btn));
      beep(480, .04);
    });
  });
  $("#pauseBtn").addEventListener("click", togglePause);
  $("#restartBtn").addEventListener("click", () => { if (state.running && !confirm("确定重新开始本局吗？")) return; startGame(); });
  $("#waveBtn").addEventListener("click", () => startWave(true));
  $("#shovelBtn").addEventListener("click", () => { if (!state.running || state.paused || state.over) return; setShovel(!state.shovel); beep(420, .05); });
  document.addEventListener("keydown", e => {
    if (e.code === "Space") { e.preventDefault(); togglePause(); }
    const t = TYPES.find(t => t.key === e.key); if (t) selectPlant(t.id);
    if (e.key.toLowerCase() === "x") { if (state.running && !state.paused && !state.over) { setShovel(!state.shovel); beep(420, .05); } }
    if (e.key === "Escape") { state.selected = null; setShovel(false); }
  });
  document.addEventListener("visibilitychange", () => { if (document.hidden && state.running && !state.paused) togglePause(); });
  makeCards(); updateHUD(); raf = requestAnimationFrame(frame);

  // Test hooks are available only with ?test; no cheat controls in normal play.
  if (/[?&]test/.test(location.search)) window.__garden = { state, startGame, startWave, spawnZombie, addSun, plantAt, selectPlant, removePlant, setShovel, update, collectSun, TYPES, buildWave };
})();
