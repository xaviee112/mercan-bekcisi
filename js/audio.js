// =========================================================================
// SES MOTORU (Web Audio API) — Unity karşılığı: AudioManager
// =========================================================================
export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.muted = false;
    this._lastPop = 0;
    this._lastVib = 0;
  }

  /** Kullanıcı etkileşiminden sonra çağrılmalı (tarayıcı autoplay politikası). */
  init() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 1;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === "suspended") this.ctx.resume();
  }

  setMuted(m) {
    this.muted = !!m;
    if (this.master) this.master.gain.value = this.muted ? 0 : 1;
  }

  /** Destekleyen cihazlarda yumuşak dokunsal titreşim (ses/ayarlar butonuna bağlı). */
  vibrate(pattern = 12, minGapMs = 75) {
    if (this.muted || typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return;
    const now = performance.now();
    if (minGapMs > 0 && now - this._lastVib < minGapMs) return;
    this._lastVib = now;
    try { navigator.vibrate(pattern); } catch { /* yoksay */ }
  }

  _tone({ type = "sine", f0, f1 = f0, start = 0, dur = 0.12, vol = 0.08 }) {
    if (this.muted || !this.ctx) return;
    const t0 = this.ctx.currentTime + start;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t0);
    if (f1 !== f0) osc.frequency.exponentialRampToValueAtTime(f1, t0 + dur * 0.8);
    gain.gain.setValueAtTime(vol, t0);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    osc.connect(gain); gain.connect(this.master);
    osc.start(t0); osc.stop(t0 + dur + 0.02);
  }

  playPop(combo = 1) {
    if (!this.ctx) return;
    // Aynı karede onlarca "pop" üst üste binmesin
    const now = this.ctx.currentTime;
    if (now - this._lastPop < 0.036) return;
    this._lastPop = now;
    const base = 380 + Math.min(combo, 15) * 38;
    this._tone({ f0: base, f1: base * 1.48, dur: 0.095, vol: 0.075 });
  }

  playGolden() {
    [880, 1175, 1568].forEach((f, i) => this._tone({ f0: f, start: i * 0.05, dur: 0.16, vol: 0.06 }));
  }

  playDash() { this._tone({ type: "triangle", f0: 190, f1: 75, dur: 0.22, vol: 0.09 }); }

  playBuy() {
    [523, 659, 784].forEach((f, i) => this._tone({ f0: f, start: i * 0.055, dur: 0.14, vol: 0.06 }));
  }

  playFever() {
    [523, 659, 784, 1047, 1319].forEach((f, i) => {
      this._tone({ type: i % 2 === 0 ? "triangle" : "sine", f0: f, f1: f * 1.04, start: i * 0.045, dur: 0.22, vol: 0.065 });
    });
    this.vibrate([14, 28, 18], 0);
  }

  playBounty() {
    [587, 784, 988, 1175].forEach((f, i) => this._tone({ f0: f, start: i * 0.055, dur: 0.18, vol: 0.065 }));
    this.vibrate([12, 24, 16], 0);
  }

  playPrestige() {
    [392, 523, 659, 784, 1047].forEach((f, i) => this._tone({ f0: f, start: i * 0.08, dur: 0.3, vol: 0.06 }));
  }
}
