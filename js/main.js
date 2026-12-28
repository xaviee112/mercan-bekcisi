// =========================================================================
// MERCAN BEKÇİSİ — ana oyun mantığı (giriş, ekonomi, yapay zekâ, UI, döngü)
// Unity karşılığı: GameManager + PlayerController + HelperAI + UIManager
// =========================================================================
import { SoundEngine } from "./audio.js";
import { SaveManager } from "./storage.js";
import { Renderer } from "./render.js";

const $ = id => document.getElementById(id);

async function boot() {
  try {
    const res = await fetch("config/game_data.json", { cache: "no-cache" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    startGame(await res.json());
  } catch (err) {
    console.error(err);
    const box = $("loadError");
    box.hidden = false;
    box.innerHTML = "Oyun verisi yüklenemedi.<br>Dosyayı <b>file://</b> ile değil, yerel bir sunucuyla açın:<br><code>python3 -m http.server 8080</code>";
  }
}
boot();

function startGame(cfg) {
  const S = cfg.settings, T = cfg.tuning, PL = T.player, MG = T.magnet, DA = T.dash, CB = T.combo, EC = T.economy, SP = T.spawn, ST = T.station, JO = T.joystick;
  const WORLD = S.worldSize;

  // ---------- durum ----------
  const save = new SaveManager(cfg);
  let state = save.load();
  const sfx = new SoundEngine();
  sfx.setMuted(state.settings.muted);
  const canvas = $("game");
  const renderer = new Renderer(canvas, cfg);

  const player = { x: PL.startX, y: PL.startY, vx: 0, vy: 0, angle: -Math.PI / 2, dashEnergy: DA.max, dashTimer: 0, tailPhase: 0, zoom: 1 };
  const view = { W: 0, H: 0, cx: 0, cy: 0, zoom: 1, camX: PL.startX, camY: PL.startY, topH: 70, bottomH: 150 };
  const mouse = { x: 0, y: 0, active: false, down: false };
  const touch = { id: null, active: false, ox: 0, oy: 0, x: 0, y: 0 };
  const keys = { left: false, right: false, up: false, down: false };
  const fx = { active: false, dx: 1, dy: 0, f: 0 };

  let combo = 0, comboTimer = 0, time = 0;
  let trashes = [], particles = [], floats = [], helpers = [];
  let uiDirty = true, uiTimer = 0, lastTap = 0, lastTapX = 0, lastTapY = 0;
  let activeTab = "upgrades", saveWarned = false;

  // ---------- türetilmiş değerler ----------
  const getBiome = () => cfg.biomes[state.currentBiome];
  const getPlayerRadius = () => PL.baseRadius + (state.upgrades.tier - 1) * PL.radiusPerTier;
  const getSpeed = () => PL.baseSpeed + (state.upgrades.speed - 1) * PL.speedPerLevel;
  const getMagnetRange = () => MG.baseRange + (state.upgrades.magnet - 1) * MG.perLevel;
  const getValueMult = () => getBiome().mult * (1 + state.pearls * EC.pearlBonus) * (1 + (state.upgrades.value - 1) * EC.valuePerLevel);
  const getUpgradeCost = u => Math.floor(u.baseCost * Math.pow(u.mult, state.upgrades[u.id] - 1));
  const getHelperCost = h => Math.floor(h.baseCost * Math.pow(h.mult, state.helpers[h.id]));
  const prestigeGain = () => Math.max(1, Math.floor(Math.sqrt(state.runCollected / EC.prestigeDivisor)));
  const canPrestige = () => state.biomeCollected[0] >= cfg.biomes[0].goal;

  // =======================================================================
  // ÇÖP DOĞURMA
  // =======================================================================
  /** Bölgenin çöp havuzu; oyuncunun seviyesi hiç yenebilir çöp bırakmıyorsa takılmayı önler. */
  function pickTrashDef() {
    const b = getBiome(), pt = state.upgrades.tier;
    const inBiome = cfg.trashTypes.filter(t => t.tier >= b.minTier && t.tier <= b.maxTier);
    const eatable = inBiome.filter(t => t.tier <= pt);
    let pool;
    if (eatable.length) {
      pool = Math.random() < SP.eatableBias ? eatable : inBiome;
    } else {
      // Bu bölge şu anki çenene fazla büyük: en büyük yenebilir kademeden "yüzey çöpü" karıştır
      const lower = cfg.trashTypes.filter(t => t.tier <= pt);
      const top = lower.reduce((m, t) => Math.max(m, t.tier), 1);
      pool = Math.random() < 0.6 ? lower.filter(t => t.tier === top) : inBiome;
    }
    return pool[Math.floor(Math.random() * pool.length)] || cfg.trashTypes[0];
  }

  function pickSpawnNear(minR = SP.nearMin, maxR = SP.nearMax) {
    const lim = WORLD * 0.46;
    const speed = Math.hypot(player.vx, player.vy);
    for (let i = 0; i < 12; i++) {
      // Hareket halindeyken %60 ön görüş yayına, %40 tüm çevreye yoğunlaş
      const forward = speed > 25 && i < 6 && Math.random() < 0.6;
      const a = forward
        ? player.angle + (Math.random() - 0.5) * Math.PI * 1.15
        : Math.random() * Math.PI * 2;
      const d = minR + Math.sqrt(Math.random()) * (maxR - minR);
      const x = player.x + Math.cos(a) * d;
      const y = player.y + Math.sin(a) * d;
      if (Math.abs(x) <= lim && Math.abs(y) <= lim) return { x, y };
    }
    // Kenardaysa dünya merkezine doğru yakında doğur
    const a = Math.atan2(-player.y, -player.x) + (Math.random() - 0.5) * 1.6;
    const d = minR + Math.random() * (maxR - minR);
    return {
      x: Math.max(-lim, Math.min(lim, player.x + Math.cos(a) * d)),
      y: Math.max(-lim, Math.min(lim, player.y + Math.sin(a) * d))
    };
  }

  function spawnTrash(near = true) {
    const def = pickTrashDef(), lim = WORLD * 0.46;
    let x = 0, y = 0;
    if (near) {
      ({ x, y } = pickSpawnNear(SP.nearMin, SP.nearMax));
    } else {
      x = (Math.random() * 2 - 1) * lim;
      y = (Math.random() * 2 - 1) * lim;
    }
    trashes.push({
      def, x, y, rot: Math.random() * Math.PI * 2, bob: Math.random() * Math.PI * 2,
      golden: Math.random() < EC.goldenChance, lockFlash: 0, bounceCd: 0, dead: false, claim: null
    });
  }

  function refillTrashes(reset = false) {
    if (reset) {
      trashes = [];
      // Başlangıçta ekranın hemen içi ve çevresi yoğun çöp kümesiyle dolsun
      const startN = Math.min(S.maxActiveTrash, SP.startNear);
      for (let i = 0; i < startN; i++) {
        spawnTrash(true);
        const t = trashes[trashes.length - 1];
        const p = pickSpawnNear(85, SP.nearMax);
        t.x = p.x; t.y = p.y;
      }
    }
    // Kalan çöplerin büyük bölümü görüş çevresinin orta halkasında, geri kalanı dünyada
    while (trashes.length < S.maxActiveTrash) {
      const midRing = Math.random() < 0.72;
      spawnTrash(midRing);
      if (midRing) {
        const t = trashes[trashes.length - 1];
        const p = pickSpawnNear(SP.nearMin, SP.nearMax * 1.45);
        t.x = p.x; t.y = p.y;
      }
    }
    for (const h of helpers) h.target = null;
  }

  // =======================================================================
  // YARDIMCI DOSTLAR
  // =======================================================================
  function makeHelper(def, i) {
    return {
      def, x: player.x + (Math.random() - 0.5) * 160, y: player.y + (Math.random() - 0.5) * 160,
      angle: Math.random() * Math.PI * 2, phase: Math.random() * Math.PI * 2,
      seed: (i * 0.37) % 1, idle: Math.random() * Math.PI * 2, target: null
    };
  }
  /** Mevcut dostları koru, yalnızca fark kadar ekle/çıkar (satın alımda hepsi ışınlanmasın). */
  function syncHelperEntities() {
    const next = [];
    for (const def of cfg.helpers) {
      const have = helpers.filter(h => h.def.id === def.id), want = state.helpers[def.id] || 0;
      for (let i = 0; i < want; i++) next.push(have[i] || makeHelper(def, next.length));
    }
    helpers = next;
    for (const t of trashes) t.claim = null;
    for (const h of helpers) h.target = null;
  }
  function pickHelperTarget(h) {
    let best = null, bd = Infinity, free = null, fd = Infinity;
    for (const t of trashes) {
      if (t.def.tier > h.def.maxTier) continue;
      const d = (t.x - h.x) ** 2 + (t.y - h.y) ** 2;
      if (d < bd) { bd = d; best = t; }
      const taken = t.claim && t.claim !== h && t.claim.target === t;
      if (!taken && d < fd) { fd = d; free = t; }
    }
    const pick = free || best; // herkes aynı çöpe yığılmasın; boşta çöp yoksa en yakına git
    if (pick) pick.claim = h;
    return pick;
  }

  // =======================================================================
  // TOPLAMA & EKONOMİ
  // =======================================================================
  function collectTrash(t, byHelper) {
    const idx = trashes.indexOf(t);
    if (idx === -1) return;
    t.dead = true;
    const goldenMult = t.golden ? EC.goldenMultiplier : 1;
    if (!byHelper) { combo = Math.min(combo + 1, CB.max); comboTimer = CB.window; }
    const comboMult = byHelper ? 1 : 1 + combo * CB.bonusPerStack;
    const gain = Math.max(1, Math.round(t.def.value * getValueMult() * goldenMult * comboMult));
    state.shells += gain; state.totalCollected++; state.runCollected++;
    const bi = state.currentBiome, goal = getBiome().goal;
    state.biomeCollected[bi]++;
    if (state.biomeCollected[bi] === goal) showToast(`🌊 ${getBiome().name} temizlendi!` + (bi === 0 ? " Büyük Akıntı hazır." : ""));
    if (!byHelper) {
      player.dashEnergy = Math.min(DA.max, player.dashEnergy + DA.gainBase + state.upgrades.dash * DA.gainPerLevel);
      if (t.golden) sfx.playGolden(); else sfx.playPop(combo);
    }
    if (floats.length > 40) floats.shift();
    floats.push({ x: t.x, y: t.y - 8, text: (t.golden ? "✨ +" : "+") + formatNum(gain), color: t.golden ? "#ffd166" : "#a8ffea", life: 0.9 });
    const n = t.golden ? 12 : byHelper ? 3 : 6;
    for (let i = 0; i < n && particles.length < 260; i++) {
      const a = Math.random() * Math.PI * 2;
      particles.push({ x: t.x, y: t.y, vx: Math.cos(a) * (40 + Math.random() * 80), vy: Math.sin(a) * (40 + Math.random() * 80), r: 2.5 + Math.random() * 3.5, life: 0.45, color: t.golden ? "#ffd166" : t.def.color });
    }
    trashes.splice(idx, 1);
    spawnTrash(true);
    uiDirty = true;
  }

  function tryDash() {
    if (player.dashEnergy < DA.cost || player.dashTimer > 0) return;
    player.dashEnergy -= DA.cost; player.dashTimer = DA.duration; sfx.playDash();
    const pr = getPlayerRadius();
    for (let i = 0; i < 10; i++) {
      particles.push({
        x: player.x - Math.cos(player.angle) * pr, y: player.y - Math.sin(player.angle) * pr,
        vx: -Math.cos(player.angle) * (80 + Math.random() * 120) + (Math.random() - 0.5) * 60,
        vy: -Math.sin(player.angle) * (80 + Math.random() * 120) + (Math.random() - 0.5) * 60,
        r: 3 + Math.random() * 5, life: 0.55, color: "#bff6ff"
      });
    }
  }

  // =======================================================================
  // SATIN ALMA / BÖLGE / PRESTİJ
  // =======================================================================
  function buyUpgrade(id) {
    const u = cfg.upgrades.find(x => x.id === id);
    if (!u || state.upgrades[id] >= u.max) return;
    const cost = getUpgradeCost(u);
    if (state.shells < cost) return;
    state.shells -= cost; state.upgrades[id]++;
    sfx.playBuy();
    showToast(id === "tier" ? `Tebrikler! Artık Tier ${state.upgrades.tier} çöpler açık!` : `${u.name} Lv ${state.upgrades[id]} oldu!`);
    save.save(state); refreshAll();
  }
  function buyHelper(id) {
    const h = cfg.helpers.find(x => x.id === id);
    if (!h || state.helpers[id] >= h.max) return;
    const cost = getHelperCost(h);
    if (state.shells < cost) return;
    state.shells -= cost; state.helpers[id]++;
    syncHelperEntities(); sfx.playBuy();
    showToast(`${h.name} sürüye katıldı!`);
    save.save(state); refreshAll();
  }
  function selectBiome(id) {
    const b = cfg.biomes[id];
    if (state.unlockedBiomes[id]) {
      if (state.currentBiome === id) return;
      state.currentBiome = id;
      showToast(`${b.name} bölgesine geçildi!`);
    } else if (state.shells >= b.unlockCost) {
      state.shells -= b.unlockCost; state.unlockedBiomes[id] = true; state.currentBiome = id;
      sfx.playBuy(); showToast(`Yeni bölge açıldı: ${b.name}!`);
    } else return;
    refillTrashes(true); renderer.setBiome(b);
    save.save(state); refreshAll();
  }
  function doPrestige() {
    if (!canPrestige()) return;
    const earned = prestigeGain();
    if (!confirm(`Büyük Akıntı: tüm ilerleme sıfırlanır, kalıcı +${earned} İnci kazanırsın. Devam?`)) return;
    const fresh = save.fresh();
    state = Object.assign(fresh, { pearls: state.pearls + earned, totalCollected: state.totalCollected, settings: state.settings });
    resetWorld();
    sfx.playPrestige();
    showToast(`Büyük Akıntı! +${earned} kalıcı İnci kazandın!`);
    save.save(state);
  }
  /** Durum değiştikten sonra dünyayı baştan kurar (prestij / sıfırlama). */
  function resetWorld() {
    player.x = PL.startX; player.y = PL.startY; player.vx = player.vy = 0; player.dashEnergy = DA.max; player.dashTimer = 0;
    combo = 0; comboTimer = 0; particles = []; floats = []; helpers = [];
    syncHelperEntities(); refillTrashes(true);
    renderer.setBiome(getBiome());
    sfx.setMuted(state.settings.muted);
    $("audioBtn").textContent = state.settings.muted ? "🔇" : "🔊";
    buildShop(); updateHUD();
  }

  // =======================================================================
  // UI — değişim algılamalı (DOM'u her karede yeniden kurmaz)
  // =======================================================================
  const dom = {
    shells: $("shells"), pearlWrap: $("pearlWrap"), pearls: $("pearls"), pearlBonus: $("pearlBonus"),
    biomeName: $("biomeName"), biomePct: $("biomePct"), biomeBar: $("biomeBar"), subMeta: $("subMeta"),
    dashBar: $("dashBar"), dashBtn: $("dashBtn"), comboBadge: $("comboBadge"), toast: $("toast"),
    panel: $("shopPanel"), tabs: $("tabsBar"), hudTop: $("hudTop"), hudBottom: $("hudBottom")
  };
  const cache = {};
  const setText = (k, el, v) => { if (cache[k] !== v) { cache[k] = v; el.textContent = v; } };

  function formatNum(n) {
    if (n >= 1e15) return (n / 1e15).toFixed(2) + "Qa";
    if (n >= 1e12) return (n / 1e12).toFixed(2) + "T";
    if (n >= 1e9) return (n / 1e9).toFixed(2) + "B";
    if (n >= 1e6) return (n / 1e6).toFixed(2) + "M";
    if (n >= 1e4) return (n / 1e3).toFixed(1) + "K";
    return Math.floor(n).toLocaleString("tr-TR");
  }

  let toastTimer = null;
  function showToast(msg) {
    dom.toast.textContent = msg; dom.toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => dom.toast.classList.remove("show"), 2400);
  }

  function updateHUD() {
    const b = getBiome(), col = state.biomeCollected[b.id], pct = Math.min(100, Math.floor((col / b.goal) * 100));
    setText("shells", dom.shells, formatNum(state.shells));
    setText("bname", dom.biomeName, b.name);
    setText("bpct", dom.biomePct, "%" + pct);
    if (cache.bar !== pct) { cache.bar = pct; dom.biomeBar.style.width = pct + "%"; }
    setText("meta", dom.subMeta, `Tier ${state.upgrades.tier} • ${formatNum(col)} / ${formatNum(b.goal)} atık • x${getValueMult().toFixed(1)}`);
    const showPearls = state.pearls > 0;
    if (cache.pw !== showPearls) { cache.pw = showPearls; dom.pearlWrap.hidden = !showPearls; }
    setText("pearls", dom.pearls, String(state.pearls));
    setText("pbonus", dom.pearlBonus, String(Math.round(state.pearls * EC.pearlBonus * 100)));
    const comboOn = combo > 1 && comboTimer > 0;
    if (comboOn) setText("combo", dom.comboBadge, `x${(1 + combo * CB.bonusPerStack).toFixed(2)} KOMBO`);
    if (cache.comboOn !== comboOn) { cache.comboOn = comboOn; dom.comboBadge.classList.toggle("active", comboOn); }
  }

  function updateDashUI() {
    const pct = Math.round((player.dashEnergy / DA.max) * 100);
    if (cache.dash !== pct) { cache.dash = pct; dom.dashBar.style.width = pct + "%"; }
    const ready = player.dashEnergy >= DA.cost;
    if (cache.ready !== ready) { cache.ready = ready; dom.dashBtn.classList.toggle("ready", ready); }
  }

  // ---- mağaza: kartlar bir kez kurulur, sadece değişen alanlar güncellenir ----
  let cards = [];
  function makeCard() {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "upg-btn";
    btn.innerHTML = `<div class="upg-title"><span class="n"></span><span class="upg-lvl"></span></div><div class="upg-desc"></div><div class="upg-foot"></div>`;
    return { btn, n: btn.querySelector(".n"), lvl: btn.querySelector(".upg-lvl"), desc: btn.querySelector(".upg-desc"), foot: btn.querySelector(".upg-foot"), c: {} };
  }
  function paint(card, v) {
    const c = card.c;
    if (c.n !== v.n) { c.n = v.n; card.n.textContent = v.n; }
    if (c.lvl !== v.lvl) { c.lvl = v.lvl; card.lvl.textContent = v.lvl; }
    if (c.desc !== v.desc) { c.desc = v.desc; card.desc.textContent = v.desc; }
    if (c.foot !== v.foot) { c.foot = v.foot; card.foot.textContent = v.foot; }
    if (c.hl !== v.hl) { c.hl = v.hl; card.btn.classList.toggle("can-buy", v.hl); }
    if (c.dis !== v.dis) { c.dis = v.dis; card.btn.disabled = v.dis; }
  }
  function addCard(onClick, update) {
    const card = makeCard();
    card.btn.addEventListener("click", onClick);
    card.update = () => paint(card, update());
    dom.panel.appendChild(card.btn);
    cards.push(card);
  }
  function buildShop() {
    dom.panel.replaceChildren(); cards = [];
    if (activeTab === "upgrades") {
      cfg.upgrades.forEach(u => addCard(() => buyUpgrade(u.id), () => {
        const lvl = state.upgrades[u.id], maxed = lvl >= u.max, cost = getUpgradeCost(u), can = !maxed && state.shells >= cost;
        return { n: u.name, lvl: maxed ? "MAX" : "Sv " + lvl, desc: u.desc, foot: maxed ? "Tamamlandı" : "🐚 " + formatNum(cost), hl: can, dis: !can };
      }));
    } else if (activeTab === "helpers") {
      cfg.helpers.forEach(h => addCard(() => buyHelper(h.id), () => {
        const cnt = state.helpers[h.id], maxed = cnt >= h.max, cost = getHelperCost(h), can = !maxed && state.shells >= cost;
        return { n: h.name, lvl: "x" + cnt, desc: h.desc, foot: maxed ? "MAX" : "🐚 " + formatNum(cost), hl: can, dis: !can };
      }));
    } else {
      cfg.biomes.forEach(b => addCard(() => selectBiome(b.id), () => {
        const unlocked = state.unlockedBiomes[b.id], current = state.currentBiome === b.id, afford = state.shells >= b.unlockCost;
        return { n: b.name, lvl: current ? "Burada" : "x" + b.mult, desc: `Tier ${b.minTier}-${b.maxTier} • Hedef ${formatNum(b.goal)}`, foot: unlocked ? (current ? "✔" : "Git") : "🐚 " + formatNum(b.unlockCost), hl: current || (!unlocked && afford), dis: !unlocked && !afford };
      }));
      addCard(doPrestige, () => {
        const can = canPrestige();
        return { n: "Büyük Akıntı", lvl: "Prestij", desc: can ? `Sıfırla, +${prestigeGain()} kalıcı İnci kazan` : `Önce ${cfg.biomes[0].name}'nı temizle`, foot: can ? "🦪 Hazır!" : "Kilitli", hl: can, dis: !can };
      });
    }
    refreshShop();
  }
  const refreshShop = () => { for (const c of cards) c.update(); };
  function refreshAll() { updateHUD(); refreshShop(); uiDirty = false; }

  document.querySelectorAll("[data-tab]").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("[data-tab]").forEach(x => x.classList.remove("active"));
      btn.classList.add("active"); activeTab = btn.dataset.tab; buildShop();
    });
  });
  $("toggleShopBtn").addEventListener("click", e => {
    const hidden = dom.panel.classList.toggle("hidden");
    dom.tabs.style.display = hidden ? "none" : "flex";
    e.currentTarget.textContent = hidden ? "Menü ▴" : "Gizle ▾";
  });
  $("audioBtn").addEventListener("click", e => {
    sfx.init(); state.settings.muted = !state.settings.muted; sfx.setMuted(state.settings.muted);
    e.currentTarget.textContent = state.settings.muted ? "🔇" : "🔊"; save.save(state);
  });
  $("resetBtn").addEventListener("click", () => {
    if (!confirm("Tüm kayıt ve ilerleme sıfırlansın mı?")) return;
    save.clear(); state = save.fresh(); resetWorld(); save.save(state); showToast("Oyun sıfırlandı.");
  });
  dom.dashBtn.addEventListener("pointerdown", e => { e.preventDefault(); sfx.init(); tryDash(); });
  $("audioBtn").textContent = state.settings.muted ? "🔇" : "🔊";

  // =======================================================================
  // YERLEŞİM — HUD yüksekliğine göre oyun alanının merkezini kaydır
  // =======================================================================
  let DPR = 1;
  function measureLayout() {
    const tr = dom.hudTop.getBoundingClientRect(), br = dom.hudBottom.getBoundingClientRect();
    view.topH = tr.bottom; view.bottomH = Math.max(0, view.H - br.top);
    document.documentElement.style.setProperty("--top-h", Math.ceil(tr.bottom) + "px");
    let top = view.topH + 6, bottom = view.H - view.bottomH - 6;
    if (bottom - top < view.H * 0.3) { top = 0; bottom = view.H; } // HUD ekranı yutarsa tam ekran ortala
    view.cx = view.W / 2; view.cy = (top + bottom) / 2;
  }
  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    view.W = window.innerWidth; view.H = window.innerHeight;
    renderer.resize(view.W, view.H, DPR);
    measureLayout();
  }
  window.addEventListener("resize", resize);
  window.addEventListener("orientationchange", () => setTimeout(resize, 150));
  if ("ResizeObserver" in window) {
    const ro = new ResizeObserver(measureLayout);
    ro.observe(dom.hudTop); ro.observe(dom.hudBottom);
  }

  // =======================================================================
  // GİRDİLER — fare (imleci takip), dokunmatik (kayan joystick), klavye
  // =======================================================================
  canvas.addEventListener("pointerdown", e => {
    sfx.init();
    if (e.pointerType === "touch") {
      if (touch.id !== null) return;
      touch.id = e.pointerId; touch.active = true;
      touch.ox = touch.x = e.clientX; touch.oy = touch.y = e.clientY;
      const now = performance.now();
      // çift dokunuş = dash (tek dokunuş artık dash harcamaz)
      if (now - lastTap < JO.doubleTapMs && Math.hypot(e.clientX - lastTapX, e.clientY - lastTapY) < 60) { tryDash(); lastTap = 0; }
      else { lastTap = now; lastTapX = e.clientX; lastTapY = e.clientY; }
    } else {
      mouse.x = e.clientX; mouse.y = e.clientY; mouse.active = true; mouse.down = true;
      if (e.button === 0) tryDash();
    }
  });
  canvas.addEventListener("pointermove", e => {
    if (e.pointerType === "touch") {
      if (e.pointerId === touch.id) { touch.x = e.clientX; touch.y = e.clientY; }
    } else { mouse.x = e.clientX; mouse.y = e.clientY; mouse.active = true; }
  });
  canvas.addEventListener("pointerleave", e => { if (e.pointerType !== "touch") { mouse.active = false; mouse.down = false; } });
  const endPointer = e => {
    if (e.pointerType === "touch") { if (e.pointerId === touch.id) { touch.id = null; touch.active = false; } }
    else mouse.down = false;
  };
  window.addEventListener("pointerup", endPointer);
  window.addEventListener("pointercancel", endPointer);
  window.addEventListener("blur", () => { keys.left = keys.right = keys.up = keys.down = false; mouse.down = false; });

  const KEYMAP = { ArrowLeft: "left", KeyA: "left", ArrowRight: "right", KeyD: "right", ArrowUp: "up", KeyW: "up", ArrowDown: "down", KeyS: "down" };
  window.addEventListener("keydown", e => {
    sfx.init();
    if (KEYMAP[e.code]) { keys[KEYMAP[e.code]] = true; e.preventDefault(); }
    if (e.code === "Space") { e.preventDefault(); if (!e.repeat) tryDash(); }
    const m = /^Digit([1-9])$/.exec(e.code);
    if (m && cfg.upgrades[Number(m[1]) - 1]) buyUpgrade(cfg.upgrades[Number(m[1]) - 1].id);
  });
  window.addEventListener("keyup", e => { if (KEYMAP[e.code]) keys[KEYMAP[e.code]] = false; });

  /** Hareket niyeti: {x,y,f} (birim yön + 0..1 şiddet) veya null. */
  function getIntent() {
    const kx = (keys.right ? 1 : 0) - (keys.left ? 1 : 0), ky = (keys.down ? 1 : 0) - (keys.up ? 1 : 0);
    if (kx || ky) { const n = Math.hypot(kx, ky); return { x: kx / n, y: ky / n, f: 1 }; }
    if (touch.active) {
      let dx = touch.x - touch.ox, dy = touch.y - touch.oy, d = Math.hypot(dx, dy);
      if (d > JO.radius * 1.5) { // joystick merkezi parmağı takip eder (kayan joystick)
        const k = (d - JO.radius * 1.5) / d; touch.ox += dx * k; touch.oy += dy * k;
        dx = touch.x - touch.ox; dy = touch.y - touch.oy; d = Math.hypot(dx, dy);
      }
      if (d > JO.deadzone) return { x: dx / d, y: dy / d, f: Math.min(1, (d - JO.deadzone) / (JO.radius - JO.deadzone)) };
      return null;
    }
    if (mouse.active) {
      const pt = renderer.screenToWorld && renderer.screenToWorld(mouse.x, mouse.y);
      const wx = pt ? pt.x : view.camX + (mouse.x - view.cx) / player.zoom;
      const wy = pt ? pt.y : view.camY + (mouse.y - view.cy) / player.zoom;
      const dx = wx - player.x, dy = wy - player.y, d = Math.hypot(dx, dy);
      if (d > 8) return { x: dx / d, y: dy / d, f: Math.min(1, d / 90) };
    }
    return null;
  }

  // =======================================================================
  // GÜNCELLEME
  // =======================================================================
  function update(dt) {
    time += dt;
    renderer.tick(dt);

    // akıntılar
    let curX = 0, curY = 0, inCurrent = false;
    for (const c of cfg.currents) {
      const px = player.x - c.x, py = player.y - c.y;
      const proj = px * c.dx + py * c.dy, perp = Math.abs(-px * c.dy + py * c.dx);
      if (proj >= 0 && proj <= c.len && perp <= c.width * 0.55) { curX += c.dx * PL.currentForce; curY += c.dy * PL.currentForce; inCurrent = true; }
    }

    // hareket
    const intent = getIntent(), dashing = player.dashTimer > 0, spd = getSpeed() * (dashing ? PL.dashSpeedMult : 1);
    let tvx = 0, tvy = 0;
    if (intent) {
      tvx = intent.x * spd * intent.f; tvy = intent.y * spd * intent.f; player.angle = Math.atan2(intent.y, intent.x);
    } else if (dashing) { tvx = Math.cos(player.angle) * spd; tvy = Math.sin(player.angle) * spd; }
    const k = Math.min(1, dt * PL.accel);
    player.vx += (tvx + curX - player.vx) * k;
    player.vy += (tvy + curY - player.vy) * k;
    player.x += player.vx * dt; player.y += player.vy * dt;
    const lim = WORLD * 0.47;
    player.x = Math.max(-lim, Math.min(lim, player.x)); player.y = Math.max(-lim, Math.min(lim, player.y));

    if (dashing) player.dashTimer -= dt;
    let regen = DA.baseRegen + state.upgrades.dash * DA.regenPerLevel;
    if (Math.hypot(player.x - ST.x, player.y - ST.y) < ST.radius) regen += ST.dashRefillPerSecond; // geri dönüşüm istasyonu
    player.dashEnergy = Math.min(DA.max, player.dashEnergy + regen * dt);
    player.tailPhase += dt * (6 + Math.hypot(player.vx, player.vy) * 0.032);

    // kamera
    const targetZoom = dashing || inCurrent ? 0.86 : 1 - (state.upgrades.tier - 1) * PL.zoomPerTier;
    player.zoom += (targetZoom - player.zoom) * Math.min(1, dt * 3.5);
    view.zoom = player.zoom;
    view.camX += (player.x - view.camX) * Math.min(1, dt * 6);
    view.camY += (player.y - view.camY) * Math.min(1, dt * 6);

    if (comboTimer > 0) { comboTimer -= dt; if (comboTimer <= 0) { combo = 0; uiDirty = true; } }

    // yön göstergesi (dokunma / fare basılı)
    fx.active = !!intent && (touch.active || mouse.down);
    if (intent) { fx.dx = intent.x; fx.dy = intent.y; fx.f = intent.f; }

    // çöp etkileşimi + mıknatıs + çok uzak çöpleri görüş çevresine geri taşıma
    const pr = getPlayerRadius(), mag = getMagnetRange(), tier = state.upgrades.tier;
    const despawnDist = SP.despawnDist || 1050;
    let recycled = 0;
    for (let i = trashes.length - 1; i >= 0; i--) {
      const t = trashes[i];
      if (t.lockFlash > 0) t.lockFlash -= dt;
      if (t.bounceCd > 0) t.bounceCd -= dt;
      const dx = player.x - t.x, dy = player.y - t.y, d = Math.hypot(dx, dy) || 0.001;
      if (d > despawnDist && recycled < 4 && (!t.claim || t.claim.target !== t)) {
        const p = pickSpawnNear(SP.nearMin, SP.nearMax);
        t.x = p.x; t.y = p.y; t.def = pickTrashDef();
        t.golden = Math.random() < EC.goldenChance;
        t.lockFlash = 0; t.bounceCd = 0; t.claim = null;
        recycled++;
        continue;
      }
      const canEat = t.def.tier <= tier;
      if (canEat && d < mag + pr) { t.x += (dx / d) * MG.pullSpeed * dt; t.y += (dy / d) * MG.pullSpeed * dt; }
      if (d < pr + t.def.radius * 0.72) {
        if (canEat) collectTrash(t, false);
        else if (t.bounceCd <= 0) { // titreme olmasın: bekleme süreli geri tepme
          t.lockFlash = 0.6; t.bounceCd = 0.3;
          player.vx -= (dx / d) * 180; player.vy -= (dy / d) * 180;
        }
      }
    }

    // yardımcı dostlar
    for (const h of helpers) {
      if (h.target && h.target.dead) h.target = null;
      if (!h.target) h.target = pickHelperTarget(h);
      let tx, ty, sp = h.def.speed;
      if (h.target) { tx = h.target.x; ty = h.target.y; }
      else { // hedef yoksa oyuncunun çevresinde dolaş (boşta donup kalmasın)
        h.idle += dt * 0.5;
        const ring = 70 + h.seed * 80; tx = player.x + Math.cos(h.idle + h.seed * 6) * ring; ty = player.y + Math.sin(h.idle + h.seed * 6) * ring; sp *= 0.6;
      }
      const dx = tx - h.x, dy = ty - h.y, d = Math.hypot(dx, dy) || 0.001;
      if (d > 6) { h.angle = Math.atan2(dy, dx); h.x += (dx / d) * sp * dt; h.y += (dy / d) * sp * dt; }
      h.phase += dt * 8;
      if (h.target && d < h.def.radius + h.target.def.radius * 0.7) collectTrash(h.target, true);
    }

    // parçacıklar
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i]; p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt;
      if (p.life <= 0) { particles[i] = particles[particles.length - 1]; particles.pop(); }
    }
    for (let i = floats.length - 1; i >= 0; i--) {
      const f = floats[i]; f.y -= 38 * dt; f.life -= dt;
      if (f.life <= 0) floats.splice(i, 1);
    }

    // UI: sadece değiştiyse, saniyede en fazla ~8 kez; DOM yeniden kurulmaz
    uiTimer += dt;
    if (uiTimer >= 0.12) { uiTimer = 0; if (uiDirty) { uiDirty = false; updateHUD(); refreshShop(); } }
    updateDashUI();
  }

  // =======================================================================
  // ANA DÖNGÜ
  // =======================================================================
  const frame = {
    time: 0, view, biome: null, playerTier: 1, player, playerRadius: 16, trashes, helpers, particles, floats,
    currents: cfg.currents, station: ST, fx, touch, joyRadius: JO.radius
  };
  let dbg = null, fpsAcc = 0, fpsN = 0;
  if (new URLSearchParams(location.search).has("debug")) { dbg = document.createElement("div"); dbg.className = "debug-fps"; document.body.appendChild(dbg); }

  let last = performance.now();
  function loop(now) {
    const raw = (now - last) / 1000;
    last = now;
    const dt = Math.min(raw, 0.05);
    update(dt);
    frame.time = time; frame.biome = getBiome(); frame.playerTier = state.upgrades.tier; frame.playerRadius = getPlayerRadius();
    frame.trashes = trashes; frame.helpers = helpers; frame.particles = particles; frame.floats = floats;
    renderer.render(frame);
    if (dbg) {
      fpsAcc += raw; fpsN++;
      if (fpsAcc > 0.5) { dbg.textContent = `FPS ${(fpsN / fpsAcc).toFixed(0)}\ntrash ${trashes.length}\nhelpers ${helpers.length}\nparticles ${particles.length}`; fpsAcc = fpsN = 0; }
    }
    requestAnimationFrame(loop);
  }

  // ---------- kayıt ----------
  const persist = () => {
    if (!save.save(state) && !saveWarned) { saveWarned = true; showToast("⚠ Tarayıcı kaydı engelliyor, ilerleme saklanamıyor."); }
  };
  setInterval(persist, S.autosaveSeconds * 1000);
  document.addEventListener("visibilitychange", () => { if (document.hidden) persist(); });
  window.addEventListener("pagehide", persist);

  // ---------- başlat ----------
  resize();
  syncHelperEntities();
  refillTrashes(true);
  renderer.setBiome(getBiome());
  buildShop(); updateHUD(); updateDashUI();
  requestAnimationFrame(t => { last = t; requestAnimationFrame(loop); });
}
