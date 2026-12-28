// =========================================================================
// ÇİZİM MOTORU (Canvas 2D) — Unity karşılığı: görsel katman (sprite/prefab'lar)
// - Çöp sprite'ları bir kez offscreen canvas'a çizilir, sonra drawImage ile basılır.
// - Ekran dışı nesneler (culling) çizilmez.
// - Her biyomun kendine özgü arka plan/parallax detayları vardır.
// =========================================================================
const TAU = Math.PI * 2;

// Eski tarayıcılar (Safari < 16) için roundRect polyfill
if (typeof CanvasRenderingContext2D !== "undefined" && !CanvasRenderingContext2D.prototype.roundRect) {
  CanvasRenderingContext2D.prototype.roundRect = function (x, y, w, h, r) {
    r = Math.max(0, Math.min(typeof r === "number" ? r : (r && r[0]) || 0, Math.abs(w) / 2, Math.abs(h) / 2));
    this.moveTo(x + r, y);
    this.arcTo(x + w, y, x + w, y + h, r);
    this.arcTo(x + w, y + h, x, y + h, r);
    this.arcTo(x, y + h, x, y, r);
    this.arcTo(x, y, x + w, y, r);
    this.closePath();
  };
}

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- renk yardımcıları ----
function rgb(hex) { const n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
function mix(hex, t, target) {
  const [r, g, b] = rgb(hex);
  return `rgb(${Math.round(r + (target[0] - r) * t)},${Math.round(g + (target[1] - g) * t)},${Math.round(b + (target[2] - b) * t)})`;
}
const lighten = (h, t) => mix(h, t, [255, 255, 255]);
const darken = (h, t) => mix(h, t, [0, 0, 0]);
function rgba(hex, a) { const [r, g, b] = rgb(hex); return `rgba(${r},${g},${b},${a})`; }

function rr(c, x, y, w, h, r) { c.beginPath(); c.roundRect(x, y, w, h, r); }
const OUT = "rgba(4,24,36,0.55)";
function outline(c, w = 1.3) { c.strokeStyle = OUT; c.lineWidth = w; c.stroke(); }
function circle(c, x, y, r) { c.beginPath(); c.arc(x, y, r, 0, TAU); }

// =========================================================================
// ÇÖP ŞEKİLLERİ — (ctx, yarıçap, renk). Merkez (0,0).
// =========================================================================
const SHAPES = {
  // Mikroplastik: küçük parçacık kümesi
  dot(c, r, col) {
    c.fillStyle = col;
    circle(c, 0, 0, r * 0.62); c.fill(); outline(c);
    circle(c, r * 0.62, -r * 0.5, r * 0.27); c.fill(); outline(c);
    circle(c, -r * 0.7, r * 0.45, r * 0.3); c.fill(); outline(c);
    c.fillStyle = "rgba(255,255,255,0.6)";
    circle(c, -r * 0.2, -r * 0.22, r * 0.17); c.fill();
  },

  // Şişe kapağı (üstten): tırtıklı kenar + iç disk
  cap(c, r, col) {
    const n = 14;
    c.beginPath();
    for (let i = 0; i < n * 2; i++) {
      const a = (i / (n * 2)) * TAU, rad = i % 2 ? r * 0.84 : r * 0.98;
      c[i ? "lineTo" : "moveTo"](Math.cos(a) * rad, Math.sin(a) * rad);
    }
    c.closePath(); c.fillStyle = col; c.fill(); outline(c);
    c.fillStyle = darken(col, 0.22); circle(c, 0, 0, r * 0.66); c.fill();
    c.strokeStyle = darken(col, 0.5); c.lineWidth = 1; circle(c, 0, 0, r * 0.42); c.stroke();
    c.strokeStyle = "rgba(255,255,255,0.65)"; c.lineWidth = 1.6; c.lineCap = "round";
    c.beginPath(); c.arc(0, 0, r * 0.52, -2.7, -1.3); c.stroke();
  },

  // İzmarit: kül ucu + kâğıt + turuncu filtre
  stick(c, r, col) {
    const h = r * 0.5;
    rr(c, -r, -h / 2, r * 0.5, h, h * 0.4); c.fillStyle = "#6b7280"; c.fill(); outline(c);
    c.fillStyle = "#f6f1e6"; c.fillRect(-r * 0.55, -h / 2, r * 0.8, h);
    c.strokeStyle = OUT; c.lineWidth = 1; c.strokeRect(-r * 0.55, -h / 2, r * 0.8, h);
    c.strokeStyle = "#3f3f46"; c.lineWidth = 1.4;
    c.beginPath(); c.moveTo(-r * 0.52, -h / 2); c.lineTo(-r * 0.52, h / 2); c.stroke();
    rr(c, r * 0.25, -h / 2, r * 0.75, h, h * 0.35); c.fillStyle = col; c.fill(); outline(c);
    c.fillStyle = "rgba(120,60,10,0.55)";
    for (let i = 0; i < 4; i++) { circle(c, r * (0.42 + i * 0.16), (i % 2 ? 1 : -1) * h * 0.12, 0.9); c.fill(); }
  },

  // Pet şişe: yarı saydam, etiketli, mavi kapaklı
  bottle(c, r, col) {
    const w = r * 0.55, top = -r * 0.85, bot = r * 0.85;
    c.beginPath();
    c.moveTo(-r * 0.17, top + r * 0.2); c.lineTo(-r * 0.17, top + r * 0.4);
    c.quadraticCurveTo(-w, top + r * 0.55, -w, top + r * 0.9);
    c.lineTo(-w, bot - r * 0.18); c.quadraticCurveTo(-w, bot, -w + r * 0.2, bot);
    c.lineTo(w - r * 0.2, bot); c.quadraticCurveTo(w, bot, w, bot - r * 0.18);
    c.lineTo(w, top + r * 0.9); c.quadraticCurveTo(w, top + r * 0.55, r * 0.17, top + r * 0.4);
    c.lineTo(r * 0.17, top + r * 0.2); c.closePath();
    c.fillStyle = rgba(col, 0.55); c.fill(); outline(c);
    // su seviyesi
    c.save(); c.clip();
    c.fillStyle = "rgba(120,210,240,0.35)"; c.fillRect(-w, r * 0.1, w * 2, r);
    c.restore();
    // etiket
    c.fillStyle = "#ef476f"; c.fillRect(-w, -r * 0.12, w * 2, r * 0.5);
    c.fillStyle = "#fff"; c.fillRect(-w, r * 0.02, w * 2, r * 0.12);
    // kapak
    rr(c, -r * 0.21, top, r * 0.42, r * 0.22, 2); c.fillStyle = "#2563eb"; c.fill(); outline(c);
    // vurgu + kaburgalar
    c.strokeStyle = "rgba(255,255,255,0.6)"; c.lineWidth = 2.4; c.lineCap = "round";
    c.beginPath(); c.moveTo(-w * 0.6, top + r * 1.0); c.lineTo(-w * 0.6, -r * 0.2); c.stroke();
    c.strokeStyle = "rgba(255,255,255,0.3)"; c.lineWidth = 1;
    for (let i = 0; i < 2; i++) { c.beginPath(); c.moveTo(-w, bot - r * (0.3 + i * 0.2)); c.lineTo(w, bot - r * (0.3 + i * 0.2)); c.stroke(); }
  },

  // Teneke kutu: gümüş kapak, etiketli gövde, açma halkası
  can(c, r, col) {
    const w = r * 0.58, top = -r * 0.78, bot = r * 0.78, e = r * 0.2;
    c.fillStyle = "#8d99a3"; c.beginPath(); c.ellipse(0, bot, w, e, 0, 0, TAU); c.fill();
    const g = c.createLinearGradient(-w, 0, w, 0);
    g.addColorStop(0, lighten(col, 0.35)); g.addColorStop(0.5, col); g.addColorStop(1, darken(col, 0.35));
    c.fillStyle = g; c.fillRect(-w, top, w * 2, bot - top); 
    c.strokeStyle = OUT; c.lineWidth = 1.2; c.strokeRect(-w, top, w * 2, bot - top);
    // etiket
    c.fillStyle = "rgba(255,255,255,0.9)"; c.fillRect(-w, -r * 0.3, w * 2, r * 0.7);
    c.fillStyle = "#e63946"; circle(c, 0, r * 0.05, r * 0.26); c.fill();
    c.fillStyle = "#fff"; c.fillRect(-r * 0.2, r * 0.0, r * 0.4, r * 0.1);
    // üst kapak
    c.fillStyle = "#cfd8dc"; c.beginPath(); c.ellipse(0, top, w, e, 0, 0, TAU); c.fill(); outline(c);
    c.fillStyle = "#90a4ae"; c.beginPath(); c.ellipse(0, top, w * 0.72, e * 0.62, 0, 0, TAU); c.fill();
    c.strokeStyle = "#455a64"; c.lineWidth = 1.5; circle(c, r * 0.12, top, r * 0.1); c.stroke();
    c.strokeStyle = "rgba(255,255,255,0.55)"; c.lineWidth = 2; c.lineCap = "round";
    c.beginPath(); c.moveTo(-w * 0.7, top + r * 0.25); c.lineTo(-w * 0.7, bot - r * 0.2); c.stroke();
  },

  // Plastik sandalye (önden)
  chair(c, r, col) {
    const dark = darken(col, 0.3);
    c.fillStyle = dark;
    c.fillRect(-r * 0.62, r * 0.28, r * 0.13, r * 0.68); c.fillRect(r * 0.49, r * 0.28, r * 0.13, r * 0.68);
    c.fillRect(-r * 0.3, r * 0.28, r * 0.1, r * 0.55); c.fillRect(r * 0.2, r * 0.28, r * 0.1, r * 0.55);
    rr(c, -r * 0.58, -r * 0.95, r * 1.16, r * 0.95, r * 0.22); c.fillStyle = col; c.fill(); outline(c);
    c.fillStyle = darken(col, 0.18);
    for (let i = 0; i < 3; i++) { rr(c, -r * 0.4, -r * 0.78 + i * r * 0.26, r * 0.8, r * 0.13, 3); c.fill(); }
    rr(c, -r * 0.78, -r * 0.02, r * 1.56, r * 0.34, r * 0.12); c.fillStyle = lighten(col, 0.1); c.fill(); outline(c);
    c.fillStyle = "rgba(255,255,255,0.55)"; c.fillRect(-r * 0.7, 0, r * 0.5, r * 0.07);
  },

  // Araba lastiği: dişli sırt, jant, cıvata delikleri
  tire(c, r, col) {
    const R = r * 0.97;
    c.fillStyle = col; circle(c, 0, 0, R); c.fill(); outline(c, 1.6);
    c.fillStyle = "#59616a";
    const n = 18;
    for (let i = 0; i < n; i++) {
      c.save(); c.rotate((i / n) * TAU);
      c.fillRect(R * 0.8, -R * 0.07, R * 0.2, R * 0.14);
      c.restore();
    }
    c.strokeStyle = "#1f2327"; c.lineWidth = r * 0.07; circle(c, 0, 0, R * 0.72); c.stroke();
    c.strokeStyle = "rgba(255,255,255,0.18)"; c.lineWidth = 2; c.beginPath(); c.arc(0, 0, R * 0.86, -2.6, -1.2); c.stroke();
    c.fillStyle = "#aab4be"; circle(c, 0, 0, R * 0.42); c.fill(); outline(c, 1);
    c.fillStyle = "#6b7680"; circle(c, 0, 0, R * 0.2); c.fill();
    c.fillStyle = "#2a2f35";
    for (let i = 0; i < 5; i++) { const a = (i / 5) * TAU; circle(c, Math.cos(a) * R * 0.31, Math.sin(a) * R * 0.31, R * 0.045); c.fill(); }
  },

  // Batık varil: çizgili (tehlike bandı), halkalı
  barrel(c, r, col) {
    const w = r * 0.62, h = r * 0.9;
    c.beginPath();
    c.moveTo(-w * 0.85, -h); c.quadraticCurveTo(-w * 1.18, 0, -w * 0.85, h);
    c.lineTo(w * 0.85, h); c.quadraticCurveTo(w * 1.18, 0, w * 0.85, -h); c.closePath();
    const g = c.createLinearGradient(-w, 0, w, 0);
    g.addColorStop(0, lighten(col, 0.3)); g.addColorStop(0.45, col); g.addColorStop(1, darken(col, 0.38));
    c.fillStyle = g; c.fill(); outline(c, 1.5);
    c.save(); c.clip();
    // tehlike bandı (sarı-siyah çizgili)
    c.fillStyle = "#facc15"; c.fillRect(-w * 1.3, -r * 0.2, w * 2.6, r * 0.42);
    c.fillStyle = "#1f2937";
    for (let i = -6; i < 6; i++) {
      c.beginPath(); c.moveTo(i * r * 0.24, -r * 0.2); c.lineTo(i * r * 0.24 + r * 0.12, -r * 0.2);
      c.lineTo(i * r * 0.24 + r * 0.02, r * 0.22); c.lineTo(i * r * 0.24 - r * 0.1, r * 0.22); c.closePath(); c.fill();
    }
    // metal halkalar
    c.fillStyle = "rgba(20,20,24,0.55)";
    c.fillRect(-w * 1.3, -h * 0.72, w * 2.6, r * 0.09); c.fillRect(-w * 1.3, h * 0.62, w * 2.6, r * 0.09);
    // pas lekeleri
    c.fillStyle = "rgba(110,50,20,0.45)";
    c.beginPath(); c.ellipse(w * 0.35, -h * 0.4, r * 0.16, r * 0.1, 0.4, 0, TAU); c.fill();
    c.beginPath(); c.ellipse(-w * 0.3, h * 0.38, r * 0.12, r * 0.18, -0.3, 0, TAU); c.fill();
    c.restore();
    c.fillStyle = darken(col, 0.3); c.beginPath(); c.ellipse(0, -h, w * 0.85, r * 0.14, 0, 0, TAU); c.fill(); outline(c);
    c.fillStyle = "#1f2937"; circle(c, w * 0.3, -h, r * 0.07); c.fill();
  },

  // Petrol tankı: yatay silindir, perçinli bantlar, valf, yanıcı işareti
  tank(c, r, col) {
    const hh = r * 0.55;
    rr(c, -r, -hh, r * 2, hh * 2, hh); 
    const g = c.createLinearGradient(0, -hh, 0, hh);
    g.addColorStop(0, lighten(col, 0.35)); g.addColorStop(0.5, col); g.addColorStop(1, darken(col, 0.4));
    c.fillStyle = g; c.fill(); outline(c, 1.6);
    c.strokeStyle = "rgba(60,30,0,0.55)"; c.lineWidth = 2.2;
    [-0.45, 0.45].forEach(x => { c.beginPath(); c.moveTo(r * x, -hh * 0.98); c.lineTo(r * x, hh * 0.98); c.stroke(); });
    c.fillStyle = "rgba(40,20,0,0.6)";
    [-0.45, 0.45].forEach(x => { for (let i = -2; i <= 2; i++) { circle(c, r * x + 3, i * hh * 0.35, 1.6); c.fill(); } });
    // valf
    rr(c, -r * 0.12, -hh - r * 0.14, r * 0.24, r * 0.16, 3); c.fillStyle = "#475569"; c.fill(); outline(c);
    // tehlike rombu
    c.save(); c.rotate(Math.PI / 4); c.fillStyle = "#fff7e0"; c.fillRect(-r * 0.17, -r * 0.17, r * 0.34, r * 0.34); c.strokeStyle = "#b91c1c"; c.lineWidth = 2; c.strokeRect(-r * 0.17, -r * 0.17, r * 0.34, r * 0.34); c.restore();
    c.fillStyle = "#b91c1c"; c.beginPath(); c.moveTo(0, -r * 0.1); c.quadraticCurveTo(r * 0.1, 0, 0, r * 0.1); c.quadraticCurveTo(-r * 0.1, 0, 0, -r * 0.1); c.fill();
    // pas
    c.fillStyle = "rgba(120,50,10,0.4)"; c.beginPath(); c.ellipse(r * 0.7, hh * 0.3, r * 0.14, r * 0.1, 0.3, 0, TAU); c.fill();
  },

  // Eski buzdolabı: paslı kapı, iki kulp, yosun
  fridge(c, r, col) {
    const w = r * 0.58, h = r * 0.96;
    c.fillStyle = "#64748b"; c.fillRect(-w * 0.9, h, r * 0.18, r * 0.08); c.fillRect(w * 0.9 - r * 0.18, h, r * 0.18, r * 0.08);
    rr(c, -w, -h, w * 2, h * 2, r * 0.1);
    const g = c.createLinearGradient(-w, 0, w, 0);
    g.addColorStop(0, "#f1f5f9"); g.addColorStop(0.6, col); g.addColorStop(1, darken(col, 0.3));
    c.fillStyle = g; c.fill(); outline(c, 1.5);
    c.strokeStyle = "rgba(30,41,59,0.6)"; c.lineWidth = 1.6;
    c.beginPath(); c.moveTo(-w, -h * 0.32); c.lineTo(w, -h * 0.32); c.stroke();
    c.fillStyle = "#475569"; c.fillRect(w * 0.55, -h * 0.85, r * 0.09, r * 0.32); c.fillRect(w * 0.55, -h * 0.22, r * 0.09, r * 0.55);
    c.save(); rr(c, -w, -h, w * 2, h * 2, r * 0.1); c.clip();
    c.fillStyle = "rgba(125,70,30,0.5)"; c.beginPath(); c.ellipse(-w * 0.3, h * 0.65, r * 0.3, r * 0.18, 0.2, 0, TAU); c.fill();
    c.beginPath(); c.ellipse(w * 0.5, h * 0.15, r * 0.12, r * 0.22, 0, 0, TAU); c.fill();
    c.fillStyle = "rgba(60,150,80,0.55)"; c.beginPath(); c.ellipse(-w * 0.45, -h * 0.75, r * 0.26, r * 0.14, -0.3, 0, TAU); c.fill();
    c.restore();
  },

  // Tekne enkazı: tahta gövde, kırık direk, yırtık yelken
  boat(c, r, col) {
    c.fillStyle = "#4a3426"; c.fillRect(-r * 0.05, -r * 0.7, r * 0.1, r * 0.6);
    c.fillStyle = "rgba(235,235,225,0.8)";
    c.beginPath(); c.moveTo(r * 0.05, -r * 0.66); c.lineTo(r * 0.5, -r * 0.2); c.lineTo(r * 0.3, -r * 0.14); c.lineTo(r * 0.38, -r * 0.1); c.lineTo(r * 0.05, -r * 0.1); c.closePath(); c.fill(); outline(c, 1);
    c.beginPath();
    c.moveTo(-r, -r * 0.18); c.lineTo(r, -r * 0.18);
    c.quadraticCurveTo(r * 0.78, r * 0.62, r * 0.2, r * 0.62); c.lineTo(-r * 0.45, r * 0.62);
    c.quadraticCurveTo(-r * 0.92, r * 0.5, -r, -r * 0.18); c.closePath();
    c.fillStyle = col; c.fill(); outline(c, 1.6);
    c.save(); c.clip();
    c.strokeStyle = "rgba(40,22,10,0.55)"; c.lineWidth = 1.3;
    for (let i = 1; i < 4; i++) { c.beginPath(); c.moveTo(-r, -r * 0.18 + i * r * 0.2); c.lineTo(r, -r * 0.18 + i * r * 0.2); c.stroke(); }
    c.fillStyle = "#d9a066"; c.fillRect(-r, -r * 0.18, r * 2, r * 0.1);
    c.fillStyle = "#0f2a38"; c.beginPath(); c.ellipse(-r * 0.15, r * 0.18, r * 0.17, r * 0.12, 0.2, 0, TAU); c.fill();
    c.fillStyle = "rgba(20,10,4,0.75)"; c.beginPath(); c.moveTo(r * 0.3, r * 0.1); c.lineTo(r * 0.55, r * 0.0); c.lineTo(r * 0.5, r * 0.3); c.lineTo(r * 0.34, r * 0.4); c.closePath(); c.fill();
    c.restore();
  },

  // Hurda araba: paslı kasa, kırık cam, tekerlekler
  car(c, r, col) {
    c.fillStyle = "#cfd8dc"; // yedek: arka tampon
    rr(c, -r * 0.98, r * 0.0, r * 1.96, r * 0.55, r * 0.14); c.fillStyle = col; c.fill(); outline(c, 1.5);
    c.beginPath(); c.moveTo(-r * 0.55, 0); c.lineTo(-r * 0.32, -r * 0.55); c.lineTo(r * 0.3, -r * 0.55); c.lineTo(r * 0.62, 0); c.closePath();
    c.fillStyle = darken(col, 0.12); c.fill(); outline(c, 1.5);
    c.fillStyle = "#9ed3e6";
    c.beginPath(); c.moveTo(-r * 0.46, -r * 0.05); c.lineTo(-r * 0.27, -r * 0.46); c.lineTo(r * 0.0, -r * 0.46); c.lineTo(r * 0.0, -r * 0.05); c.closePath(); c.fill();
    c.beginPath(); c.moveTo(r * 0.08, -r * 0.05); c.lineTo(r * 0.08, -r * 0.46); c.lineTo(r * 0.27, -r * 0.46); c.lineTo(r * 0.5, -r * 0.05); c.closePath(); c.fill();
    c.strokeStyle = "rgba(255,255,255,0.8)"; c.lineWidth = 1.2; // çatlak
    c.beginPath(); c.moveTo(-r * 0.2, -r * 0.44); c.lineTo(-r * 0.1, -r * 0.2); c.lineTo(-r * 0.2, -r * 0.06); c.moveTo(-r * 0.1, -r * 0.2); c.lineTo(r * 0.0, -r * 0.16); c.stroke();
    c.fillStyle = "rgba(125,60,20,0.55)";
    c.beginPath(); c.ellipse(r * 0.4, r * 0.25, r * 0.22, r * 0.12, 0.2, 0, TAU); c.fill();
    c.beginPath(); c.ellipse(-r * 0.6, r * 0.2, r * 0.15, r * 0.2, 0, 0, TAU); c.fill();
    c.fillStyle = "#fde68a"; c.fillRect(r * 0.88, r * 0.08, r * 0.1, r * 0.14); // far
    [-0.55, 0.55].forEach(x => {
      c.fillStyle = "#1f2327"; circle(c, r * x, r * 0.55, r * 0.23); c.fill(); outline(c);
      c.fillStyle = "#9aa4ad"; circle(c, r * x, r * 0.55, r * 0.11); c.fill();
    });
  },

  // Kargo konteyneri: oluklu, paslı, kapı kilit çubukları
  container(c, r, col) {
    rr(c, -r, -r * 0.6, r * 2, r * 1.2, 4); c.fillStyle = col; c.fill(); outline(c, 1.8);
    c.save(); rr(c, -r, -r * 0.6, r * 2, r * 1.2, 4); c.clip();
    const n = 16, step = (r * 2) / n;
    for (let i = 0; i < n; i++) {
      c.fillStyle = i % 2 ? "rgba(0,0,0,0.2)" : "rgba(255,255,255,0.1)";
      c.fillRect(-r + i * step, -r * 0.6, step, r * 1.2);
    }
    c.fillStyle = "rgba(0,0,0,0.45)"; c.fillRect(-r, -r * 0.6, r * 2, r * 0.07); c.fillRect(-r, r * 0.53, r * 2, r * 0.07);
    // kapı ucu
    c.fillStyle = "rgba(0,0,0,0.28)"; c.fillRect(r * 0.74, -r * 0.6, r * 0.26, r * 1.2);
    c.strokeStyle = "#cbd5e1"; c.lineWidth = 2;
    [0.84, 0.92].forEach(x => { c.beginPath(); c.moveTo(r * x, -r * 0.5); c.lineTo(r * x, r * 0.5); c.stroke(); });
    c.fillStyle = "#94a3b8"; c.fillRect(r * 0.82, -r * 0.05, r * 0.14, r * 0.1);
    // pas
    c.fillStyle = "rgba(125,60,20,0.6)";
    c.beginPath(); c.ellipse(-r * 0.55, r * 0.2, r * 0.22, r * 0.14, 0.3, 0, TAU); c.fill();
    c.beginPath(); c.ellipse(r * 0.05, -r * 0.3, r * 0.3, r * 0.1, -0.2, 0, TAU); c.fill();
    c.beginPath(); c.ellipse(-r * 0.1, r * 0.4, r * 0.12, r * 0.12, 0, 0, TAU); c.fill();
    // etiket
    c.fillStyle = "rgba(255,255,255,0.85)"; c.fillRect(-r * 0.7, -r * 0.34, r * 0.5, r * 0.18);
    c.fillStyle = "#1f2937"; c.fillRect(-r * 0.66, -r * 0.3, r * 0.3, r * 0.04); c.fillRect(-r * 0.66, -r * 0.23, r * 0.22, r * 0.03);
    c.restore();
    c.fillStyle = "#334155"; [[-1, -0.6], [1, -0.6], [-1, 0.6], [1, 0.6]].forEach(([x, y]) => { c.fillRect(r * x - (x > 0 ? r * 0.1 : 0), r * y - (y > 0 ? r * 0.1 : 0), r * 0.1, r * 0.1); });
  }
};

// =========================================================================
// ARKA PLAN SÜSLERİ — d: {x,y,s,ph,rot,hue,col}
// =========================================================================
const DECOR = {
  sandPatch(c, d) {
    c.globalAlpha = 0.16; c.fillStyle = d.col;
    c.beginPath(); c.ellipse(d.x, d.y, d.s * 1.6, d.s * 0.9, d.rot, 0, TAU); c.fill(); c.globalAlpha = 1;
  },
  seagrass(c, d, t) {
    c.save(); c.translate(d.x, d.y); c.strokeStyle = `hsla(${d.hue},50%,40%,0.55)`; c.lineWidth = 3; c.lineCap = "round";
    for (let k = -1; k <= 1; k++) {
      const sw = Math.sin(t * 1.5 + d.ph + k) * d.s * 0.2;
      c.beginPath(); c.moveTo(k * 4, 0); c.quadraticCurveTo(k * 4 + sw * 0.3, -d.s * 0.5, k * 5 + sw, -d.s); c.stroke();
    }
    c.restore();
  },
  rock(c, d) {
    c.fillStyle = "rgba(14,44,56,0.6)"; c.beginPath(); c.ellipse(d.x, d.y, d.s, d.s * 0.62, d.rot, 0, TAU); c.fill();
    c.beginPath(); c.ellipse(d.x + d.s * 0.55, d.y + d.s * 0.12, d.s * 0.6, d.s * 0.4, d.rot, 0, TAU); c.fill();
    c.fillStyle = "rgba(160,200,210,0.14)"; c.beginPath(); c.ellipse(d.x - d.s * 0.15, d.y - d.s * 0.2, d.s * 0.5, d.s * 0.22, d.rot, 0, TAU); c.fill();
  },
  coralBranch(c, d, t) {
    c.save(); c.translate(d.x, d.y); c.lineCap = "round"; const s = d.s;
    for (let k = -2; k <= 2; k++) {
      const a = -Math.PI / 2 + k * 0.42 + Math.sin(t * 1.1 + d.ph + k) * 0.04, len = s * (0.78 - Math.abs(k) * 0.12);
      const ex = Math.cos(a) * len, ey = Math.sin(a) * len;
      c.strokeStyle = `hsla(${d.hue},68%,58%,0.62)`; c.lineWidth = s * 0.13;
      c.beginPath(); c.moveTo(0, 0); c.lineTo(ex, ey); c.stroke();
      c.lineWidth = s * 0.08;
      c.beginPath(); c.moveTo(ex * 0.55, ey * 0.55); c.lineTo(ex * 0.55 + Math.cos(a + 0.8) * len * 0.35, ey * 0.55 + Math.sin(a + 0.8) * len * 0.35); c.stroke();
      c.fillStyle = `hsla(${d.hue},85%,78%,0.8)`; circle(c, ex, ey, s * 0.07); c.fill();
    }
    c.restore();
  },
  coralFan(c, d, t) {
    c.save(); c.translate(d.x, d.y); const s = d.s;
    c.fillStyle = `hsla(${d.hue},70%,60%,0.42)`;
    c.beginPath(); c.moveTo(0, 0); c.arc(0, 0, s * 0.8, Math.PI * 1.1, Math.PI * 1.9); c.closePath(); c.fill();
    c.strokeStyle = `hsla(${d.hue},80%,75%,0.55)`; c.lineWidth = 1.4;
    for (let i = 0; i <= 6; i++) { const a = Math.PI * (1.1 + 0.8 * i / 6) + Math.sin(t + d.ph) * 0.02; c.beginPath(); c.moveTo(0, 0); c.lineTo(Math.cos(a) * s * 0.8, Math.sin(a) * s * 0.8); c.stroke(); }
    c.restore();
  },
  anemone(c, d, t) {
    c.save(); c.translate(d.x, d.y); const s = d.s;
    c.fillStyle = `hsla(${d.hue},55%,38%,0.6)`; c.beginPath(); c.ellipse(0, 0, s * 0.3, s * 0.16, 0, 0, TAU); c.fill();
    c.strokeStyle = `hsla(${d.hue + 20},85%,68%,0.7)`; c.lineWidth = 2.2; c.lineCap = "round";
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI * (0.1 + 0.8 * i / 9), sw = Math.sin(t * 2 + d.ph + i) * s * 0.06;
      c.beginPath(); c.moveTo(Math.cos(a) * s * 0.2, 0); c.lineTo(Math.cos(a) * s * 0.5 + sw, Math.sin(a) * s * 0.6); c.stroke();
    }
    c.restore();
  },
  starfish(c, d) {
    c.save(); c.translate(d.x, d.y); c.rotate(d.rot * 3); const s = d.s * 0.5;
    c.fillStyle = "hsla(18,85%,60%,0.7)"; c.beginPath();
    for (let i = 0; i < 10; i++) { const a = (i / 10) * TAU - Math.PI / 2, rad = i % 2 ? s * 0.45 : s; c[i ? "lineTo" : "moveTo"](Math.cos(a) * rad, Math.sin(a) * rad); }
    c.closePath(); c.fill(); c.restore();
  },
  kelp(c, d, t) {
    c.save(); c.translate(d.x, d.y); const s = d.s, segs = 7;
    c.strokeStyle = `hsla(${d.hue},55%,34%,0.72)`; c.lineWidth = 4 + s * 0.02; c.lineCap = "round";
    const pts = []; c.beginPath(); c.moveTo(0, 0);
    for (let i = 1; i <= segs; i++) { const yy = -s * i / segs, xx = Math.sin(t * 1.2 + d.ph + i * 0.6) * s * 0.045 * i; pts.push(xx, yy); c.lineTo(xx, yy); }
    c.stroke();
    c.fillStyle = `hsla(${d.hue},60%,42%,0.6)`;
    for (let i = 1; i < segs; i++) { const side = i % 2 ? 1 : -1; c.beginPath(); c.ellipse(pts[i * 2] + side * 10, pts[i * 2 + 1], 10, 4.5, side * 0.5, 0, TAU); c.fill(); }
    c.restore();
  },
  wreckRibs(c, d) {
    c.save(); c.translate(d.x, d.y); c.rotate(d.rot * 0.4); const s = d.s;
    c.strokeStyle = "rgba(70,48,34,0.75)"; c.lineWidth = s * 0.05; c.lineCap = "round";
    for (let i = 0; i < 6; i++) {
      const x = -s * 0.5 + i * s * 0.2, h = s * (0.5 + (3 - Math.abs(i - 2.5)) * 0.1);
      c.beginPath(); c.moveTo(x, 0); c.quadraticCurveTo(x - s * 0.1, -h * 0.6, x + s * 0.1, -h); c.stroke();
    }
    c.lineWidth = s * 0.07; c.beginPath(); c.moveTo(-s * 0.6, 0); c.lineTo(s * 0.6, 0); c.stroke();
    c.fillStyle = "rgba(60,140,90,0.3)"; c.beginPath(); c.ellipse(-s * 0.2, -s * 0.05, s * 0.25, s * 0.07, 0, 0, TAU); c.fill();
    c.restore();
  },
  anchor(c, d) {
    c.save(); c.translate(d.x, d.y); c.rotate(d.rot); const s = d.s;
    c.strokeStyle = "rgba(30,44,54,0.8)"; c.lineWidth = s * 0.12; c.lineCap = "round";
    c.beginPath(); c.moveTo(0, -s); c.lineTo(0, s * 0.8); c.stroke();
    c.beginPath(); c.moveTo(-s * 0.4, -s * 0.6); c.lineTo(s * 0.4, -s * 0.6); c.stroke();
    c.beginPath(); c.arc(0, -s * 1.1, s * 0.18, 0, TAU); c.stroke();
    c.beginPath(); c.arc(0, s * 0.2, s * 0.7, 0.15 * Math.PI, 0.85 * Math.PI); c.stroke();
    c.restore();
  },
  crate(c, d) {
    c.save(); c.translate(d.x, d.y); c.rotate(d.rot); const s = d.s;
    c.fillStyle = "rgba(80,56,36,0.75)"; c.fillRect(-s / 2, -s / 2, s, s);
    c.strokeStyle = "rgba(30,20,12,0.8)"; c.lineWidth = 2; c.strokeRect(-s / 2, -s / 2, s, s);
    c.beginPath(); c.moveTo(-s / 2, -s / 2); c.lineTo(s / 2, s / 2); c.moveTo(s / 2, -s / 2); c.lineTo(-s / 2, s / 2); c.stroke();
    c.restore();
  },
  glowDot(c, d, t) {
    const a = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(t * 1.5 + d.ph));
    c.fillStyle = `hsla(${d.hue},90%,72%,${a * 0.18})`; circle(c, d.x, d.y, d.s * 3.2); c.fill();
    c.fillStyle = `hsla(${d.hue},95%,78%,${a})`; circle(c, d.x, d.y, d.s); c.fill();
  },
  jelly(c, d, t) {
    const x = d.x + Math.sin(t * 0.3 + d.ph) * 40, y = d.y + Math.sin(t * 0.4 + d.ph * 1.3) * 25;
    const s = d.s * (1 + 0.12 * Math.sin(t * 2 + d.ph));
    c.save(); c.translate(x, y);
    c.fillStyle = `hsla(${d.hue},90%,70%,0.12)`; c.beginPath(); c.arc(0, 0, s * 1.7, Math.PI, 0); c.fill();
    c.fillStyle = `hsla(${d.hue},90%,70%,0.45)`;
    c.beginPath(); c.arc(0, 0, s, Math.PI, 0); c.quadraticCurveTo(s * 0.4, s * 0.35, 0, s * 0.2); c.quadraticCurveTo(-s * 0.4, s * 0.35, -s, 0); c.fill();
    c.strokeStyle = `hsla(${d.hue},95%,80%,0.55)`; c.lineWidth = 1.6; c.lineCap = "round";
    for (let i = -2; i <= 2; i++) {
      c.beginPath(); c.moveTo(i * s * 0.35, s * 0.2);
      for (let k = 1; k <= 4; k++) c.lineTo(i * s * 0.35 + Math.sin(t * 2 + d.ph + k + i) * s * 0.18, s * 0.2 + k * s * 0.4);
      c.stroke();
    }
    c.restore();
  },
  tubeWorm(c, d, t) {
    c.save(); c.translate(d.x, d.y); const s = d.s;
    for (let k = -1; k <= 2; k++) {
      const sw = Math.sin(t * 1.2 + d.ph + k) * s * 0.12, h = s * (0.8 + (k & 1) * 0.35);
      c.strokeStyle = "rgba(60,50,110,0.75)"; c.lineWidth = s * 0.1; c.lineCap = "round";
      c.beginPath(); c.moveTo(k * s * 0.18, 0); c.quadraticCurveTo(k * s * 0.18 + sw, -h * 0.5, k * s * 0.22 + sw, -h); c.stroke();
      c.fillStyle = `hsla(${d.hue},95%,72%,0.25)`; circle(c, k * s * 0.22 + sw, -h, s * 0.2); c.fill();
      c.fillStyle = `hsla(${d.hue},95%,78%,0.9)`; circle(c, k * s * 0.22 + sw, -h, s * 0.07); c.fill();
    }
    c.restore();
  },
  crystal(c, d, t) {
    c.save(); c.translate(d.x, d.y); const s = d.s, p = 0.75 + 0.25 * Math.sin(t * 1.4 + d.ph);
    [[-0.3, 0.7, 0.14], [0, 1, 0.17], [0.32, 0.6, 0.13]].forEach(([x, h, w]) => {
      c.fillStyle = `hsla(${d.hue},70%,62%,${0.4 * p})`;
      c.beginPath(); c.moveTo(s * (x - w), 0); c.lineTo(s * x, -s * h); c.lineTo(s * (x + w), 0); c.closePath(); c.fill();
      c.strokeStyle = `hsla(${d.hue},90%,85%,${0.5 * p})`; c.lineWidth = 1.2; c.stroke();
    });
    c.restore();
  },
  bag(c, d, t) {
    c.save(); c.translate(d.x + Math.sin(t * 0.5 + d.ph) * 14, d.y + Math.sin(t * 0.7 + d.ph) * 8);
    c.rotate(d.rot + Math.sin(t * 0.6 + d.ph) * 0.15); const s = d.s;
    c.fillStyle = "rgba(235,245,250,0.26)"; c.strokeStyle = "rgba(255,255,255,0.45)"; c.lineWidth = 1.4;
    c.beginPath(); c.moveTo(-s * 0.4, -s * 0.5); c.quadraticCurveTo(-s * 0.7, 0, -s * 0.45, s * 0.55);
    c.quadraticCurveTo(0, s * 0.72, s * 0.45, s * 0.55); c.quadraticCurveTo(s * 0.7, 0, s * 0.4, -s * 0.5); c.closePath(); c.fill(); c.stroke();
    c.beginPath(); c.arc(-s * 0.22, -s * 0.55, s * 0.18, Math.PI, 0); c.arc(s * 0.22, -s * 0.55, s * 0.18, Math.PI, 0); c.stroke();
    c.strokeStyle = "rgba(255,255,255,0.25)"; c.beginPath(); c.moveTo(-s * 0.15, -s * 0.3); c.quadraticCurveTo(0, 0, -s * 0.2, s * 0.35); c.stroke();
    c.restore();
  },
  ring6(c, d, t) {
    c.save(); c.translate(d.x, d.y); c.rotate(d.rot * 3 + Math.sin(t * 0.5 + d.ph) * 0.2); const s = d.s;
    c.strokeStyle = "rgba(220,235,240,0.5)"; c.lineWidth = 2.6;
    for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) { circle(c, (i - 1) * s * 0.62, (j - 0.5) * s * 0.62, s * 0.26); c.stroke(); }
    c.restore();
  },
  net(c, d, t) {
    const s = d.s, nx = 7, ny = 5; c.strokeStyle = "rgba(215,205,160,0.42)"; c.lineWidth = 1.5;
    const px = (i, j) => d.x + j * s * 0.2;
    const py = (i, j) => d.y + i * s * 0.18 + Math.sin(t * 0.8 + d.ph + j * 0.6 + i * 0.4) * 5;
    c.beginPath();
    for (let i = 0; i < ny; i++) { c.moveTo(px(i, 0), py(i, 0)); for (let j = 1; j < nx; j++) c.lineTo(px(i, j), py(i, j)); }
    for (let j = 0; j < nx; j++) { c.moveTo(px(0, j), py(0, j)); for (let i = 1; i < ny; i++) c.lineTo(px(i, j), py(i, j)); }
    c.stroke();
  },
  foam(c, d, t) {
    c.save(); c.translate(d.x, d.y + Math.sin(t * 0.8 + d.ph) * 4); c.rotate(d.rot * 3); const s = d.s;
    c.fillStyle = "rgba(240,240,228,0.5)"; rr(c, -s / 2, -s * 0.35, s, s * 0.7, 4); c.fill();
    c.fillStyle = "rgba(120,120,100,0.35)"; for (let i = 0; i < 4; i++) { circle(c, (i - 1.5) * s * 0.2, (i % 2 ? 1 : -1) * s * 0.1, 1.4); c.fill(); }
    c.restore();
  },
  bottleSil(c, d, t) {
    c.save(); c.translate(d.x, d.y + Math.sin(t * 0.9 + d.ph) * 5); c.rotate(d.rot * 4); const s = d.s;
    c.fillStyle = "rgba(170,210,225,0.32)"; rr(c, -s * 0.3, -s * 0.5, s * 0.6, s, s * 0.15); c.fill();
    c.fillRect(-s * 0.12, -s * 0.8, s * 0.24, s * 0.35); c.fillStyle = "rgba(60,110,200,0.5)"; c.fillRect(-s * 0.14, -s * 0.9, s * 0.28, s * 0.14);
    c.restore();
  },
  // ---- uzak katman (parallax) ----
  hill(c, d) { c.fillStyle = "rgba(3,34,50,0.28)"; c.beginPath(); c.ellipse(d.x, d.y, d.s * 1.3, d.s * 0.5, 0, 0, TAU); c.fill(); },
  kelpSil(c, d, t) {
    c.save(); c.translate(d.x, d.y); c.strokeStyle = "rgba(2,40,34,0.3)"; c.lineWidth = 8; c.lineCap = "round"; c.beginPath(); c.moveTo(0, 0);
    for (let i = 1; i <= 6; i++) c.lineTo(Math.sin(t * 0.8 + d.ph + i * 0.5) * d.s * 0.05 * i, -d.s * i / 6);
    c.stroke(); c.restore();
  },
  shipSil(c, d) {
    c.save(); c.translate(d.x, d.y); c.rotate(d.rot * 0.5); const s = d.s;
    c.fillStyle = "rgba(2,14,26,0.5)"; c.strokeStyle = "rgba(2,14,26,0.5)";
    c.beginPath(); c.moveTo(-s * 0.9, -s * 0.1); c.lineTo(s * 0.95, -s * 0.18); c.quadraticCurveTo(s * 0.7, s * 0.3, s * 0.25, s * 0.34);
    c.lineTo(-s * 0.55, s * 0.34); c.quadraticCurveTo(-s * 0.85, s * 0.25, -s * 0.9, -s * 0.1); c.closePath(); c.fill();
    c.fillRect(-s * 0.25, -s * 0.34, s * 0.38, s * 0.24);
    c.lineWidth = s * 0.025; c.beginPath(); c.moveTo(-s * 0.45, -s * 0.1); c.lineTo(-s * 0.5, -s * 0.85); c.moveTo(s * 0.4, -s * 0.15); c.lineTo(s * 0.46, -s * 0.66); c.stroke();
    c.beginPath(); c.moveTo(-s * 0.5, -s * 0.8); c.lineTo(-s * 0.18, -s * 0.5); c.lineTo(-s * 0.48, -s * 0.38); c.closePath(); c.fill();
    c.restore();
  },
  plasticMass(c, d) {
    c.fillStyle = "rgba(30,26,14,0.32)";
    for (let k = 0; k < 10; k++) {
      c.beginPath(); c.ellipse(d.x + Math.cos(k * 2.4 + d.ph) * d.s * 0.55, d.y + Math.sin(k * 1.7 + d.ph) * d.s * 0.18, d.s * (0.16 + ((k * 37) % 5) * 0.03), d.s * 0.1, k, 0, TAU); c.fill();
    }
  },
  bagSil(c, d) { c.fillStyle = "rgba(20,30,30,0.28)"; c.beginPath(); c.ellipse(d.x, d.y, d.s * 0.45, d.s * 0.6, d.rot, 0, TAU); c.fill(); }
};

