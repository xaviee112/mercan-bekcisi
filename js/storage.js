// =========================================================================
// KAYIT YÖNETİMİ (localStorage) — Unity karşılığı: SaveSystem (PlayerPrefs/JSON)
// Şema versiyonlu, eski kayıtları kayıpsız taşır (migrate) ve bozuk kaydı yedekler.
// =========================================================================
export const SAVE_VERSION = 3;

export function createDefaultState(cfg) {
  const upgrades = {};
  cfg.upgrades.forEach(u => { upgrades[u.id] = 1; });
  const helpers = {};
  cfg.helpers.forEach(h => { helpers[h.id] = 0; });
  return {
    version: SAVE_VERSION,
    shells: 0,
    pearls: 0,
    currentBiome: 0,
    unlockedBiomes: cfg.biomes.map((_, i) => i === 0),
    biomeCollected: cfg.biomes.map(() => 0),
    totalCollected: 0,   // tüm zamanlar (istatistik)
    runCollected: 0,     // bu koşu (prestij hesabı bunu kullanır → farm sömürüsü yok)
    upgrades,
    helpers,
    bounty: null,
    bountyDone: 0,
    settings: { muted: false }
  };
}

const num = (v, def = 0, min = 0, max = Infinity) => {
  v = Number(v);
  return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : def;
};

export class SaveManager {
  constructor(cfg) {
    this.cfg = cfg;
    this.key = cfg.settings.saveKey;
    this.available = true;
  }

  fresh() { return createDefaultState(this.cfg); }

  load() {
    let raw = null;
    try { raw = localStorage.getItem(this.key); }
    catch { this.available = false; return this.fresh(); }
    if (!raw) return this.fresh();
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") throw new Error("bad save");
      return this.migrate(parsed);
    } catch {
      // Bozuk kaydı silmeden yedekle (veri kaybı olmasın)
      try { localStorage.setItem(this.key + "_corrupt", raw); } catch { /* yoksay */ }
      return this.fresh();
    }
  }

  /** Eski/eksik/bozuk alanları temizleyip güncel şemaya çevirir. */
  migrate(old) {
    const cfg = this.cfg;
    const s = createDefaultState(cfg);
    s.shells = num(old.shells);
    s.pearls = Math.floor(num(old.pearls));
    s.totalCollected = Math.floor(num(old.totalCollected));
    // v1 kayıtlarında runCollected yoktu → totalCollected'dan türet
    s.runCollected = Math.floor(num(old.runCollected, s.totalCollected));

    cfg.upgrades.forEach(u => {
      s.upgrades[u.id] = Math.floor(num(old.upgrades && old.upgrades[u.id], 1, 1, u.max));
    });
    cfg.helpers.forEach(h => {
      s.helpers[h.id] = Math.floor(num(old.helpers && old.helpers[h.id], 0, 0, h.max ?? 999));
    });
    cfg.biomes.forEach((_, i) => {
      s.unlockedBiomes[i] = i === 0 ? true : !!(old.unlockedBiomes && old.unlockedBiomes[i]);
      s.biomeCollected[i] = Math.floor(num(old.biomeCollected && old.biomeCollected[i]));
    });
    const cur = Math.floor(num(old.currentBiome, 0, 0, cfg.biomes.length - 1));
    s.currentBiome = s.unlockedBiomes[cur] ? cur : 0;
    s.bountyDone = Math.floor(num(old.bountyDone, 0));
    const ob = old.bounty;
    if (ob && typeof ob === "object") {
      const goal = num(ob.goal, 0, 0);
      const reward = Math.floor(num(ob.reward, 0, 0));
      if (goal > 0 && reward > 0 && typeof ob.kind === "string" && typeof ob.label === "string") {
        s.bounty = {
          kind: ob.kind,
          targetId: typeof ob.targetId === "string" ? ob.targetId : "",
          label: ob.label,
          goal,
          progress: Math.min(goal, num(ob.progress, 0, 0, goal)),
          reward
        };
      }
    }
    s.settings.muted = !!(old.settings && old.settings.muted);
    return s;
  }

  save(state) {
    try {
      state.version = SAVE_VERSION;
      localStorage.setItem(this.key, JSON.stringify(state));
      return true;
    } catch {
      this.available = false;
      return false;
    }
  }

  clear() {
    try { localStorage.removeItem(this.key); } catch { /* yoksay */ }
  }
}