// =========================================================================
class Renderer {
  constructor(canvas, cfg) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.cfg = cfg;
    this.sprites = new Map();
    this.W = 0; this.H = 0; this.DPR = 1;
    this.decorBiome = -1;
    this.decor = []; this.far = [];
    this.bubbles = [];
    this._bg = null; this._bgKey = ""; this._vig = null; this._vigKey = "";
    const ws = cfg.settings.worldSize, rng = mulberry32(77);
    for (let i = 0; i < 45; i++) {
      this.bubbles.push({ x: (rng() - 0.5) * ws, y: (rng() - 0.5) * ws, r: 2 + rng() * 4.5, s: 16 + rng() * 28, w: rng() * TAU });
    }
  }

  resize(W, H, DPR) {
    this.W = W; this.H = H; this.DPR = DPR;
    this.canvas.width = Math.floor(W * DPR);
    this.canvas.height = Math.floor(H * DPR);
    this._bgKey = ""; this._vigKey = "";
  }

  /** Dünya animasyonları (dt tabanlı → FPS'den bağımsız). */
  tick(dt) {
    const half = this.cfg.settings.worldSize / 2;
    for (const b of this.bubbles) {
      b.y -= b.s * dt;
      if (b.y < -half) b.y = half;
    }
  }

  // ---------------- biyom dekoru ----------------
  setBiome(b) {
    this.decorBiome = b.id;
    const rng = mulberry32(9001 + b.id * 131), R = this.cfg.settings.worldSize * 0.46;
    const items = [], far = [];
    const P = (arr, type, n, o = {}) => {
      for (let i = 0; i < n; i++) {
        arr.push({
          type, x: (rng() * 2 - 1) * R, y: (rng() * 2 - 1) * R,
          s: o.s ? o.s[0] + rng() * (o.s[1] - o.s[0]) : 30,
          ph: rng() * TAU, rot: (rng() - 0.5) * 0.8,
          hue: o.hue ? o.hue(rng) : 0, col: b.sand
        });
      }
    };
    const coralHue = r => (r() < 0.5 ? 320 + r() * 40 : 12 + r() * 28);
    const greenHue = r => 90 + r() * 60;
    const glowHue = r => 170 + r() * 140;
    switch (b.decor) {
      case "reef":
        P(items, "sandPatch", 14, { s: [60, 140] }); P(items, "seagrass", 34, { s: [22, 42], hue: greenHue });
        P(items, "rock", 12, { s: [18, 34] }); P(items, "coralFan", 16, { s: [30, 56], hue: coralHue });
        P(items, "coralBranch", 30, { s: [26, 54], hue: coralHue }); P(items, "anemone", 14, { s: [26, 44], hue: coralHue });
        P(items, "starfish", 12, { s: [18, 30] });
        P(far, "hill", 9, { s: [200, 380] }); far.p = 0.5;
        break;
      case "kelp":
        P(items, "sandPatch", 8, { s: [60, 120] }); P(items, "seagrass", 26, { s: [26, 46], hue: greenHue });
        P(items, "rock", 8, { s: [18, 34] }); P(items, "kelp", 56, { s: [110, 250], hue: r => 100 + r() * 50 });
        P(far, "kelpSil", 22, { s: [200, 380] }); far.p = 0.5;
        break;
      case "wreck":
        P(items, "sandPatch", 10, { s: [60, 130] }); P(items, "rock", 12, { s: [18, 36] });
        P(items, "wreckRibs", 9, { s: [90, 170] }); P(items, "anchor", 7, { s: [30, 50] });
        P(items, "crate", 16, { s: [16, 28] }); P(items, "seagrass", 10, { s: [22, 36], hue: greenHue });
        P(far, "shipSil", 6, { s: [260, 420] }); far.p = 0.5;
        break;
      case "deep":
        P(items, "sandPatch", 8, { s: [60, 120] }); P(items, "rock", 14, { s: [20, 38] });
        P(items, "crystal", 12, { s: [34, 60], hue: r => 250 + r() * 50 }); P(items, "tubeWorm", 26, { s: [30, 54], hue: glowHue });
        P(items, "jelly", 16, { s: [26, 48], hue: glowHue }); P(items, "glowDot", 80, { s: [1.5, 3.5], hue: glowHue });
        P(far, "glowDot", 110, { s: [1.2, 3], hue: glowHue }); far.p = 0.3;
        break;
      case "plastic":
        P(items, "sandPatch", 6, { s: [60, 120] }); P(items, "rock", 6, { s: [18, 32] });
        P(items, "foam", 22, { s: [14, 26] }); P(items, "ring6", 12, { s: [30, 46] });
        P(items, "net", 7, { s: [80, 150] }); P(items, "bag", 20, { s: [26, 48] }); P(items, "bottleSil", 18, { s: [14, 22] });
        P(far, "plasticMass", 5, { s: [260, 420] }); P(far, "bagSil", 14, { s: [60, 120] }); far.p = 0.5;
        break;
      default: break;
    }
    this.decor = items; this.far = far;
  }

  // ---------------- çöp sprite önbelleği ----------------
  getTrashSprite(def, golden) {
    const key = def.id + (golden ? "*" : "");
    let s = this.sprites.get(key);
    if (s) return s;
    const SS = 2, r = def.radius, half = Math.ceil(r * 1.15) + (golden ? 18 : 4), size = half * 2 * SS;
    const make = () => { const cv = document.createElement("canvas"); cv.width = cv.height = size; return cv; };
    const draw = cv => { const c = cv.getContext("2d"); c.scale(SS, SS); c.translate(half, half); (SHAPES[def.shape] || SHAPES.dot)(c, r, def.color); return c; };
    let cv = make();
    if (!golden) {
      draw(cv);
    } else {
      const tmp = make(), tc = draw(tmp);
      tc.setTransform(1, 0, 0, 1, 0, 0);
      tc.globalCompositeOperation = "source-atop"; tc.fillStyle = "rgba(255,200,70,0.62)"; tc.fillRect(0, 0, size, size);
      const c = cv.getContext("2d");
      c.shadowColor = "#ffd166"; c.shadowBlur = 14 * SS;
      c.drawImage(tmp, 0, 0); c.drawImage(tmp, 0, 0);
    }
    s = { cv, half };
    this.sprites.set(key, s);
    return s;
  }

  // ---------------- ana çizim ----------------
  render(f) {
    const c = this.ctx, v = f.view, b = f.biome, t = f.time, W = this.W, H = this.H;
    c.setTransform(this.DPR, 0, 0, this.DPR, 0, 0);
    if (this.decorBiome !== b.id) this.setBiome(b);

    // gradyan (önbellekli)
    const bgKey = b.id + "|" + H;
    if (this._bgKey !== bgKey) {
      this._bg = c.createLinearGradient(0, 0, 0, H);
      this._bg.addColorStop(0, b.bgTop); this._bg.addColorStop(1, b.bgBot);
      this._bgKey = bgKey;
    }
    c.fillStyle = this._bg; c.fillRect(0, 0, W, H);

    // ışık huzmeleri
    if (b.rays > 0) {
      c.save(); c.globalAlpha = b.rays; c.fillStyle = "#a8f5ff";
      for (let i = 0; i < 4; i++) {
        const x = W * (0.15 + i * 0.24) + Math.sin(t * 0.4 + i) * 35;
        c.beginPath(); c.moveTo(x - 45, 0); c.lineTo(x + 45, 0); c.lineTo(x + 130, H); c.lineTo(x - 10, H); c.closePath(); c.fill();
      }
      c.restore();
    }

    const z = v.zoom;
    const hw = v.cx / z + 120, hwR = (W - v.cx) / z + 120, hh = v.cy / z + 120, hhB = (H - v.cy) / z + 120;

    // uzak katman (parallax)
    if (this.far.length) {
      const p = this.far.p || 0.5, fx = v.camX * p, fy = v.camY * p;
      c.save(); c.translate(v.cx, v.cy); c.scale(z, z); c.translate(-fx, -fy);
      for (const d of this.far) {
        const m = d.s * 1.5;
        if (d.x < fx - hw - m || d.x > fx + hwR + m || d.y < fy - hh - m || d.y > fy + hhB + m) continue;
        DECOR[d.type](c, d, t);
      }
      c.restore();
    }

    // dünya
    c.save();
    c.translate(v.cx, v.cy); c.scale(z, z); c.translate(-v.camX, -v.camY);
    const L = v.camX - hw, Rr = v.camX + hwR, T = v.camY - hh, B = v.camY + hhB;

    for (const cu of f.currents) this._drawCurrent(c, cu, t);
    this._drawStation(c, f.station, b, t);

    for (const d of this.decor) {
      const m = d.s * 2.2;
      if (d.x < L - m || d.x > Rr + m || d.y < T - m || d.y > B + m) continue;
      DECOR[d.type](c, d, t);
    }

    // ortam baloncukları
    c.strokeStyle = "rgba(200,248,255,0.28)"; c.lineWidth = 1;
    for (const bub of this.bubbles) {
      if (bub.x < L || bub.x > Rr || bub.y < T || bub.y > B) continue;
      c.beginPath(); c.arc(bub.x + Math.sin(t + bub.w) * 10, bub.y, bub.r, 0, TAU); c.stroke();
    }

    // çöpler
    for (const tr of f.trashes) {
      const r = tr.def.radius;
      if (tr.x < L - r || tr.x > Rr + r || tr.y < T - r - 20 || tr.y > B + r) continue;
      this._drawTrash(c, tr, t, f.playerTier);
    }

    // yardımcılar
    for (const h of f.helpers) {
      if (h.x < L - 40 || h.x > Rr + 40 || h.y < T - 40 || h.y > B + 40) continue;
      this._drawHelper(c, h);
    }

    // oyuncu + yön göstergesi
    if (f.fx && f.fx.active) this._drawDirection(c, f, t);
    if (f.player.dashTimer > 0) {
      c.strokeStyle = "rgba(190,246,255,0.55)"; c.lineWidth = 3;
      c.beginPath(); c.arc(f.player.x, f.player.y, f.playerRadius * 1.5, 0, TAU); c.stroke();
    }
    this.drawFish(c, f.player.x, f.player.y, f.player.angle, f.playerRadius, "#ffb703", f.player.tailPhase);

    // parçacıklar
    for (const p of f.particles) {
      c.globalAlpha = Math.max(0, Math.min(1, p.life * 2));
      c.fillStyle = p.color; c.beginPath(); c.arc(p.x, p.y, p.r, 0, TAU); c.fill();
    }
    c.globalAlpha = 1;

    // kazanç yazıları
    c.font = "800 13px sans-serif"; c.textAlign = "center"; c.lineJoin = "round"; c.lineWidth = 3; c.strokeStyle = "rgba(0,20,30,0.6)";
    for (const fl of f.floats) {
      c.globalAlpha = Math.max(0, Math.min(1, fl.life));
      c.strokeText(fl.text, fl.x, fl.y); c.fillStyle = fl.color; c.fillText(fl.text, fl.x, fl.y);
    }
    c.globalAlpha = 1;
    c.restore();

    // ekran katmanları
    if (b.fogAlpha > 0) { c.globalAlpha = b.fogAlpha; c.fillStyle = b.fog; c.fillRect(0, 0, W, H); c.globalAlpha = 1; }
    if (b.vignette > 0) {
      const key = W + "x" + H + "|" + b.vignette;
      if (this._vigKey !== key) {
        const g = c.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.3, W / 2, H / 2, Math.hypot(W, H) * 0.6);
        g.addColorStop(0, "rgba(0,5,15,0)"); g.addColorStop(1, `rgba(0,5,15,${b.vignette})`);
        this._vig = g; this._vigKey = key;
      }
      c.fillStyle = this._vig; c.fillRect(0, 0, W, H);
    }
    if (f.touch && f.touch.active) this._drawJoystick(c, f.touch, f.joyRadius);
  }

  _drawCurrent(c, cu, t) {
    c.save(); c.translate(cu.x, cu.y); c.rotate(Math.atan2(cu.dy, cu.dx));
    c.fillStyle = "rgba(110,235,255,0.09)";
    c.beginPath(); c.roundRect(0, -cu.width / 2, cu.len, cu.width, 40); c.fill();
    c.strokeStyle = "rgba(170,248,255,0.28)"; c.lineWidth = 2; c.setLineDash([28, 36]); c.lineDashOffset = -t * 180;
    c.beginPath(); c.moveTo(0, -cu.width * 0.22); c.lineTo(cu.len, -cu.width * 0.22); c.moveTo(0, cu.width * 0.22); c.lineTo(cu.len, cu.width * 0.22); c.stroke();
    c.setLineDash([]); c.restore();
  }

  // Mercan Geri Dönüşüm İstasyonu: 3 renkli kutu + dönen ♻ + parlayan halka
  _drawStation(c, st, b, t) {
    c.save(); c.translate(st.x, st.y);
    const pulse = 0.5 + 0.5 * Math.sin(t * 1.6);
    c.fillStyle = rgba(b.accent, 0.05 + 0.04 * pulse); circle(c, 0, 0, st.radius); c.fill();
    c.strokeStyle = rgba(b.accent, 0.35); c.lineWidth = 2; c.setLineDash([10, 14]); c.lineDashOffset = -t * 20;
    circle(c, 0, 0, st.radius); c.stroke(); c.setLineDash([]);
    // taş platform
    c.fillStyle = "rgba(20,70,84,0.85)"; c.beginPath(); c.ellipse(0, 18, 74, 30, 0, 0, TAU); c.fill();
    c.strokeStyle = rgba(b.accent, 0.7); c.lineWidth = 2; c.stroke();
    // kutular
    [[-38, "#3b82f6"], [0, "#22c55e"], [38, "#facc15"]].forEach(([x, col], i) => {
      const y = i === 1 ? -4 : 2;
      rr(c, x - 14, y - 22, 28, 34, 5); c.fillStyle = col; c.fill(); outline(c);
      rr(c, x - 16, y - 26, 32, 8, 3); c.fillStyle = darken(col, 0.3); c.fill(); outline(c);
      this._recycleIcon(c, x, y - 5, 7, 0, "rgba(255,255,255,0.9)");
    });
    // mercan süsleri
    [[-62, 10, 320], [62, 12, 20], [-50, 30, 345], [54, 30, 330]].forEach(([x, y, h]) => {
      c.fillStyle = `hsla(${h},70%,62%,0.8)`; circle(c, x, y, 6); c.fill(); circle(c, x + 5, y - 6, 4); c.fill();
    });
    // dönen büyük ♻
    c.shadowColor = b.accent; c.shadowBlur = 12 + 6 * pulse;
    this._recycleIcon(c, 0, -62, 16, t * 0.6, b.accent);
    c.restore();
  }

  _recycleIcon(c, x, y, r, rot, col) {
    c.save(); c.strokeStyle = col; c.fillStyle = col; c.lineWidth = Math.max(1.6, r * 0.22); c.lineCap = "round";
    for (let i = 0; i < 3; i++) {
      const a0 = rot + (i * TAU) / 3, a1 = a0 + (TAU / 3) * 0.7;
      c.beginPath(); c.arc(x, y, r, a0, a1); c.stroke();
      const px = x + Math.cos(a1) * r, py = y + Math.sin(a1) * r, tx = -Math.sin(a1), ty = Math.cos(a1), nx = Math.cos(a1), ny = Math.sin(a1);
      c.beginPath(); c.moveTo(px + tx * r * 0.5, py + ty * r * 0.5); c.lineTo(px + nx * r * 0.32, py + ny * r * 0.32); c.lineTo(px - nx * r * 0.32, py - ny * r * 0.32); c.closePath(); c.fill();
    }
    c.restore();
  }

  _drawTrash(c, tr, t, playerTier) {
    const spr = this.getTrashSprite(tr.def, tr.golden), r = tr.def.radius;
    const y = tr.y + Math.sin(t * 2.2 + tr.bob) * 3;
    c.save(); c.translate(tr.x, y); c.rotate(tr.rot);
    c.drawImage(spr.cv, -spr.half, -spr.half, spr.half * 2, spr.half * 2);
    if (tr.def.tier > playerTier) {
      c.rotate(-tr.rot);
      c.fillStyle = tr.lockFlash > 0 ? "#ff595e" : "rgba(0,0,0,0.58)";
      c.beginPath(); c.roundRect(-18, -r - 20, 36, 15, 6); c.fill();
      c.fillStyle = "#fff"; c.font = "bold 9px sans-serif"; c.textAlign = "center";
      c.fillText("🔒T" + tr.def.tier, 0, -r - 9);
    }
    c.restore();
  }

  // ---------------- balık ve dostlar ----------------
  drawFish(c, x, y, angle, r, color, phase) {
    c.save(); c.translate(x, y); c.rotate(angle);
    c.fillStyle = "rgba(0,15,28,0.28)"; c.beginPath(); c.ellipse(-2, 8, r * 1.15, r * 0.6, 0, 0, TAU); c.fill();
    const wag = Math.sin(phase) * r * 0.35;
    c.fillStyle = "#ff9f1c"; c.beginPath(); c.moveTo(-r * 0.85, 0); c.lineTo(-r * 1.65, -r * 0.65 + wag); c.lineTo(-r * 1.65, r * 0.65 + wag); c.closePath(); c.fill();
    c.fillStyle = "#ffbf69"; c.beginPath(); c.ellipse(0, r * 0.55, r * 0.38, r * 0.2, 0.5, 0, TAU); c.fill();
    const g = c.createLinearGradient(0, -r, 0, r); g.addColorStop(0, color); g.addColorStop(1, "#e76f51");
    c.fillStyle = g; c.beginPath(); c.ellipse(0, 0, r * 1.15, r * 0.78, 0, 0, TAU); c.fill();
    c.fillStyle = "#fff"; circle(c, r * 0.48, -r * 0.2, r * 0.24); c.fill();
    c.fillStyle = "#082032"; circle(c, r * 0.54, -r * 0.2, r * 0.12); c.fill();
    c.fillStyle = "#fff"; circle(c, r * 0.58, -r * 0.24, r * 0.045); c.fill();
    c.restore();
  }

  _drawHelper(c, h) {
    const r = h.def.radius, col = h.def.color;
    if (h.def.sprite === "crab") {
      c.save(); c.translate(h.x, h.y); c.rotate(h.angle);
      c.strokeStyle = darken(col, 0.3); c.lineWidth = r * 0.14; c.lineCap = "round";
      for (let i = -1; i <= 1; i += 2) for (let k = 0; k < 3; k++) {
        const sw = Math.sin(h.phase + k * 1.3 + i) * r * 0.18;
        c.beginPath(); c.moveTo(-r * 0.2 + k * r * 0.3 - r * 0.3, i * r * 0.4); c.lineTo(-r * 0.2 + k * r * 0.3 - r * 0.3 + sw, i * r * 0.95); c.stroke();
      }
      c.fillStyle = col; c.beginPath(); c.ellipse(0, 0, r * 0.9, r * 0.7, 0, 0, TAU); c.fill();
      [-1, 1].forEach(i => { c.beginPath(); c.arc(r * 0.95, i * r * 0.55, r * 0.34, 0, TAU); c.fill(); c.fillStyle = darken(col, 0.3); c.beginPath(); c.moveTo(r * 1.3, i * r * 0.55); c.lineTo(r * 0.95, i * r * 0.4); c.lineTo(r * 0.95, i * r * 0.7); c.fill(); c.fillStyle = col; });
      c.fillStyle = "#fff"; circle(c, r * 0.55, -r * 0.22, r * 0.17); c.fill(); circle(c, r * 0.55, r * 0.22, r * 0.17); c.fill();
      c.fillStyle = "#082032"; circle(c, r * 0.6, -r * 0.22, r * 0.08); c.fill(); circle(c, r * 0.6, r * 0.22, r * 0.08); c.fill();
      c.restore();
    } else if (h.def.sprite === "manta") {
      c.save(); c.translate(h.x, h.y); c.rotate(h.angle);
      const fl = Math.sin(h.phase * 0.7) * r * 0.45;
      c.fillStyle = col; c.beginPath(); c.moveTo(r * 1.1, 0);
      c.quadraticCurveTo(r * 0.2, -r * 0.6, -r * 0.25, -r * 1.6 + fl); c.quadraticCurveTo(-r * 0.3, -r * 0.4, -r * 0.7, 0);
      c.quadraticCurveTo(-r * 0.3, r * 0.4, -r * 0.25, r * 1.6 - fl); c.quadraticCurveTo(r * 0.2, r * 0.6, r * 1.1, 0); c.fill();
      c.strokeStyle = darken(col, 0.3); c.lineWidth = 2; c.beginPath(); c.moveTo(-r * 0.7, 0); c.lineTo(-r * 1.8, Math.sin(h.phase) * r * 0.2); c.stroke();
      c.fillStyle = "#fff"; circle(c, r * 0.7, -r * 0.22, r * 0.12); c.fill(); circle(c, r * 0.7, r * 0.22, r * 0.12); c.fill();
      c.fillStyle = "#082032"; circle(c, r * 0.74, -r * 0.22, r * 0.06); c.fill(); circle(c, r * 0.74, r * 0.22, r * 0.06); c.fill();
      c.restore();
    } else if (h.def.sprite === "turtle") {
      c.save(); c.translate(h.x, h.y); c.rotate(h.angle);
      c.fillStyle = darken(col, 0.15);
      [[0.5, -1], [0.5, 1], [-0.5, -1], [-0.5, 1]].forEach(([x, s], i) => {
        c.save(); c.translate(r * x, s * r * 0.7); c.rotate(s * (0.6 + Math.sin(h.phase * 0.6 + i) * 0.3)); c.beginPath(); c.ellipse(0, 0, r * 0.5, r * 0.2, 0, 0, TAU); c.fill(); c.restore();
      });
      circle(c, r * 1.05, 0, r * 0.3); c.fill();
      c.fillStyle = "#082032"; circle(c, r * 1.15, -r * 0.1, r * 0.06); c.fill(); circle(c, r * 1.15, r * 0.1, r * 0.06); c.fill();
      c.fillStyle = col; c.beginPath(); c.ellipse(0, 0, r * 0.95, r * 0.75, 0, 0, TAU); c.fill();
      c.strokeStyle = darken(col, 0.4); c.lineWidth = 1.4; c.beginPath(); c.ellipse(0, 0, r * 0.6, r * 0.45, 0, 0, TAU); c.stroke();
      c.beginPath(); c.moveTo(-r * 0.6, 0); c.lineTo(r * 0.6, 0); c.moveTo(0, -r * 0.45); c.lineTo(0, r * 0.45); c.stroke();
      c.restore();
    } else {
      this.drawFish(c, h.x, h.y, h.angle, r, col, h.phase);
    }
  }

  // Dokunmatik/fare yön göstergesi: balığın önünde baloncuk dizisi + halka yayı
  _drawDirection(c, f, t) {
    const fx = f.fx, p = f.player, pr = f.playerRadius, a = Math.atan2(fx.dy, fx.dx), k = 0.35 + 0.65 * fx.f;
    c.save(); c.translate(p.x, p.y);
    c.strokeStyle = `rgba(190,250,255,${0.25 + 0.3 * k})`; c.lineWidth = 3; c.lineCap = "round";
    c.beginPath(); c.arc(0, 0, pr * 1.45 + 6, a - 0.55, a + 0.55); c.stroke();
    for (let i = 0; i < 3; i++) {
      const ph = (t * 1.6 + i / 3) % 1, d = pr * 1.45 + 18 + ph * 54 * k;
      c.globalAlpha = (1 - ph) * 0.6;
      c.strokeStyle = "rgba(210,252,255,1)"; c.lineWidth = 1.8;
      c.beginPath(); c.arc(Math.cos(a) * d, Math.sin(a) * d, 5 - ph * 2.5, 0, TAU); c.stroke();
    }
    c.restore();
  }

  _drawJoystick(c, touch, R) {
    const dx = touch.x - touch.ox, dy = touch.y - touch.oy, d = Math.hypot(dx, dy) || 1, m = Math.min(d, R);
    c.save();
    c.fillStyle = "rgba(190,250,255,0.07)"; c.strokeStyle = "rgba(190,250,255,0.35)"; c.lineWidth = 2;
    circle(c, touch.ox, touch.oy, R); c.fill(); c.stroke();
    c.fillStyle = "rgba(190,250,255,0.4)"; c.strokeStyle = "rgba(255,255,255,0.7)";
    circle(c, touch.ox + (dx / d) * m, touch.oy + (dy / d) * m, 22); c.fill(); c.stroke();
    c.restore();
  }
}

export { Renderer };
