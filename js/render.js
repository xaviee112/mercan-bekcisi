// =========================================================================
// GERÇEK 3D ÇİZİM MOTORU (Three.js WebGL) — Mercan Bekçisi (Indie 3D Kalite)
// - iOS Safari uyumlu: EffectComposer / UnrealBloomPass YOK, doğrudan render.
// - ACESFilmicToneMapping (0.95) + FogExp2 + HemisphereLight + DirectionalLight.
// - Hareketli prosedürel su altı kostik (caustics) shader + zarif güneş huzmeleri.
// - Canlanan dünya: temizlik yüzdesi (%0 -> %100) arttıkça soluk mercanlar pastel
//   renklere bürünür ve su berrak turkuaza açılır.
// - Prosedürel dokulu/etiketli Tier 1-6 InstancedMesh çöpler + Altın hale halkası.
// - İki tonlu, yanakları kızarık, çift parlak gözlü balık; hıza bağlı kuyruk/eğilme,
//   squash & stretch yutma animasyonu ve Fever (Turbo Akıntı) altın ışıltısı.
// - Hafif 2D overlay: 🔒T rozetleri, uçan +kabuk, ekran dışı pusula okları, joystick.
// =========================================================================
import * as THREE from "three";

const TAU = Math.PI * 2;
const SCALE = 0.1;      // 10 oyun birimi = 1 Three.js 3D birimi (3200 -> 320)
const SWIM_Y = 2.6;     // Balık, dostlar ve çöplerin yüzme yüksekliği

// Eski tarayıcılar (Safari < 16) için 2D overlay roundRect polyfill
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

function shadeColor(hex, factor) {
  const c = new THREE.Color(hex);
  if (factor >= 1) c.lerp(new THREE.Color(0xffffff), Math.min(1, factor - 1));
  else c.multiplyScalar(Math.max(0, factor));
  return c;
}

function seafloorY(x, z) {
  const dist = Math.hypot(x, z);
  const flat = Math.min(1, Math.max(0, (dist - 13) / 14));
  return (Math.sin(x * 0.055) * Math.cos(z * 0.055) + 0.5 * Math.sin((x + z) * 0.085)) * 0.52 * flat;
}

function wrapAngleDiff(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= TAU;
  while (d < -Math.PI) d += TAU;
  return d;
}

/**
 * Birden fazla geometri parçasını tek bir vertex-renkli + UV'li BufferGeometry içinde birleştirir.
 * Böylece dokulu ve çok renkli 3D çöpler tek InstancedMesh draw call ile çizilir.
 */
function mergeParts(parts) {
  const prepared = [];
  let totalVerts = 0;
  const mat4 = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const posV = new THREE.Vector3();
  const scaleV = new THREE.Vector3();

  for (const p of parts) {
    const g = p.geo.index ? p.geo.toNonIndexed() : p.geo.clone();
    if (!g.attributes.normal) g.computeVertexNormals();
    posV.set(...(p.pos || [0, 0, 0]));
    euler.set(...(p.rot || [0, 0, 0]));
    quat.setFromEuler(euler);
    scaleV.set(...(p.scale || [1, 1, 1]));
    mat4.compose(posV, quat, scaleV);
    g.applyMatrix4(mat4);
    const count = g.attributes.position.count;
    totalVerts += count;
    const col = p.color instanceof THREE.Color ? p.color : new THREE.Color(p.color);
    prepared.push({ g, col, count });
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);

  let offset = 0;
  for (const { g, col, count } of prepared) {
    positions.set(g.attributes.position.array, offset * 3);
    normals.set(g.attributes.normal.array, offset * 3);
    if (g.attributes.uv) {
      uvs.set(g.attributes.uv.array, offset * 2);
    }
    for (let i = 0; i < count; i++) {
      const idx = (offset + i) * 3;
      colors[idx] = col.r;
      colors[idx + 1] = col.g;
      colors[idx + 2] = col.b;
    }
    offset += count;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  merged.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  merged.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  merged.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  merged.computeBoundingSphere();
  return merged;
}

// =========================================================================
// PROSEDÜREL DOKULAR (Kum, kostik ağı, güneş huzmesi, akıntı, gölge, balık, çöp)
// =========================================================================
function createSandTexture() {
  const cv = document.createElement("canvas");
  cv.width = cv.height = 256;
  const c = cv.getContext("2d");
  c.fillStyle = "#f7f1e3";
  c.fillRect(0, 0, 256, 256);

  // Çok yumuşak, doğal rüzgar/akıntı kum kıvrımları
  const rng = mulberry32(4242);
  for (let i = 0; i < 10; i++) {
    const y = (i / 10) * 256;
    c.strokeStyle = i % 2 ? "rgba(255,253,245,0.22)" : "rgba(155,132,96,0.065)";
    c.lineWidth = 10 + rng() * 8;
    c.beginPath();
    for (let x = 0; x <= 256; x += 16) {
      const wy = y + Math.sin((x / 256) * TAU + i * 0.85) * 9;
      if (x === 0) c.moveTo(x, wy); else c.lineTo(x, wy);
    }
    c.stroke();
  }
  // İnce doğal kum taneleri & minik deniz kabuğu kırıntıları
  for (let i = 0; i < 1400; i++) {
    const x = rng() * 256, y = rng() * 256;
    const r = rng();
    c.fillStyle = r > 0.55 ? "rgba(255,252,240,0.20)" : r > 0.08 ? "rgba(118,98,68,0.085)" : "rgba(218,192,162,0.22)";
    c.fillRect(x, y, r < 0.04 ? 3 : 2, 2);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(14, 14);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Kusursuz döşenen (tileable) 7x7 Voronoi kostik ışık ağı dokusu. */
function createCausticsTexture() {
  const size = 256;
  const cells = 7;
  const rng = mulberry32(8191);
  const ptsX = new Float32Array(cells * cells);
  const ptsY = new Float32Array(cells * cells);
  for (let cy = 0; cy < cells; cy++) {
    for (let cx = 0; cx < cells; cx++) {
      const idx = cy * cells + cx;
      ptsX[idx] = cx + 0.16 + rng() * 0.68;
      ptsY[idx] = cy + 0.16 + rng() * 0.68;
    }
  }

  const cv = document.createElement("canvas");
  cv.width = cv.height = size;
  const c = cv.getContext("2d");
  const img = c.createImageData(size, size);
  const data = img.data;

  for (let y = 0; y < size; y++) {
    const py = (y / size) * cells;
    const gy = Math.floor(py);
    for (let x = 0; x < size; x++) {
      const px = (x / size) * cells;
      const gx = Math.floor(px);
      let d1 = 999, d2 = 999;

      for (let oy = -1; oy <= 1; oy++) {
        const ny = (gy + oy + cells) % cells;
        const wrapY = gy + oy < 0 ? -cells : gy + oy >= cells ? cells : 0;
        for (let ox = -1; ox <= 1; ox++) {
          const nx = (gx + ox + cells) % cells;
          const wrapX = gx + ox < 0 ? -cells : gx + ox >= cells ? cells : 0;
          const idx = ny * cells + nx;
          const dx = px - (ptsX[idx] + wrapX);
          const dy = py - (ptsY[idx] + wrapY);
          const dist = Math.hypot(dx, dy);
          if (dist < d1) { d2 = d1; d1 = dist; }
          else if (dist < d2) { d2 = dist; }
        }
      }

      const edge = Math.max(0, Math.min(1, 1 - (d2 - d1) * 4.8));
      const v = Math.pow(edge, 2.15);
      const val = Math.min(255, Math.round(v * 255));
      const p = (y * size + x) * 4;
      data[p] = Math.round(val * 0.85);
      data[p + 1] = val;
      data[p + 2] = val;
      data[p + 3] = 255;
    }
  }
  c.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Yumuşak su üstü güneş huzmesi (god-ray) dokusu. */
function createSunbeamTexture() {
  const cv = document.createElement("canvas");
  cv.width = 128; cv.height = 256;
  const c = cv.getContext("2d");
  c.clearRect(0, 0, 128, 256);

  // Yatay yumuşak sönümleme
  const hGrad = c.createLinearGradient(0, 0, 128, 0);
  hGrad.addColorStop(0, "rgba(255,255,255,0)");
  hGrad.addColorStop(0.28, "rgba(215,252,255,0.42)");
  hGrad.addColorStop(0.5, "rgba(255,255,255,0.92)");
  hGrad.addColorStop(0.72, "rgba(215,252,255,0.42)");
  hGrad.addColorStop(1, "rgba(255,255,255,0)");
  c.fillStyle = hGrad;
  c.fillRect(0, 0, 128, 256);

  // Dikey yumuşak sönümleme (yukarıdan aşağı süzülür, kenarlar görünmez)
  c.globalCompositeOperation = "destination-in";
  const vGrad = c.createLinearGradient(0, 0, 0, 256);
  vGrad.addColorStop(0, "rgba(255,255,255,0)");
  vGrad.addColorStop(0.18, "rgba(255,255,255,0.95)");
  vGrad.addColorStop(0.72, "rgba(255,255,255,0.45)");
  vGrad.addColorStop(1, "rgba(255,255,255,0)");
  c.fillStyle = vGrad;
  c.fillRect(0, 0, 128, 256);
  c.globalCompositeOperation = "source-over";

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createCurrentTexture() {
  const cv = document.createElement("canvas");
  cv.width = 256; cv.height = 128;
  const c = cv.getContext("2d");
  c.clearRect(0, 0, 256, 128);

  const grad = c.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0, "rgba(110,235,255,0.0)");
  grad.addColorStop(0.5, "rgba(130,242,255,0.24)");
  grad.addColorStop(1, "rgba(110,235,255,0.0)");
  c.fillStyle = grad;
  c.fillRect(0, 0, 256, 128);

  c.strokeStyle = "rgba(210,252,255,0.78)";
  c.lineWidth = 6;
  c.lineCap = "round";
  c.lineJoin = "round";
  for (let i = 0; i < 3; i++) {
    const x = 36 + i * 84;
    c.beginPath();
    c.moveTo(x - 16, 26); c.lineTo(x + 14, 64); c.lineTo(x - 16, 102);
    c.stroke();
  }

  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createShadowTexture() {
  const cv = document.createElement("canvas");
  cv.width = cv.height = 64;
  const c = cv.getContext("2d");
  const g = c.createRadialGradient(32, 32, 4, 32, 32, 30);
  g.addColorStop(0, "rgba(2, 14, 24, 0.42)");
  g.addColorStop(0.6, "rgba(2, 14, 24, 0.16)");
  g.addColorStop(1, "rgba(2, 14, 24, 0.0)");
  c.fillStyle = g;
  c.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** İki tonlu tatlı balık gövde dokusu (sırt sıcak turuncu, karın krem-beyaz). */
function createFishBodyTexture(topHex, bellyHex) {
  const cv = document.createElement("canvas");
  cv.width = 128; cv.height = 128;
  const c = cv.getContext("2d");
  const g = c.createLinearGradient(0, 0, 0, 128);
  g.addColorStop(0.0, topHex);
  g.addColorStop(0.56, topHex);
  g.addColorStop(0.76, bellyHex);
  g.addColorStop(1.0, bellyHex);
  c.fillStyle = g;
  c.fillRect(0, 0, 128, 128);

  // Çok hafif pul parlaklık dokusu
  c.fillStyle = "rgba(255,255,255,0.12)";
  for (let row = 1; row < 5; row++) {
    for (let col = 0; col < 8; col++) {
      const ox = (row % 2) * 8;
      c.beginPath();
      c.arc(col * 16 + ox, row * 14, 6, Math.PI * 0.15, Math.PI * 0.85);
      c.fill();
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Tier 1-6 çöpler için okunaklı yüksek kontrastlı prosedürel doku/etiket üretir. */
function createTrashTexture(shape) {
  const cv = document.createElement("canvas");
  cv.width = cv.height = 128;
  const c = cv.getContext("2d");
  c.fillStyle = "#ffffff";
  c.fillRect(0, 0, 128, 128);

  switch (shape) {
    case "dot": {
      // Parlak mikroplastik faset benekleri
      c.fillStyle = "rgba(255,255,255,0.9)";
      c.fillRect(0, 0, 128, 128);
      for (let i = 0; i < 16; i++) {
        c.fillStyle = i % 2 ? "rgba(255,230,240,0.8)" : "rgba(180,80,100,0.22)";
        c.beginPath();
        c.arc((i * 37) % 128, (i * 59) % 128, 8 + (i % 4) * 4, 0, TAU);
        c.fill();
      }
      break;
    }
    case "cap": {
      // Şişe kapağı radyal tırtık çizgileri + parlak kenar bandı
      c.fillStyle = "rgba(0,0,0,0.16)";
      for (let x = 0; x < 128; x += 8) c.fillRect(x, 0, 3, 128);
      c.strokeStyle = "rgba(255,255,255,0.88)";
      c.lineWidth = 6;
      c.beginPath(); c.arc(64, 64, 34, 0, TAU); c.stroke();
      c.fillStyle = "rgba(255,255,255,0.65)";
      c.fillRect(0, 56, 128, 14);
      break;
    }
    case "stick": {
      // İzmarit kâğıt çizgisi ve filtre benekleri
      c.fillStyle = "rgba(90,50,15,0.14)";
      for (let i = 0; i < 90; i++) {
        c.fillRect((i * 29) % 128, (i * 43) % 128, 3, 3);
      }
      c.fillStyle = "rgba(0,0,0,0.12)";
      for (let y = 0; y < 128; y += 16) c.fillRect(0, y, 128, 2);
      break;
    }
    case "bottle": {
      // Pet şişe kaburgaları + net H2O dalga etiketi
      c.fillStyle = "rgba(255,255,255,0.88)";
      c.fillRect(0, 0, 128, 128);
      c.fillStyle = "rgba(0,70,120,0.14)";
      for (let y = 10; y < 128; y += 18) c.fillRect(0, y, 128, 4);
      // H2O şerit bandı
      c.fillStyle = "#e11d48";
      c.fillRect(0, 42, 128, 44);
      c.fillStyle = "#ffffff";
      c.fillRect(0, 52, 128, 24);
      c.fillStyle = "#0284c7";
      c.font = "900 18px sans-serif";
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText("H2O", 34, 64);
      c.fillText("H2O", 94, 64);
      break;
    }
    case "can": {
      // Teneke kutu metalik parıltı + soda amblem çizgisi
      const g = c.createLinearGradient(0, 0, 128, 0);
      g.addColorStop(0, "#ffffff"); g.addColorStop(0.5, "#e2e8f0"); g.addColorStop(1, "#ffffff");
      c.fillStyle = g;
      c.fillRect(0, 0, 128, 128);
      c.fillStyle = "#dc2626";
      c.fillRect(0, 48, 128, 32);
      c.fillStyle = "#ffffff";
      c.beginPath(); c.arc(32, 64, 11, 0, TAU); c.arc(96, 64, 11, 0, TAU); c.fill();
      c.fillStyle = "rgba(0,0,0,0.12)";
      c.fillRect(0, 12, 128, 4); c.fillRect(0, 112, 128, 4);
      break;
    }
    case "chair": {
      // Plastik sandalye oluk çizgileri
      c.fillStyle = "rgba(40,60,80,0.14)";
      for (let y = 12; y < 128; y += 22) c.fillRect(10, y, 108, 7);
      break;
    }
    case "tire": {
      // Araba lastiği kalın çapraz sırt izleri
      c.fillStyle = "#d4dae0";
      c.fillRect(0, 0, 128, 128);
      c.strokeStyle = "#3f4750";
      c.lineWidth = 10;
      for (let i = -128; i < 256; i += 24) {
        c.beginPath(); c.moveTo(i, 0); c.lineTo(i + 64, 64); c.lineTo(i, 128); c.stroke();
      }
      break;
    }
    case "barrel": {
      // Batık varil sarı-siyah tehlike şeridi + metal ek yeri & pas lekesi
      c.fillStyle = "#f4f4f5";
      c.fillRect(0, 0, 128, 128);
      c.fillStyle = "#facc15";
      c.fillRect(0, 40, 128, 48);
      c.fillStyle = "#18181b";
      for (let i = -64; i < 192; i += 28) {
        c.beginPath();
        c.moveTo(i, 40); c.lineTo(i + 14, 40);
        c.lineTo(i - 6, 88); c.lineTo(i - 20, 88);
        c.closePath(); c.fill();
      }
      c.fillStyle = "rgba(120,53,15,0.28)";
      c.beginPath(); c.arc(28, 22, 16, 0, TAU); c.arc(98, 108, 18, 0, TAU); c.fill();
      break;
    }
    case "fridge": {
      // Emaye doku + kapı çizgisi + yeşil eko rozet + hafif pas
      c.fillStyle = "#f8fafc";
      c.fillRect(0, 0, 128, 128);
      c.fillStyle = "#475569";
      c.fillRect(0, 48, 128, 4);
      c.fillStyle = "#22c55e";
      c.fillRect(16, 18, 22, 16);
      c.fillStyle = "rgba(146,64,14,0.28)";
      c.beginPath(); c.ellipse(92, 100, 22, 12, 0.2, 0, TAU); c.fill();
      break;
    }
    case "boat": {
      // Ahşap tahta dokusu + çivi noktaları
      c.fillStyle = "#f4eee6";
      c.fillRect(0, 0, 128, 128);
      c.fillStyle = "rgba(68,40,20,0.28)";
      for (let y = 0; y < 128; y += 21) c.fillRect(0, y, 128, 3);
      c.fillStyle = "rgba(40,24,10,0.35)";
      for (let y = 10; y < 128; y += 21) { c.fillRect(12, y, 4, 4); c.fillRect(112, y, 4, 4); }
      break;
    }
    case "car": {
      // Yarış şeridi + metalik aşınma
      c.fillStyle = "#f1f5f9";
      c.fillRect(0, 0, 128, 128);
      c.fillStyle = "rgba(255,255,255,0.75)";
      c.fillRect(0, 52, 128, 18);
      c.fillStyle = "rgba(120,53,15,0.26)";
      c.beginPath(); c.arc(24, 96, 18, 0, TAU); c.arc(104, 24, 14, 0, TAU); c.fill();
      break;
    }
    case "container": {
      // Oluklu çelik gölge çizgileri + MB-06 stencili
      for (let x = 0; x < 128; x += 12) {
        c.fillStyle = (x / 12) % 2 ? "rgba(0,0,0,0.22)" : "rgba(255,255,255,0.16)";
        c.fillRect(x, 0, 6, 128);
      }
      c.fillStyle = "rgba(255,255,255,0.92)";
      c.fillRect(16, 44, 96, 36);
      c.fillStyle = "#1e293b";
      c.font = "900 22px monospace";
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText("MB-06", 64, 63);
      break;
    }
    case "tank": {
      // Perçin çizgileri + kırmızı/beyaz tehlike rombu
      c.fillStyle = "#f8fafc";
      c.fillRect(0, 0, 128, 128);
      c.fillStyle = "rgba(0,0,0,0.22)";
      c.fillRect(0, 32, 128, 3); c.fillRect(0, 96, 128, 3);
      for (let x = 8; x < 128; x += 16) {
        c.beginPath(); c.arc(x, 28, 2.5, 0, TAU); c.arc(x, 100, 2.5, 0, TAU); c.fill();
      }
      c.save(); c.translate(64, 64); c.rotate(Math.PI / 4);
      c.fillStyle = "#fff"; c.fillRect(-16, -16, 32, 32);
      c.strokeStyle = "#b91c1c"; c.lineWidth = 4; c.strokeRect(-16, -16, 32, 32);
      c.fillStyle = "#b91c1c"; c.fillRect(-6, -6, 12, 12);
      c.restore();
      break;
    }
    default:
      break;
  }

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// =========================================================================
// TİER 1-6 STYLIZED LOW-POLY 3D ÇÖP GEOMETRİLERİ (birim yarıçap r = 1)
// =========================================================================
function buildTrashGeometry(shape, hexColor) {
  const col = new THREE.Color(hexColor);
  const dark = shadeColor(hexColor, 0.68);
  const light = shadeColor(hexColor, 1.32);

  switch (shape) {
    // Tier 1: Mikroplastik — 3 canlı plastik parçacık kümesi
    case "dot":
      return mergeParts([
        { geo: new THREE.IcosahedronGeometry(0.72, 1), color: col, pos: [0, 0, 0] },
        { geo: new THREE.DodecahedronGeometry(0.38, 0), color: light, pos: [0.68, 0.2, -0.44], rot: [0.5, 0.7, 0] },
        { geo: new THREE.OctahedronGeometry(0.4, 0), color: dark, pos: [-0.62, -0.1, 0.48], rot: [0.3, 1.1, 0.4] }
      ]);

    // Tier 1: Şişe kapağı — tırtıklı plastik kapak diski
    case "cap":
      return mergeParts([
        { geo: new THREE.CylinderGeometry(1.02, 1.06, 0.46, 14), color: col, pos: [0, 0, 0] },
        { geo: new THREE.CylinderGeometry(0.76, 0.76, 0.5, 12), color: light, pos: [0, 0.04, 0] },
        { geo: new THREE.TorusGeometry(0.64, 0.085, 6, 12), color: "#ffffff", pos: [0, 0.26, 0], rot: [Math.PI / 2, 0, 0] }
      ]);

    // Tier 1: İzmarit — turuncu filtre + beyaz kâğıt + kül ucu
    case "stick":
      return mergeParts([
        { geo: new THREE.CylinderGeometry(0.29, 0.29, 0.85, 8), color: col, pos: [0.58, 0, 0], rot: [0, 0, Math.PI / 2] },
        { geo: new THREE.CylinderGeometry(0.28, 0.28, 0.92, 8), color: "#faf7f0", pos: [-0.28, 0, 0], rot: [0, 0, Math.PI / 2] },
        { geo: new THREE.CylinderGeometry(0.29, 0.27, 0.28, 8), color: "#3f3f46", pos: [-0.85, 0, 0], rot: [0, 0, Math.PI / 2] }
      ]);

    // Tier 2: Pet şişe — açık mavi gövde + beyaz H2O etiket bandı + mavi kapak
    case "bottle":
      return mergeParts([
        { geo: new THREE.CylinderGeometry(0.46, 0.48, 1.32, 10), color: col, pos: [-0.12, 0, 0], rot: [0, 0, Math.PI / 2] },
        { geo: new THREE.CylinderGeometry(0.2, 0.45, 0.36, 10), color: light, pos: [0.68, 0, 0], rot: [0, 0, Math.PI / 2] },
        { geo: new THREE.CylinderGeometry(0.23, 0.23, 0.24, 10), color: "#2563eb", pos: [0.96, 0, 0], rot: [0, 0, Math.PI / 2] },
        { geo: new THREE.CylinderGeometry(0.495, 0.495, 0.56, 10), color: "#ffffff", pos: [-0.08, 0, 0], rot: [0, 0, Math.PI / 2] }
      ]);

    // Tier 2: Teneke kutu — canlı gövde + parlak etiket + gümüş kapaklar
    case "can":
      return mergeParts([
        { geo: new THREE.CylinderGeometry(0.56, 0.56, 1.38, 12), color: col, pos: [0, 0, 0], rot: [0, 0, Math.PI / 2] },
        { geo: new THREE.CylinderGeometry(0.578, 0.578, 0.62, 12), color: "#ffffff", pos: [0, 0, 0], rot: [0, 0, Math.PI / 2] },
        { geo: new THREE.CylinderGeometry(0.52, 0.56, 0.14, 12), color: "#e2e8f0", pos: [0.74, 0, 0], rot: [0, 0, Math.PI / 2] },
        { geo: new THREE.CylinderGeometry(0.56, 0.52, 0.14, 12), color: "#cbd5e1", pos: [-0.74, 0, 0], rot: [0, 0, Math.PI / 2] }
      ]);

    // Tier 3: Plastik sandalye
    case "chair":
      return mergeParts([
        { geo: new THREE.BoxGeometry(1.18, 0.16, 1.1), color: "#ffffff", pos: [0, 0.05, 0] },
        { geo: new THREE.BoxGeometry(1.14, 1.05, 0.15), color: col, pos: [0, 0.62, -0.48] },
        { geo: new THREE.BoxGeometry(0.14, 0.82, 0.14), color: dark, pos: [-0.48, -0.4, -0.44] },
        { geo: new THREE.BoxGeometry(0.14, 0.82, 0.14), color: dark, pos: [0.48, -0.4, -0.44] },
        { geo: new THREE.BoxGeometry(0.14, 0.82, 0.14), color: dark, pos: [-0.48, -0.4, 0.44] },
        { geo: new THREE.BoxGeometry(0.14, 0.82, 0.14), color: dark, pos: [0.48, -0.4, 0.44] }
      ]);

    // Tier 3: Araba lastiği — kalın torus + jant
    case "tire":
      return mergeParts([
        { geo: new THREE.TorusGeometry(0.68, 0.32, 10, 18), color: "#6b7280", rot: [Math.PI / 2, 0, 0] },
        { geo: new THREE.CylinderGeometry(0.42, 0.42, 0.34, 12), color: "#e2e8f0", pos: [0, 0, 0] },
        { geo: new THREE.CylinderGeometry(0.18, 0.18, 0.42, 8), color: "#475569", pos: [0, 0, 0] }
      ]);

    // Tier 4: Batık varil
    case "barrel":
      return mergeParts([
        { geo: new THREE.CylinderGeometry(0.62, 0.62, 1.56, 12), color: col, pos: [0, 0, 0], rot: [0.25, 0, Math.PI / 2] },
        { geo: new THREE.CylinderGeometry(0.64, 0.64, 0.44, 12), color: "#ffffff", pos: [0, 0, 0], rot: [0.25, 0, Math.PI / 2] },
        { geo: new THREE.TorusGeometry(0.64, 0.055, 6, 12), color: "#1e293b", pos: [0.52, 0, 0], rot: [0, Math.PI / 2, 0] },
        { geo: new THREE.TorusGeometry(0.64, 0.055, 6, 12), color: "#1e293b", pos: [-0.52, 0, 0], rot: [0, Math.PI / 2, 0] }
      ]);

    // Tier 4: Eski buzdolabı
    case "fridge":
      return mergeParts([
        { geo: new THREE.BoxGeometry(1.05, 1.62, 0.85), color: "#ffffff", pos: [0, 0, 0] },
        { geo: new THREE.BoxGeometry(1.07, 0.06, 0.87), color: "#475569", pos: [0, 0.28, 0] },
        { geo: new THREE.BoxGeometry(0.1, 0.36, 0.12), color: "#334155", pos: [0.35, 0.55, 0.46] },
        { geo: new THREE.BoxGeometry(0.1, 0.56, 0.12), color: "#334155", pos: [0.35, -0.15, 0.46] }
      ]);

    // Tier 5: Tekne enkazı
    case "boat":
      return mergeParts([
        { geo: new THREE.BoxGeometry(1.55, 0.56, 0.92), color: col, pos: [-0.1, -0.1, 0] },
        { geo: new THREE.ConeGeometry(0.56, 0.82, 4), color: dark, pos: [0.95, -0.08, 0], rot: [0, Math.PI / 4, -Math.PI / 2] },
        { geo: new THREE.BoxGeometry(1.65, 0.12, 0.98), color: "#e6b884", pos: [-0.06, 0.2, 0] },
        { geo: new THREE.CylinderGeometry(0.06, 0.08, 1.25, 6), color: "#4a3426", pos: [0.05, 0.72, 0], rot: [0, 0, -0.16] },
        { geo: new THREE.BoxGeometry(0.58, 0.65, 0.06), color: "#f8fafc", pos: [0.35, 0.72, 0.06], rot: [0, 0.2, -0.15] }
      ]);

    // Tier 5: Hurda araba
    case "car":
      return mergeParts([
        { geo: new THREE.BoxGeometry(1.88, 0.52, 0.98), color: col, pos: [0, -0.05, 0] },
        { geo: new THREE.BoxGeometry(1.0, 0.46, 0.86), color: light, pos: [-0.08, 0.42, 0] },
        { geo: new THREE.BoxGeometry(1.04, 0.32, 0.72), color: "#bae6fd", pos: [-0.08, 0.42, 0] },
        { geo: new THREE.BoxGeometry(0.12, 0.18, 0.74), color: "#fde68a", pos: [0.92, -0.02, 0] },
        { geo: new THREE.CylinderGeometry(0.24, 0.24, 0.2, 10), color: "#1e293b", pos: [0.56, -0.32, 0.48], rot: [Math.PI / 2, 0, 0] },
        { geo: new THREE.CylinderGeometry(0.24, 0.24, 0.2, 10), color: "#1e293b", pos: [0.56, -0.32, -0.48], rot: [Math.PI / 2, 0, 0] },
        { geo: new THREE.CylinderGeometry(0.24, 0.24, 0.2, 10), color: "#1e293b", pos: [-0.56, -0.32, 0.48], rot: [Math.PI / 2, 0, 0] },
        { geo: new THREE.CylinderGeometry(0.24, 0.24, 0.2, 10), color: "#1e293b", pos: [-0.56, -0.32, -0.48], rot: [Math.PI / 2, 0, 0] }
      ]);

    // Tier 6: Kargo konteyneri
    case "container": {
      const parts = [
        { geo: new THREE.BoxGeometry(1.92, 0.94, 0.96), color: col, pos: [0, 0, 0] },
        { geo: new THREE.BoxGeometry(1.96, 0.12, 1.0), color: dark, pos: [0, 0.46, 0] },
        { geo: new THREE.BoxGeometry(1.96, 0.12, 1.0), color: dark, pos: [0, -0.46, 0] },
        { geo: new THREE.BoxGeometry(0.08, 0.82, 0.08), color: "#e2e8f0", pos: [0.97, 0, 0.22] },
        { geo: new THREE.BoxGeometry(0.08, 0.82, 0.08), color: "#e2e8f0", pos: [0.97, 0, -0.22] }
      ];
      return mergeParts(parts);
    }

    // Tier 6: Petrol tankı
    case "tank":
      return mergeParts([
        { geo: new THREE.CylinderGeometry(0.56, 0.56, 1.5, 14), color: col, pos: [0, 0, 0], rot: [0, 0, Math.PI / 2] },
        { geo: new THREE.SphereGeometry(0.56, 12, 10), color: dark, pos: [0.75, 0, 0] },
        { geo: new THREE.SphereGeometry(0.56, 12, 10), color: dark, pos: [-0.75, 0, 0] },
        { geo: new THREE.TorusGeometry(0.58, 0.055, 6, 14), color: "#334155", pos: [0.42, 0, 0], rot: [0, Math.PI / 2, 0] },
        { geo: new THREE.TorusGeometry(0.58, 0.055, 6, 14), color: "#334155", pos: [-0.42, 0, 0], rot: [0, Math.PI / 2, 0] },
        { geo: new THREE.CylinderGeometry(0.16, 0.2, 0.28, 8), color: "#475569", pos: [0, 0.64, 0] }
      ]);

    default:
      return mergeParts([{ geo: new THREE.IcosahedronGeometry(0.8, 1), color: col }]);
  }
}

// =========================================================================
// ŞİRİN 3D BALIK & YARDIMCI DOST MODELLERİ (+X yönüne bakar)
// =========================================================================
function createCuteFishModel(bodyHex, finHex, stripeHex, bodyTex = null) {
  const root = new THREE.Group();

  const bodyMat = new THREE.MeshStandardMaterial({
    color: bodyTex ? 0xffffff : bodyHex,
    map: bodyTex || null,
    roughness: 0.28,
    metalness: 0.06
  });
  const finMat = new THREE.MeshStandardMaterial({ color: finHex, roughness: 0.34, metalness: 0.04 });
  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.14, metalness: 0.0 });
  const pupilMat = new THREE.MeshStandardMaterial({ color: 0x061926, roughness: 0.08, metalness: 0.18 });
  const blushMat = new THREE.MeshStandardMaterial({ color: 0xff758f, roughness: 0.55, transparent: true, opacity: 0.58 });

  // Daha yuvarlak, tombul ve tatlı gövde
  const body = new THREE.Mesh(new THREE.SphereGeometry(1.0, 22, 16), bodyMat);
  body.scale.set(1.2, 0.94, 0.8);
  root.add(body);

  // Palyaço balığı şerit (isteğe bağlı)
  if (stripeHex) {
    const stripeMat = new THREE.MeshStandardMaterial({ color: stripeHex, roughness: 0.34 });
    const stripe = new THREE.Mesh(new THREE.TorusGeometry(0.8, 0.14, 10, 22), stripeMat);
    stripe.rotation.y = Math.PI / 2;
    stripe.scale.set(0.98, 1.07, 0.86);
    stripe.position.set(0.08, 0, 0);
    root.add(stripe);
  }

  // Yumuşak sırt yüzgeci
  const dorsal = new THREE.Mesh(new THREE.SphereGeometry(0.5, 14, 10), finMat);
  dorsal.scale.set(1.3, 0.88, 0.24);
  dorsal.position.set(-0.08, 0.84, 0);
  dorsal.rotation.z = 0.26;
  root.add(dorsal);

  // Kuyruk pivotu (kalp biçimli yuvarlatılmış yüzgeç)
  const tailPivot = new THREE.Group();
  tailPivot.position.set(-1.02, 0, 0);
  const tailGeo = new THREE.SphereGeometry(0.6, 14, 10);
  const tailTop = new THREE.Mesh(tailGeo, finMat);
  tailTop.scale.set(1.28, 0.78, 0.22);
  tailTop.position.set(-0.48, 0.26, 0);
  tailTop.rotation.z = -0.34;
  tailPivot.add(tailTop);
  const tailBot = new THREE.Mesh(tailGeo, finMat);
  tailBot.scale.set(1.28, 0.78, 0.22);
  tailBot.position.set(-0.48, -0.26, 0);
  tailBot.rotation.z = 0.34;
  tailPivot.add(tailBot);
  root.add(tailPivot);

  // Yan yüzgeçler (yuvarlatılmış kürek biçimli)
  const sideFinGeo = new THREE.SphereGeometry(0.4, 12, 8);
  const finL = new THREE.Mesh(sideFinGeo, finMat);
  finL.scale.set(1.08, 0.24, 0.82);
  finL.position.set(0.14, -0.18, 0.76);
  root.add(finL);

  const finR = new THREE.Mesh(sideFinGeo, finMat);
  finR.scale.set(1.08, 0.24, 0.82);
  finR.position.set(0.14, -0.18, -0.76);
  root.add(finR);

  // Büyük parlak gözler + çift yansıma ışıltısı + pembe yanak allığı
  const scleraGeo = new THREE.SphereGeometry(0.28, 12, 12);
  const pupilGeo = new THREE.SphereGeometry(0.16, 10, 10);
  const glintBigGeo = new THREE.SphereGeometry(0.06, 6, 6);
  const glintSmGeo = new THREE.SphereGeometry(0.032, 6, 6);
  const blushGeo = new THREE.SphereGeometry(0.16, 8, 8);
  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(scleraGeo, whiteMat);
    eye.position.set(0.6, 0.26, s * 0.48);
    root.add(eye);
    const pupil = new THREE.Mesh(pupilGeo, pupilMat);
    pupil.position.set(0.76, 0.26, s * 0.58);
    root.add(pupil);
    const glint1 = new THREE.Mesh(glintBigGeo, whiteMat);
    glint1.position.set(0.84, 0.34, s * 0.62);
    root.add(glint1);
    const glint2 = new THREE.Mesh(glintSmGeo, whiteMat);
    glint2.position.set(0.81, 0.2, s * 0.66);
    root.add(glint2);

    const cheek = new THREE.Mesh(blushGeo, blushMat);
    cheek.scale.set(1.05, 0.58, 0.4);
    cheek.position.set(0.58, -0.08, s * 0.64);
    root.add(cheek);
  }

  // Tatlı küçük ağız ucu (yutarken şişer)
  const mouth = new THREE.Mesh(new THREE.SphereGeometry(0.18, 10, 8), finMat);
  mouth.scale.set(0.82, 0.65, 1.32);
  mouth.position.set(1.16, -0.06, 0);
  root.add(mouth);

  return { root, bodyMat, finMat, tailPivot, finL, finR, dorsal, mouth };
}

function createCrabModel(hexColor) {
  const root = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: hexColor, roughness: 0.34 });
  const darkMat = new THREE.MeshStandardMaterial({ color: shadeColor(hexColor, 0.72), roughness: 0.4 });
  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.14 });
  const pupilMat = new THREE.MeshStandardMaterial({ color: 0x061926, roughness: 0.08, metalness: 0.16 });

  const shell = new THREE.Mesh(new THREE.SphereGeometry(0.92, 16, 12), bodyMat);
  shell.scale.set(0.98, 0.62, 1.18);
  root.add(shell);

  const clawL = new THREE.Group();
  clawL.position.set(0.62, 0.05, 0.7);
  const clawGeo = new THREE.SphereGeometry(0.38, 12, 8);
  const clmL = new THREE.Mesh(clawGeo, bodyMat);
  clmL.scale.set(1.3, 0.74, 0.88);
  clmL.position.set(0.32, 0, 0.05);
  clawL.add(clmL);
  root.add(clawL);

  const clawR = new THREE.Group();
  clawR.position.set(0.62, 0.05, -0.7);
  const clmR = new THREE.Mesh(clawGeo, bodyMat);
  clmR.scale.set(1.3, 0.74, 0.88);
  clmR.position.set(0.32, 0, -0.05);
  clawR.add(clmR);
  root.add(clawR);

  const legs = [];
  const legGeo = new THREE.CapsuleGeometry(0.085, 0.5, 4, 6);
  for (const s of [-1, 1]) {
    for (let k = -1; k <= 1; k++) {
      const leg = new THREE.Mesh(legGeo, darkMat);
      leg.position.set(k * 0.34, -0.2, s * 0.96);
      leg.rotation.x = s * 1.15;
      root.add(leg);
      legs.push({ mesh: leg, side: s, idx: k });
    }
  }

  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 10), whiteMat);
    eye.position.set(0.55, 0.44, s * 0.32);
    root.add(eye);
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 8), pupilMat);
    pupil.position.set(0.7, 0.46, s * 0.36);
    root.add(pupil);
    const glint = new THREE.Mesh(new THREE.SphereGeometry(0.05, 6, 6), whiteMat);
    glint.position.set(0.77, 0.52, s * 0.4);
    root.add(glint);
    const glint2 = new THREE.Mesh(new THREE.SphereGeometry(0.025, 6, 6), whiteMat);
    glint2.position.set(0.75, 0.41, s * 0.43);
    root.add(glint2);
  }

  return { root, kind: "crab", clawL, clawR, legs };
}

function createMantaModel(hexColor) {
  const root = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: hexColor, roughness: 0.3, metalness: 0.08 });
  const darkMat = new THREE.MeshStandardMaterial({ color: shadeColor(hexColor, 0.65), roughness: 0.42 });
  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.14 });
  const pupilMat = new THREE.MeshStandardMaterial({ color: 0x061926, roughness: 0.08, metalness: 0.16 });

  const body = new THREE.Mesh(new THREE.SphereGeometry(0.88, 16, 12), bodyMat);
  body.scale.set(1.36, 0.38, 0.9);
  root.add(body);

  const wingGeo = new THREE.ConeGeometry(0.8, 1.58, 8);
  const wingL = new THREE.Group();
  wingL.position.set(0.05, 0, 0.35);
  const wMeshL = new THREE.Mesh(wingGeo, bodyMat);
  wMeshL.scale.set(1.16, 1.0, 0.25);
  wMeshL.rotation.set(Math.PI / 2, 0, 0.28);
  wMeshL.position.set(-0.15, 0, 0.72);
  wingL.add(wMeshL);
  root.add(wingL);

  const wingR = new THREE.Group();
  wingR.position.set(0.05, 0, -0.35);
  const wMeshR = new THREE.Mesh(wingGeo, bodyMat);
  wMeshR.scale.set(1.16, 1.0, 0.25);
  wMeshR.rotation.set(-Math.PI / 2, 0, 0.28);
  wMeshR.position.set(-0.15, 0, -0.72);
  wingR.add(wMeshR);
  root.add(wingR);

  const tailPivot = new THREE.Group();
  tailPivot.position.set(-0.95, 0, 0);
  const tail = new THREE.Mesh(new THREE.ConeGeometry(0.11, 1.48, 6), darkMat);
  tail.rotation.z = Math.PI / 2;
  tail.position.set(-0.72, 0, 0);
  tailPivot.add(tail);
  root.add(tailPivot);

  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.18, 10, 10), whiteMat);
    eye.position.set(0.72, 0.18, s * 0.32);
    root.add(eye);
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 8), pupilMat);
    pupil.position.set(0.82, 0.21, s * 0.36);
    root.add(pupil);
    const glint = new THREE.Mesh(new THREE.SphereGeometry(0.04, 6, 6), whiteMat);
    glint.position.set(0.87, 0.26, s * 0.39);
    root.add(glint);
    const glint2 = new THREE.Mesh(new THREE.SphereGeometry(0.02, 6, 6), whiteMat);
    glint2.position.set(0.85, 0.17, s * 0.41);
    root.add(glint2);
  }

  return { root, kind: "manta", wingL, wingR, tailPivot };
}

function createTurtleModel(hexColor) {
  const root = new THREE.Group();
  const shellMat = new THREE.MeshStandardMaterial({ color: hexColor, roughness: 0.38 });
  const rimMat = new THREE.MeshStandardMaterial({ color: shadeColor(hexColor, 0.62), roughness: 0.46 });
  const skinMat = new THREE.MeshStandardMaterial({ color: shadeColor(hexColor, 0.85), roughness: 0.36 });
  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.14 });
  const pupilMat = new THREE.MeshStandardMaterial({ color: 0x061926, roughness: 0.08, metalness: 0.15 });

  const shell = new THREE.Mesh(new THREE.SphereGeometry(0.95, 16, 12), shellMat);
  shell.scale.set(1.06, 0.62, 0.9);
  shell.position.set(0, 0.1, 0);
  root.add(shell);

  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.88, 0.12, 8, 18), rimMat);
  rim.rotation.x = Math.PI / 2;
  rim.scale.set(1.06, 0.9, 1);
  root.add(rim);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.4, 12, 10), skinMat);
  head.scale.set(1.16, 0.94, 0.98);
  head.position.set(1.08, 0.06, 0);
  root.add(head);

  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 8), whiteMat);
    eye.position.set(1.28, 0.18, s * 0.22);
    root.add(eye);
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.085, 6, 6), pupilMat);
    pupil.position.set(1.37, 0.19, s * 0.26);
    root.add(pupil);
    const glint = new THREE.Mesh(new THREE.SphereGeometry(0.035, 6, 6), whiteMat);
    glint.position.set(1.42, 0.24, s * 0.28);
    root.add(glint);
    const glint2 = new THREE.Mesh(new THREE.SphereGeometry(0.018, 6, 6), whiteMat);
    glint2.position.set(1.4, 0.16, s * 0.3);
    root.add(glint2);
  }

  const flippers = [];
  const flipGeo = new THREE.SphereGeometry(0.38, 10, 8);
  const coords = [[0.48, 1], [0.48, -1], [-0.52, 1], [-0.52, -1]];
  coords.forEach(([fx, s], i) => {
    const fl = new THREE.Mesh(flipGeo, skinMat);
    fl.scale.set(1.35, 0.23, 0.68);
    fl.position.set(fx, -0.08, s * 0.88);
    root.add(fl);
    flippers.push({ mesh: fl, side: s, idx: i });
  });

  return { root, kind: "turtle", flippers };
}

// =========================================================================
// ANA 3D RENDERER SINIFI
// =========================================================================
class Renderer {
  constructor(canvas, cfg) {
    this.canvas = canvas;
    this.cfg = cfg;
    this.W = window.innerWidth || 800;
    this.H = window.innerHeight || 600;
    this.DPR = 1;
    this.decorBiome = -1;
    this._time = 0;

    // Canlanma & animasyon önbelleği (GC sıfır)
    this._cleanSmooth = 0;
    this._lastCoralClean = -1;
    this._reviveMeshes = [];
    this._stationCorals = [];
    this._helperStamp = 0;
    this._smoothSpeed = 0;
    this._prevAngle = -Math.PI / 2;
    this._bankRoll = 0;
    this._bgDirty = new THREE.Color();
    this._bgClean = new THREE.Color();
    this._fogDirty = new THREE.Color();
    this._fogClean = new THREE.Color();
    this._sandDirty = new THREE.Color();
    this._sandClean = new THREE.Color();
    this._hemiDirty = new THREE.Color(0x3ba9c4);
    this._hemiClean = new THREE.Color(0x7be8ff);
    this._goldEmissive = new THREE.Color(0xffb703);
    this._zeroEmissive = new THREE.Color(0x000000);

    // 2D Overlay canvas (uçan +kabuk, kilit rozetleri, pusula okları, joystick)
    this.overlay = document.getElementById("uiOverlay");
    if (!this.overlay) {
      this.overlay = document.createElement("canvas");
      this.overlay.className = "ui-overlay";
      canvas.insertAdjacentElement("afterend", this.overlay);
    }
    this.octx = this.overlay.getContext("2d");

    // ---- Three.js WebGLRenderer (DOĞRUDAN RENDER, EffectComposer/Bloom YOK) ----
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: "high-performance",
      alpha: false
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.95;

    this.scene = new THREE.Scene();
    const b0 = cfg.biomes[0];
    this.scene.background = new THREE.Color(b0.bgTop);
    this.scene.fog = new THREE.FogExp2(b0.bgBot, 0.0086);

    // Kamera (3D yarı üstten / izometrik takip)
    this.camera = new THREE.PerspectiveCamera(44, this.W / Math.max(1, this.H), 1, 420);
    this.camera.position.set(0, 44, 50);
    this.camera.lookAt(0, SWIM_Y * 0.65, 19);

    // Işıklar (Hemisphere + yumuşak Directional)
    this.hemiLight = new THREE.HemisphereLight(0x48cae4, 0x082436, 0.85);
    this.scene.add(this.hemiLight);

    this.dirLight = new THREE.DirectionalLight(0xfff3d6, 1.12);
    this.dirLight.position.set(35, 85, 45);
    this.scene.add(this.dirLight);

    // Yardımcı geçici nesneler (GC sıfır)
    this._dummy = new THREE.Object3D();
    this._color = new THREE.Color();
    this._vec3 = new THREE.Vector3();
    this._ndc = new THREE.Vector2();
    this._raycaster = new THREE.Raycaster();
    this._swimPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -SWIM_Y);
    this._hitPt = new THREE.Vector3();
    this._projOut = { x: 0, y: 0 };
    this._worldOut = { x: 0, y: 0 };
    this._lastViewOffY = null;

    // Paylaşımlı dokular
    this._sandTex = createSandTexture();
    this._causticsTex = createCausticsTexture();
    this._sunbeamTex = createSunbeamTexture();
    this._currentTex = createCurrentTexture();
    this._shadowTex = createShadowTexture();
    this._playerBodyTex = createFishBodyTexture("#ff981a", "#fff2d4");

    // Sahne bileşenleri
    this._initSeafloor();
    this._initSunbeams();
    this._initCurrents();
    this._initStation();
    this._initBubbles();
    this._initTrashInstances();
    this._initParticles();
    this._initShadows();
    this._initPlayer();

    // Biyom dekor grubu + animasyon listesi
    this.biomeGroup = new THREE.Group();
    this.scene.add(this.biomeGroup);
    this._swayItems = [];
    this._floatItems = [];

    // Yardımcı dost 3D model havuzu
    this.helperGroup = new THREE.Group();
    this.scene.add(this.helperGroup);
    this._helperModels = new Map();
  }

  // ---------------- deniz tabanı + kostik shader + dünya sınırı ----------------
  _initSeafloor() {
    const size = this.cfg.settings.worldSize * SCALE * 1.55;
    // 36x36 segment: yumuşak kum tepecikleri + mobil GPU ve WebGL için minimum vertex yükü
    const geo = new THREE.PlaneGeometry(size, size, 36, 36);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      pos.setY(i, seafloorY(x, z));
    }
    geo.computeVertexNormals();

    this.sandMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(this.cfg.biomes[0].sand),
      map: this._sandTex,
      roughness: 0.9,
      metalness: 0.0
    });
    const floor = new THREE.Mesh(geo, this.sandMat);
    floor.position.y = 0;
    this.scene.add(floor);

    // Hareketli su altı kostik (caustics) ışık ağı — aynı PlaneGeometry paylaşılır
    this.causticsMat = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: this._causticsTex },
        uTime: { value: 0 },
        uColor: { value: new THREE.Color(0x9cf8ff) },
        uIntensity: { value: 0.24 },
        uCamXZ: { value: new THREE.Vector2(0, 0) }
      },
      vertexShader: `
        varying vec2 vWorldXZ;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldXZ = wp.xz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform sampler2D uMap;
        uniform float uTime;
        uniform vec3 uColor;
        uniform float uIntensity;
        uniform vec2 uCamXZ;
        varying vec2 vWorldXZ;
        void main() {
          vec2 uv1 = vWorldXZ * 0.036 + vec2(uTime * 0.022, uTime * 0.014);
          vec2 uv2 = vWorldXZ * 0.052 + vec2(-uTime * 0.017, uTime * 0.021);
          float c1 = texture2D(uMap, uv1).r;
          float c2 = texture2D(uMap, uv2).r;
          float base = c1 * c2 * 2.25 + (c1 + c2) * 0.16;
          float c = base * base;
          vec2 d = vWorldXZ - uCamXZ;
          float fade = max(0.0, 1.0 - dot(d, d) * 0.00018);
          gl_FragColor = vec4(uColor * c * uIntensity * fade, 1.0);
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    this.causticsMesh = new THREE.Mesh(geo, this.causticsMat);
    this.causticsMesh.position.y = 0.09;
    this.scene.add(this.causticsMesh);

    // Oynanabilir alan sınır şamandıraları
    const lim = this.cfg.settings.worldSize * 0.47 * SCALE;
    const buoyGeo = new THREE.CylinderGeometry(0.45, 0.65, 2.2, 8);
    const buoyMat = new THREE.MeshStandardMaterial({ color: 0x38e4c5, emissive: 0x0e7490, emissiveIntensity: 0.35, roughness: 0.5 });
    const perSide = 14;
    const buoys = new THREE.InstancedMesh(buoyGeo, buoyMat, perSide * 4);
    let idx = 0;
    const d = this._dummy;
    for (let i = 0; i < perSide; i++) {
      const t = -lim + (i / perSide) * (lim * 2);
      const pts = [[t, -lim], [lim, t], [-t, lim], [-lim, -t]];
      for (const [bx, bz] of pts) {
        d.position.set(bx, seafloorY(bx, bz) + 1.1, bz);
        d.rotation.set(0, 0, 0);
        d.scale.set(1, 1, 1);
        d.updateMatrix();
        buoys.setMatrixAt(idx++, d.matrix);
      }
    }
    buoys.instanceMatrix.needsUpdate = true;
    this.scene.add(buoys);
  }

  // ---------------- zarif su üstü güneş huzmeleri (god-rays) ----------------
  _initSunbeams() {
    this.sunbeamGroup = new THREE.Group();
    this.scene.add(this.sunbeamGroup);
    this._sunbeams = [];
    const rng = mulberry32(31415);
    const geo = new THREE.PlaneGeometry(16, 46);
    const count = 7;
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: this._sunbeamTex,
        color: 0xc2f8ff,
        transparent: true,
        opacity: 0.06,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide
      });
      const mesh = new THREE.Mesh(geo, mat);
      const baseX = (rng() - 0.5) * 92;
      const baseZ = (rng() - 0.5) * 92;
      mesh.rotation.set(-0.24, (rng() - 0.5) * 0.3, -0.3 + (rng() - 0.5) * 0.08);
      mesh.scale.set(0.8 + rng() * 0.9, 1.0, 1.0);
      this.sunbeamGroup.add(mesh);
      this._sunbeams.push({ mesh, mat, baseX, baseZ, ph: rng() * TAU, drift: 0.4 + rng() * 0.45 });
    }
  }

  // ---------------- okyanus akıntıları ----------------
  _initCurrents() {
    this._currentMats = [];
    for (const cu of this.cfg.currents) {
      const len3 = cu.len * SCALE;
      const wid3 = cu.width * SCALE;
      const tex = this._currentTex.clone();
      tex.needsUpdate = true;
      tex.repeat.set(Math.max(2, Math.round(len3 / 12)), 1);
      const mat = new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
        side: THREE.DoubleSide
      });
      this._currentMats.push(mat);

      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(len3, wid3), mat);
      mesh.rotation.x = -Math.PI / 2;
      const ang = Math.atan2(cu.dy, cu.dx);
      const cx = (cu.x + cu.dx * cu.len * 0.5) * SCALE;
      const cz = (cu.y + cu.dy * cu.len * 0.5) * SCALE;
      mesh.position.set(cx, 0.95, cz);
      mesh.rotation.z = -ang;
      this.scene.add(mesh);
    }
  }

  // ---------------- 3D Mercan Geri Dönüşüm İstasyonu ----------------
  _initStation() {
    const ST = this.cfg.tuning.station;
    const g = new THREE.Group();
    g.position.set(ST.x * SCALE, 0, ST.y * SCALE);
    this.stationGroup = g;
    this.scene.add(g);

    const accentHex = this.cfg.biomes[0].accent;
    this.stationAccentMat = new THREE.MeshStandardMaterial({
      color: accentHex,
      emissive: accentHex,
      emissiveIntensity: 0.55,
      roughness: 0.3
    });

    const stoneMat = new THREE.MeshStandardMaterial({ color: 0x1b4d5c, roughness: 0.85, metalness: 0.05 });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(7.2, 8.2, 1.0, 24), stoneMat);
    base.position.y = 0.5;
    g.add(base);

    const topPad = new THREE.Mesh(new THREE.CylinderGeometry(6.1, 6.5, 0.5, 24), new THREE.MeshStandardMaterial({ color: 0x266578, roughness: 0.75 }));
    topPad.position.y = 1.2;
    g.add(topPad);

    const padRim = new THREE.Mesh(new THREE.TorusGeometry(6.3, 0.16, 8, 32), this.stationAccentMat);
    padRim.rotation.x = Math.PI / 2;
    padRim.position.y = 1.38;
    g.add(padRim);

    const zoneR = ST.radius * SCALE;
    this.stationRing = new THREE.Group();
    this.stationRing.position.y = 0.34;
    const segMat = new THREE.MeshBasicMaterial({ color: accentHex, transparent: true, opacity: 0.44, depthWrite: false });
    this.stationRingMat = segMat;
    const segCount = 16;
    const arcGeo = new THREE.RingGeometry(zoneR - 0.35, zoneR, 6, 1, 0, (TAU / segCount) * 0.58);
    arcGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < segCount; i++) {
      const m = new THREE.Mesh(arcGeo, segMat);
      m.rotation.y = (i / segCount) * TAU;
      this.stationRing.add(m);
    }
    g.add(this.stationRing);

    const binSpec = [
      { x: -3.2, z: 0.6, rot: 0.22, col: 0x3b82f6 },
      { x: 0, z: -0.9, rot: 0, col: 0x22c55e },
      { x: 3.2, z: 0.6, rot: -0.22, col: 0xfacc15 }
    ];
    const badgeMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.28 });
    for (const b of binSpec) {
      const bin = new THREE.Group();
      bin.position.set(b.x, 1.45, b.z);
      bin.rotation.y = b.rot;

      const body = new THREE.Mesh(
        new THREE.BoxGeometry(2.1, 2.7, 1.7),
        new THREE.MeshStandardMaterial({ color: b.col, roughness: 0.38 })
      );
      body.position.y = 1.35;
      bin.add(body);

      const lid = new THREE.Mesh(
        new THREE.BoxGeometry(2.36, 0.45, 1.95),
        new THREE.MeshStandardMaterial({ color: shadeColor(b.col, 0.72), roughness: 0.42 })
      );
      lid.position.y = 2.85;
      bin.add(lid);

      const badge = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.09, 6, 12), badgeMat);
      badge.position.set(0, 1.45, 0.88);
      bin.add(badge);

      g.add(bin);
    }

    // Platform kenar mercanları (temizlik yüzdesiyle soluktan canlıya açılır)
    const deadColors = [0x829096, 0x8e9699, 0x7a888e, 0x8c9298];
    const aliveColors = [0xff7aa2, 0xffab76, 0xd09cff, 0x6fffe9];
    const coralSpots = [[-6.0, 2.2], [6.0, 2.0], [-5.2, -3.4], [5.4, -3.2], [-2.5, 4.8], [2.8, 4.6]];
    coralSpots.forEach(([cx, cz], i) => {
      const deadCol = new THREE.Color(deadColors[i % deadColors.length]);
      const aliveCol = new THREE.Color(aliveColors[i % aliveColors.length]);
      const cm = new THREE.MeshStandardMaterial({ color: deadCol.clone().lerp(aliveCol, 0.25), roughness: 0.54 });
      const c1 = new THREE.Mesh(new THREE.SphereGeometry(0.75, 10, 8), cm);
      c1.position.set(cx, 1.15, cz);
      g.add(c1);
      const c2 = new THREE.Mesh(new THREE.SphereGeometry(0.5, 8, 8), cm);
      c2.position.set(cx + 0.55, 1.55, cz - 0.3);
      g.add(c2);
      this._stationCorals.push({ mat: cm, dead: deadCol, alive: aliveCol, threshold: 0.08 + i * 0.1 });
    });

    // Üstte dönen 3D parlayan geri dönüşüm amblemi
    this.recycleEmblem = new THREE.Group();
    this.recycleEmblem.position.set(0, 7.2, 0);
    for (let i = 0; i < 3; i++) {
      const arm = new THREE.Group();
      arm.rotation.z = (i * TAU) / 3;
      const arc = new THREE.Mesh(new THREE.TorusGeometry(1.45, 0.19, 8, 14, (TAU / 3) * 0.68), this.stationAccentMat);
      arm.add(arc);
      const endAng = (TAU / 3) * 0.68;
      const head = new THREE.Mesh(new THREE.ConeGeometry(0.38, 0.68, 6), this.stationAccentMat);
      head.position.set(Math.cos(endAng) * 1.45, Math.sin(endAng) * 1.45, 0);
      head.rotation.z = endAng;
      arm.add(head);
      this.recycleEmblem.add(arm);
    }
    g.add(this.recycleEmblem);
  }

  // ---------------- ortam baloncukları ----------------
  _initBubbles() {
    const ws = this.cfg.settings.worldSize * SCALE * 0.9;
    const rng = mulberry32(77);
    this.bubbles = [];
    const count = 84;
    for (let i = 0; i < count; i++) {
      this.bubbles.push({
        x: (rng() - 0.5) * ws,
        y: rng() * 14,
        z: (rng() - 0.5) * ws,
        r: 0.14 + rng() * 0.24,
        speed: 1.2 + rng() * 2.1,
        w: rng() * TAU
      });
    }
    const geo = new THREE.SphereGeometry(1, 8, 6);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xd8faff,
      emissive: 0x48cae4,
      emissiveIntensity: 0.28,
      transparent: true,
      opacity: 0.45,
      roughness: 0.14
    });
    this.bubbleMesh = new THREE.InstancedMesh(geo, mat, count);
    this.bubbleMesh.frustumCulled = false;
    this.scene.add(this.bubbleMesh);
  }

  // ---------------- Prosedürel Dokulu 3D Çöp InstancedMesh Havuzları ----------------
  _initTrashInstances() {
    const maxTrash = Math.max(300, this.cfg.settings.maxActiveTrash + 20);
    this._trashTextures = new Map();
    this._trashMats = [];

    this._trashMatGolden = new THREE.MeshStandardMaterial({
      color: 0xffd166,
      emissive: 0xd97706,
      emissiveIntensity: 0.48,
      roughness: 0.2,
      metalness: 0.62
    });

    // Altın çöplerin çevresinde parlayan altın hale halkası (InstancedMesh)
    const haloGeo = new THREE.TorusGeometry(1.38, 0.08, 6, 20);
    haloGeo.rotateX(Math.PI / 2);
    const haloMat = new THREE.MeshBasicMaterial({
      color: 0xffe066,
      transparent: true,
      opacity: 0.72,
      depthWrite: false
    });
    this.goldenHaloMesh = new THREE.InstancedMesh(haloGeo, haloMat, 48);
    this.goldenHaloMesh.frustumCulled = false;
    this.goldenHaloMesh.count = 0;
    this._prevHaloCount = 0;
    this.scene.add(this.goldenHaloMesh);

    this.trashPools = new Map();
    for (const def of this.cfg.trashTypes) {
      let tex = this._trashTextures.get(def.shape);
      if (!tex) {
        tex = createTrashTexture(def.shape);
        this._trashTextures.set(def.shape, tex);
      }
      const isMicro = def.shape === "dot";
      const isMetal = def.shape === "can" || def.shape === "barrel" || def.shape === "tank";
      const mat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        map: tex,
        roughness: isMetal ? 0.30 : 0.44,
        metalness: isMetal ? 0.32 : 0.08,
        emissive: isMicro ? 0x3a1219 : 0x0c1a24,
        emissiveIntensity: isMicro ? 0.24 : 0.12
      });
      this._trashMats.push(mat);

      const geo = buildTrashGeometry(def.shape, def.color);
      const normal = new THREE.InstancedMesh(geo, mat, maxTrash);
      normal.frustumCulled = false;
      normal.count = 0;
      this.scene.add(normal);

      const golden = new THREE.InstancedMesh(geo, this._trashMatGolden, 48);
      golden.frustumCulled = false;
      golden.count = 0;
      this.scene.add(golden);

      this.trashPools.set(def.id, { normal, golden, nCount: 0, gCount: 0, prevNCount: 0, prevGCount: 0 });
    }
  }

  // ---------------- parçacıklar (InstancedMesh) ----------------
  _initParticles() {
    this._maxParticles = 280;
    const geo = new THREE.SphereGeometry(1, 6, 6);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.particleMesh = new THREE.InstancedMesh(geo, mat, this._maxParticles);
    this.particleMesh.frustumCulled = false;
    this.particleMesh.count = 0;
    this._prevParticleCount = 0;
    this.scene.add(this.particleMesh);
  }

  // ---------------- deniz tabanı temas gölgeleri (InstancedMesh) ----------------
  _initShadows() {
    this._maxShadows = 360;
    const geo = new THREE.PlaneGeometry(2.4, 2.4);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      map: this._shadowTex,
      transparent: true,
      depthWrite: false
    });
    this.shadowMesh = new THREE.InstancedMesh(geo, mat, this._maxShadows);
    this.shadowMesh.frustumCulled = false;
    this.shadowMesh.count = 0;
    this.scene.add(this.shadowMesh);
  }

  // ---------------- 3D Oyuncu Balığı + Dash/Fever Halkaları + Yön Göstergesi ----------------
  _initPlayer() {
    this.playerModel = createCuteFishModel(0xffa41b, 0xff8c1a, 0xfff5dc, this._playerBodyTex);
    this.scene.add(this.playerModel.root);

    // Dash sırasında parlayan su halkası
    const dashGeo = new THREE.TorusGeometry(1.55, 0.12, 8, 24);
    const dashMat = new THREE.MeshBasicMaterial({ color: 0x90f1ff, transparent: true, opacity: 0.72 });
    this.dashRing = new THREE.Mesh(dashGeo, dashMat);
    this.dashRing.rotation.y = Math.PI / 2;
    this.dashRing.visible = false;
    this.playerModel.root.add(this.dashRing);

    // Fever (Turbo Akıntı) altın aura halkası
    const feverGeo = new THREE.TorusGeometry(1.85, 0.11, 8, 28);
    feverGeo.rotateX(Math.PI / 2);
    const feverMat = new THREE.MeshBasicMaterial({
      color: 0xffe066,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    this.feverRing = new THREE.Mesh(feverGeo, feverMat);
    this.feverRing.visible = false;
    this.playerModel.root.add(this.feverRing);

    // 3D Yön göstergesi (dokunmatik / fare basılıyken balığın önünde yay + 3 baloncuk)
    this.dirGroup = new THREE.Group();
    this.dirGroup.visible = false;
    const arcGeo = new THREE.RingGeometry(1.0, 1.18, 16, 1, -0.55, 1.1);
    arcGeo.rotateX(-Math.PI / 2);
    this.dirArc = new THREE.Mesh(arcGeo, new THREE.MeshBasicMaterial({
      color: 0xbefaff, transparent: true, opacity: 0.58, side: THREE.DoubleSide, depthWrite: false
    }));
    this.dirGroup.add(this.dirArc);
    this.dirDots = [];
    const dotGeo = new THREE.SphereGeometry(0.28, 8, 6);
    for (let i = 0; i < 3; i++) {
      const dot = new THREE.Mesh(dotGeo, new THREE.MeshBasicMaterial({ color: 0xd8fcff, transparent: true, opacity: 0.65 }));
      this.dirGroup.add(dot);
      this.dirDots.push(dot);
    }
    this.scene.add(this.dirGroup);
  }

  _disposeObject(root) {
    const geos = new Set();
    const mats = new Set();
    root.traverse(obj => {
      if (obj.geometry) geos.add(obj.geometry);
      if (obj.material) {
        if (Array.isArray(obj.material)) obj.material.forEach(m => mats.add(m));
        else mats.add(obj.material);
      }
    });
    geos.forEach(g => g.dispose());
    mats.forEach(m => m.dispose());
  }

  // ---------------- Canlanma Rengi Güncellemesi (0% -> 100%) ----------------
  _applyRevival(progress) {
    const c = this._color;
    const d = this._dummy;

    // 1. İstasyon kenar mercanları
    for (const sc of this._stationCorals) {
      const rev = Math.max(0.18, Math.min(1, (progress - sc.threshold * 0.4 + 0.25) / 0.75));
      sc.mat.color.copy(sc.dead).lerp(sc.alive, rev);
    }

    // 2. Biyom InstancedMesh mercanlar & yosunlar
    for (const entry of this._reviveMeshes) {
      const mesh = entry.mesh;
      let matDirty = false;
      for (let i = 0; i < entry.items.length; i++) {
        const it = entry.items[i];
        // İstasyon çevresinden dışarı doğru kademeli canlanma dalgası
        const rev = Math.max(0.14, Math.min(1, (progress - it.threshold * 0.72 + 0.14) / 0.42));
        c.copy(it.dead).lerp(it.alive, rev);
        mesh.setColorAt(i, c);

        if (entry.scaleOnRevive) {
          const s = it.baseScale * (0.86 + 0.18 * rev);
          d.position.set(it.x, it.y, it.z);
          d.rotation.set(0, it.rotY, 0);
          d.scale.set(s, s, s);
          d.updateMatrix();
          mesh.setMatrixAt(i, d.matrix);
          matDirty = true;
        }
      }
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      if (matDirty) mesh.instanceMatrix.needsUpdate = true;
    }

    // 3. Derin çukur kristal parlaklığı
    if (this._deepCrystalMat) {
      this._deepCrystalMat.emissiveIntensity = 0.36 + progress * 0.48;
    }
  }

  // ---------------- Biyom 3D Dekoru ----------------
  setBiome(b) {
    this.decorBiome = b.id;

    // Kirli (%0) ve temiz (%100) su/sis/kum renk hedefleri
    this._bgDirty.set(b.bgTop);
    this._bgClean.set(b.bgTop).lerp(new THREE.Color(b.decor === "deep" ? 0x243b8c : 0x1aa6bd), 0.38);
    this._fogDirty.set(b.bgBot);
    this._fogClean.set(b.bgBot).lerp(new THREE.Color(b.decor === "deep" ? 0x0e2554 : 0x0c6e87), 0.35);
    this._sandDirty.copy(shadeColor(b.sand, 0.92));
    this._sandClean.copy(shadeColor(b.sand, 1.12));

    this.scene.background.copy(this._bgDirty).lerp(this._bgClean, this._cleanSmooth);
    this.scene.fog = new THREE.FogExp2(this._fogDirty.getHex(), 0.0088);
    this.sandMat.color.copy(this._sandDirty).lerp(this._sandClean, this._cleanSmooth);

    this.stationAccentMat.color.set(b.accent);
    this.stationAccentMat.emissive.set(b.accent);
    this.stationRingMat.color.set(b.accent);

    this.sunbeamGroup.visible = (b.rays || 0) > 0;

    // Önceki biyom dekorlarını temizle
    const oldGeos = new Set(), oldMats = new Set();
    while (this.biomeGroup.children.length > 0) {
      const child = this.biomeGroup.children.pop();
      child.traverse(obj => {
        if (obj.geometry) oldGeos.add(obj.geometry);
        if (obj.material) {
          if (Array.isArray(obj.material)) obj.material.forEach(m => oldMats.add(m));
          else oldMats.add(obj.material);
        }
      });
    }
    oldGeos.forEach(g => g.dispose());
    oldMats.forEach(m => m.dispose());
    this._swayItems = [];
    this._floatItems = [];
    this._reviveMeshes = [];
    this._deepCrystalMat = null;

    const rng = mulberry32(9001 + b.id * 131);
    const R = this.cfg.settings.worldSize * 0.45 * SCALE;
    const pickPos = (minCenter = 15) => {
      for (let i = 0; i < 12; i++) {
        const x = (rng() * 2 - 1) * R;
        const z = (rng() * 2 - 1) * R;
        if (Math.hypot(x, z) > minCenter) return [x, z];
      }
      return [R * 0.6, R * 0.6];
    };

    const addRocks = (n, hex) => {
      const geo = new THREE.DodecahedronGeometry(1, 1);
      const mat = new THREE.MeshStandardMaterial({ color: hex, roughness: 0.92, metalness: 0.02 });
      const im = new THREE.InstancedMesh(geo, mat, n);
      const d = this._dummy;
      for (let i = 0; i < n; i++) {
        const [x, z] = pickPos(16);
        const s = 1.4 + rng() * 2.4;
        d.position.set(x, seafloorY(x, z) + s * 0.25, z);
        d.rotation.set(rng() * 0.4, rng() * TAU, rng() * 0.4);
        d.scale.set(s * 1.25, s * 0.62, s * 0.95);
        d.updateMatrix();
        im.setMatrixAt(i, d.matrix);
      }
      im.instanceMatrix.needsUpdate = true;
      this.biomeGroup.add(im);
    };

    const addSeagrass = (n, hueMin, hueRange, hMin, hMax) => {
      const blade = new THREE.ConeGeometry(0.28, 1.0, 5);
      blade.translate(0, 0.5, 0);
      const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78 });
      const im = new THREE.InstancedMesh(blade, mat, n * 3);
      const d = this._dummy;
      const deadBase = new THREE.Color(0x5e6b62);
      const items = [];
      let idx = 0;
      for (let i = 0; i < n; i++) {
        const [x, z] = pickPos(15);
        const baseY = seafloorY(x, z);
        const h = hMin + rng() * (hMax - hMin);
        const aliveCol = new THREE.Color().setHSL((hueMin + rng() * hueRange) / 360, 0.64, 0.48);
        const thr = (Math.hypot(x, z) / R) * 0.65 + rng() * 0.35;
        for (let k = 0; k < 3; k++) {
          d.position.set(x + (k - 1) * 0.42, baseY - 0.05, z + ((k % 2) - 0.5) * 0.35);
          d.rotation.set((rng() - 0.5) * 0.25, rng() * TAU, (k - 1) * 0.18);
          d.scale.set(1.0, h * (0.75 + rng() * 0.45), 1.0);
          d.updateMatrix();
          im.setMatrixAt(idx, d.matrix);
          im.setColorAt(idx, deadBase);
          items.push({ dead: deadBase.clone(), alive: aliveCol, threshold: thr });
          idx++;
        }
      }
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      this.biomeGroup.add(im);
      this._reviveMeshes.push({ mesh: im, items, scaleOnRevive: false });
    };

    if (b.decor === "reef") {
      addRocks(22, 0x2f5a66);
      addSeagrass(46, 125, 40, 2.2, 4.5);

      // Dallı 3D mercan kümeleri (%0 soluk gri/bej -> %100 canlı pastel resif!)
      const coralGeo = mergeParts([
        { geo: new THREE.CylinderGeometry(0.26, 0.44, 2.45, 7), color: 0xffffff, pos: [0, 1.2, 0] },
        { geo: new THREE.CylinderGeometry(0.2, 0.32, 1.85, 7), color: 0xf4f4f5, pos: [0.66, 1.72, 0.2], rot: [0.15, 0, -0.58] },
        { geo: new THREE.CylinderGeometry(0.2, 0.3, 1.75, 7), color: 0xf4f4f5, pos: [-0.62, 1.66, -0.22], rot: [-0.18, 0, 0.55] },
        { geo: new THREE.SphereGeometry(0.34, 8, 6), color: 0xffffff, pos: [0, 2.5, 0] },
        { geo: new THREE.SphereGeometry(0.27, 8, 6), color: 0xffffff, pos: [1.12, 2.42, 0.35] },
        { geo: new THREE.SphereGeometry(0.27, 8, 6), color: 0xffffff, pos: [-1.06, 2.38, -0.35] }
      ]);
      const coralMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.52 });
      const corals = new THREE.InstancedMesh(coralGeo, coralMat, 64);
      const d = this._dummy;
      const deadPalette = [0x7e8c91, 0x8d9496, 0x758388];
      const alivePalette = [0xff7aa2, 0xffab76, 0xd09cff, 0x6fffe9, 0xffd166, 0xff85a1];
      const items = [];
      for (let i = 0; i < 64; i++) {
        const [x, z] = pickPos(16);
        const y = seafloorY(x, z) - 0.05;
        const rotY = rng() * TAU;
        const baseScale = 0.92 + rng() * 1.15;
        d.position.set(x, y, z);
        d.rotation.set(0, rotY, 0);
        d.scale.set(baseScale * 0.88, baseScale * 0.88, baseScale * 0.88);
        d.updateMatrix();
        corals.setMatrixAt(i, d.matrix);
        const dead = new THREE.Color(deadPalette[i % deadPalette.length]);
        const alive = new THREE.Color(alivePalette[Math.floor(rng() * alivePalette.length)]);
        corals.setColorAt(i, dead);
        const thr = (Math.hypot(x, z) / R) * 0.65 + rng() * 0.35;
        items.push({ dead, alive, threshold: thr, x, y, z, rotY, baseScale });
      }
      corals.instanceMatrix.needsUpdate = true;
      corals.instanceColor.needsUpdate = true;
      this.biomeGroup.add(corals);
      this._reviveMeshes.push({ mesh: corals, items, scaleOnRevive: true });

      // Denizyıldızları
      const starParts = [];
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * TAU;
        starParts.push({
          geo: new THREE.ConeGeometry(0.28, 1.1, 5),
          color: 0xff8866,
          pos: [Math.cos(a) * 0.45, 0.14, Math.sin(a) * 0.45],
          rot: [0, -a, -Math.PI / 2]
        });
      }
      const starGeo = mergeParts(starParts);
      const starMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62 });
      const stars = new THREE.InstancedMesh(starGeo, starMat, 22);
      for (let i = 0; i < 22; i++) {
        const [x, z] = pickPos(15);
        const s = 0.9 + rng() * 0.8;
        d.position.set(x, seafloorY(x, z) + 0.14, z);
        d.rotation.set(0, rng() * TAU, 0);
        d.scale.set(s, s, s);
        d.updateMatrix();
        stars.setMatrixAt(i, d.matrix);
      }
      stars.instanceMatrix.needsUpdate = true;
      this.biomeGroup.add(stars);

    } else if (b.decor === "kelp") {
      addRocks(18, 0x26443d);
      addSeagrass(38, 115, 45, 2.5, 5.2);

      const stalkGeo = new THREE.CylinderGeometry(0.18, 0.28, 11, 6);
      stalkGeo.translate(0, 5.5, 0);
      const leafGeo = new THREE.SphereGeometry(0.75, 8, 6);
      const kelpParts = [{ geo: stalkGeo, color: 0x2d6a4f }];
      for (let k = 1; k <= 6; k++) {
        const side = k % 2 ? 1 : -1;
        kelpParts.push({
          geo: leafGeo,
          color: k % 2 ? 0x40916c : 0x52b788,
          pos: [side * 0.72, k * 1.55, 0],
          rot: [0, side * 0.3, -side * 0.45],
          scale: [1.3, 0.28, 0.65]
        });
      }
      const kelpGeo = mergeParts(kelpParts);
      stalkGeo.dispose(); leafGeo.dispose();
      const kelpMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.64 });
      for (let i = 0; i < 42; i++) {
        const [x, z] = pickPos(17);
        const mesh = new THREE.Mesh(kelpGeo, kelpMat);
        mesh.position.set(x, seafloorY(x, z) - 0.1, z);
        const s = 0.7 + rng() * 0.85;
        mesh.scale.set(s, s * (0.9 + rng() * 0.5), s);
        mesh.rotation.y = rng() * TAU;
        this.biomeGroup.add(mesh);
        this._swayItems.push({ obj: mesh, ph: rng() * TAU, amp: 0.09, baseZ: 0 });
      }

    } else if (b.decor === "wreck") {
      addRocks(22, 0x3b4852);
      addSeagrass(22, 120, 40, 2.0, 3.8);

      const ribParts = [{ geo: new THREE.BoxGeometry(10, 0.7, 0.9), color: 0x4a3426, pos: [0, 0.35, 0] }];
      for (let k = -2; k <= 2; k++) {
        ribParts.push({ geo: new THREE.TorusGeometry(2.6, 0.25, 6, 10, Math.PI * 0.62), color: 0x5c4033, pos: [k * 2.0, 0.2, 0], rot: [0, Math.PI / 2, 0.2] });
      }
      const ribGeo = mergeParts(ribParts);
      const ribMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88 });
      const ribs = new THREE.InstancedMesh(ribGeo, ribMat, 14);
      const d = this._dummy;
      for (let i = 0; i < 14; i++) {
        const [x, z] = pickPos(20);
        const s = 0.8 + rng() * 0.75;
        d.position.set(x, seafloorY(x, z) - 0.1, z);
        d.rotation.set(0, rng() * TAU, 0);
        d.scale.set(s, s, s);
        d.updateMatrix();
        ribs.setMatrixAt(i, d.matrix);
      }
      ribs.instanceMatrix.needsUpdate = true;
      this.biomeGroup.add(ribs);

      const crateGeo = new THREE.BoxGeometry(2.1, 2.1, 2.1);
      const crateMat = new THREE.MeshStandardMaterial({ color: 0x6b4c35, roughness: 0.85 });
      const crates = new THREE.InstancedMesh(crateGeo, crateMat, 22);
      for (let i = 0; i < 22; i++) {
        const [x, z] = pickPos(16);
        const s = 0.75 + rng() * 0.7;
        d.position.set(x, seafloorY(x, z) + s * 0.85, z);
        d.rotation.set((rng() - 0.5) * 0.3, rng() * TAU, (rng() - 0.5) * 0.3);
        d.scale.set(s, s, s);
        d.updateMatrix();
        crates.setMatrixAt(i, d.matrix);
      }
      crates.instanceMatrix.needsUpdate = true;
      this.biomeGroup.add(crates);

    } else if (b.decor === "deep") {
      addRocks(24, 0x262942);

      const crysGeo = mergeParts([
        { geo: new THREE.ConeGeometry(0.65, 3.8, 5), color: 0xc084fc, pos: [0, 1.9, 0] },
        { geo: new THREE.ConeGeometry(0.48, 2.7, 5), color: 0x38bdf8, pos: [0.8, 1.3, 0.3], rot: [0.15, 0.4, -0.28] },
        { geo: new THREE.ConeGeometry(0.45, 2.4, 5), color: 0xe879f9, pos: [-0.75, 1.15, -0.3], rot: [-0.15, -0.3, 0.32] }
      ]);
      const crysMat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        emissive: 0x7e22ce,
        emissiveIntensity: 0.48,
        roughness: 0.24,
        metalness: 0.22
      });
      this._deepCrystalMat = crysMat;
      const crystals = new THREE.InstancedMesh(crysGeo, crysMat, 30);
      const d = this._dummy;
      for (let i = 0; i < 30; i++) {
        const [x, z] = pickPos(16);
        const s = 0.8 + rng() * 1.1;
        d.position.set(x, seafloorY(x, z) - 0.1, z);
        d.rotation.set(0, rng() * TAU, 0);
        d.scale.set(s, s, s);
        d.updateMatrix();
        crystals.setMatrixAt(i, d.matrix);
      }
      crystals.instanceMatrix.needsUpdate = true;
      this.biomeGroup.add(crystals);

      const domeGeo = new THREE.SphereGeometry(1.1, 12, 8, 0, TAU, 0, Math.PI * 0.58);
      const tentGeo = new THREE.CylinderGeometry(0.05, 0.03, 2.2, 5);
      const jellyParts = [{ geo: domeGeo, color: 0xffffff, pos: [0, 0, 0] }];
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * TAU;
        jellyParts.push({ geo: tentGeo, color: 0xe0f2fe, pos: [Math.cos(a) * 0.5, -1.0, Math.sin(a) * 0.5] });
      }
      const jellyGeo = mergeParts(jellyParts);
      domeGeo.dispose(); tentGeo.dispose();
      for (let i = 0; i < 16; i++) {
        const [x, z] = pickPos(18);
        const col = new THREE.Color().setHSL((180 + rng() * 130) / 360, 0.85, 0.65);
        const mat = new THREE.MeshStandardMaterial({
          color: col, emissive: col, emissiveIntensity: 0.45, transparent: true, opacity: 0.62, roughness: 0.2
        });
        const j = new THREE.Mesh(jellyGeo, mat);
        const baseY = 5.5 + rng() * 4.5;
        j.position.set(x, baseY, z);
        const s = 0.7 + rng() * 0.7;
        j.scale.set(s, s, s);
        this.biomeGroup.add(j);
        this._floatItems.push({ obj: j, baseY, ph: rng() * TAU, amp: 1.1, rotSpeed: 0.25 });
      }

    } else if (b.decor === "plastic") {
      addRocks(16, 0x4b4a42);
      addSeagrass(18, 125, 40, 1.8, 3.2);

      const bagGeo = new THREE.DodecahedronGeometry(1.1, 1);
      const bagMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, transparent: true, opacity: 0.36, roughness: 0.4 });
      for (let i = 0; i < 22; i++) {
        const [x, z] = pickPos(16);
        const m = new THREE.Mesh(bagGeo, bagMat);
        const baseY = 1.4 + rng() * 3.5;
        m.position.set(x, baseY, z);
        const s = 0.7 + rng() * 0.8;
        m.scale.set(s * 0.8, s * 1.2, s * 0.6);
        this.biomeGroup.add(m);
        this._floatItems.push({ obj: m, baseY, ph: rng() * TAU, amp: 0.65, rotSpeed: 0.45 });
      }

      const foamGeo = new THREE.BoxGeometry(1.5, 0.45, 1.1);
      const foamMat = new THREE.MeshStandardMaterial({ color: 0xf1f5e8, roughness: 0.85 });
      const foams = new THREE.InstancedMesh(foamGeo, foamMat, 28);
      const d = this._dummy;
      for (let i = 0; i < 28; i++) {
        const [x, z] = pickPos(15);
        const s = 0.7 + rng() * 0.9;
        d.position.set(x, seafloorY(x, z) + 0.3, z);
        d.rotation.set(0, rng() * TAU, 0);
        d.scale.set(s, s, s);
        d.updateMatrix();
        foams.setMatrixAt(i, d.matrix);
      }
      foams.instanceMatrix.needsUpdate = true;
      this.biomeGroup.add(foams);
    }

    // Yeni biyomda ilk canlanma rengini hemen uygula
    this._lastCoralClean = -1;
    this._applyRevival(this._cleanSmooth);
  }

  // ---------------- boyutlandırma ----------------
  resize(W, H, DPR) {
    this.W = Math.max(1, W);
    this.H = Math.max(1, H);
    this.DPR = Math.min(DPR || 1, 2);

    this.renderer.setPixelRatio(this.DPR);
    this.renderer.setSize(this.W, this.H, false);

    this.camera.aspect = this.W / this.H;
    this.camera.updateProjectionMatrix();
    this._lastViewOffY = null;

    this.overlay.width = Math.floor(this.W * this.DPR);
    this.overlay.height = Math.floor(this.H * this.DPR);
  }

  /** Ekran (clientX, clientY) koordinatını yüzme düzlemindeki oyun (x, y) koordinatına çevirir (GC sıfır). */
  screenToWorld(clientX, clientY) {
    this._ndc.set((clientX / this.W) * 2 - 1, -(clientY / this.H) * 2 + 1);
    this._raycaster.setFromCamera(this._ndc, this.camera);
    if (this._raycaster.ray.intersectPlane(this._swimPlane, this._hitPt)) {
      this._worldOut.x = this._hitPt.x / SCALE;
      this._worldOut.y = this._hitPt.z / SCALE;
      return this._worldOut;
    }
    return null;
  }

  /** Dünya animasyonları (dt tabanlı → FPS'den bağımsız). */
  tick(dt) {
    this._time += dt;
    for (const b of this.bubbles) {
      b.y += b.speed * dt;
      if (b.y > 14) b.y = 0.3;
    }
    for (const mat of this._currentMats) {
      mat.map.offset.x -= dt * 1.45;
    }
  }

  // ---------------- ana 3D + 2D overlay çizimi ----------------
  render(f) {
    const v = f.view, b = f.biome, t = f.time;
    const targetClean = Math.max(0, Math.min(1, f.cleanProgress || 0));
    this._cleanSmooth += (targetClean - this._cleanSmooth) * 0.08;

    if (this.decorBiome !== b.id) this.setBiome(b);

    // 1. Kamera güncellemesi (yumuşak 3D yarı üstten / izometrik takip)
    const aspect = this.W / Math.max(1, this.H);
    const portraitBoost = aspect < 1 ? Math.min(1.42, Math.pow(1 / aspect, 0.4)) : 1.0;
    const zoomScale = portraitBoost / Math.max(0.55, v.zoom || 1);

    const camTargetX = v.camX * SCALE;
    const camTargetZ = v.camY * SCALE;
    this.camera.position.set(camTargetX, 44 * zoomScale, camTargetZ + 30 * zoomScale);
    this.camera.lookAt(camTargetX, SWIM_Y * 0.65, camTargetZ);

    const offY = Math.round(this.H * 0.5 - (v.cy || this.H * 0.5));
    if (this._lastViewOffY !== offY) {
      this._lastViewOffY = offY;
      if (Math.abs(offY) > 1) this.camera.setViewOffset(this.W, this.H, 0, offY, this.W, this.H);
      else this.camera.clearViewOffset();
    }
    this.camera.updateMatrixWorld();

    // 2. Canlanan su berraklığı, kostik ve mercan renk geçişi
    const cl = this._cleanSmooth;
    this.scene.background.copy(this._bgDirty).lerp(this._bgClean, cl);
    this.scene.fog.color.copy(this._fogDirty).lerp(this._fogClean, cl);
    this.scene.fog.density = 0.0088 - cl * 0.0026;
    this.sandMat.color.copy(this._sandDirty).lerp(this._sandClean, cl);
    this.hemiLight.color.copy(this._hemiDirty).lerp(this._hemiClean, cl);

    this.causticsMat.uniforms.uTime.value = t;
    this.causticsMat.uniforms.uCamXZ.value.set(camTargetX, camTargetZ);
    this.causticsMat.uniforms.uIntensity.value = 0.24 + cl * 0.16;

    if (Math.abs(cl - this._lastCoralClean) > 0.008) {
      this._lastCoralClean = cl;
      this._applyRevival(cl);
    }

    // 3. Zarif güneş huzmeleri (dünya ekseninde kamera çevresinde sarılır, tavan opacity <= 0.11)
    if (this.sunbeamGroup.visible) {
      const span = 96;
      const baseRay = Math.min(0.11, (b.rays || 0.05) * (0.85 + cl * 0.45));
      for (const sb of this._sunbeams) {
        const rx = ((((sb.baseX - camTargetX) % span) + span * 1.5) % span) - span * 0.5;
        const rz = ((((sb.baseZ - camTargetZ) % span) + span * 1.5) % span) - span * 0.5;
        sb.mesh.position.set(camTargetX + rx + Math.sin(t * 0.22 + sb.ph) * 3.0, 14, camTargetZ + rz);
        const pulse = 0.65 + 0.35 * Math.sin(t * sb.drift + sb.ph);
        sb.mat.opacity = Math.min(0.11, baseRay * pulse);
      }
    }

    // 4. İstasyon animasyonları
    this.stationRing.rotation.y = t * 0.25;
    this.recycleEmblem.rotation.y = t * 0.85;
    this.recycleEmblem.position.y = 7.2 + Math.sin(t * 2.0) * 0.45;

    // 5. Biyom sallanma & süzülme animasyonları
    for (const s of this._swayItems) {
      s.obj.rotation.z = s.baseZ + Math.sin(t * 1.45 + s.ph) * s.amp;
    }
    for (const fl of this._floatItems) {
      fl.obj.position.y = fl.baseY + Math.sin(t * 1.2 + fl.ph) * fl.amp;
      fl.obj.rotation.y += 0.008 * fl.rotSpeed;
    }

    // 6. Ortam baloncukları InstancedMesh
    const d = this._dummy;
    for (let i = 0; i < this.bubbles.length; i++) {
      const bub = this.bubbles[i];
      d.position.set(bub.x + Math.sin(t * 1.3 + bub.w) * 0.55, bub.y, bub.z + Math.cos(t + bub.w) * 0.4);
      d.rotation.set(0, 0, 0);
      d.scale.setScalar(bub.r);
      d.updateMatrix();
      this.bubbleMesh.setMatrixAt(i, d.matrix);
    }
    this.bubbleMesh.instanceMatrix.needsUpdate = true;

    // 7. Oyuncu balığı: hıza bağlı yüzme, dönüş eğilmesi, squash & stretch ve Fever altın parlama
    const p = f.player;
    const pr3 = f.playerRadius * SCALE;
    const px3 = p.x * SCALE, pz3 = p.y * SCALE;
    const bobP = Math.sin(t * 3.1) * 0.2;
    const pm = this.playerModel;
    const feverOn = (f.feverTimer || 0) > 0;

    const rawSpeed = Math.hypot(p.vx, p.vy);
    this._smoothSpeed += (rawSpeed - this._smoothSpeed) * 0.14;
    const spdNorm = Math.min(1.6, this._smoothSpeed / 240);

    const angDelta = wrapAngleDiff(p.angle, this._prevAngle);
    this._prevAngle = p.angle;
    const targetBank = Math.max(-0.28, Math.min(0.28, -angDelta * 2.2));
    this._bankRoll += (targetBank - this._bankRoll) * 0.16;

    // Squash & Stretch (yutma anında esneme-sıkışma)
    const ep = p.eatPulse || 0;
    const swell = Math.sin(ep * Math.PI) * 0.28;
    const sx = pr3 * (1 - swell * 0.34);
    const sy = pr3 * (1 + swell * 0.92);
    const sz = pr3 * (1 + swell * 0.85);

    pm.root.position.set(px3, SWIM_Y + bobP, pz3);
    pm.root.rotation.set(this._bankRoll, -p.angle, 0);
    pm.root.scale.set(sx, sy, sz);
    pm.mouth.scale.set(0.82 + ep * 0.45, 0.65 + ep * 0.48, 1.32 + ep * 0.45);

    // Hıza bağlı pürüzsüz kuyruk ve yüzgeç animasyonu
    const wagAmp = 0.22 + spdNorm * 0.34 + (p.dashTimer > 0 ? 0.18 : 0) + (feverOn ? 0.12 : 0);
    const wag = Math.sin(p.tailPhase);
    pm.tailPivot.rotation.y = wag * wagAmp;
    pm.dorsal.rotation.x = wag * wagAmp * 0.25;
    pm.finL.rotation.y = 0.22 + wag * (0.18 + spdNorm * 0.16);
    pm.finR.rotation.y = -0.22 - wag * (0.18 + spdNorm * 0.16);
    pm.finL.rotation.z = Math.sin(p.tailPhase * 0.72) * (0.16 + spdNorm * 0.12);
    pm.finR.rotation.z = -Math.sin(p.tailPhase * 0.72) * (0.16 + spdNorm * 0.12);

    // Fever altın ışıltısı & halka
    if (feverOn) {
      const fPulse = 0.42 + 0.22 * Math.sin(t * 14);
      pm.bodyMat.emissive.copy(this._goldEmissive);
      pm.bodyMat.emissiveIntensity = fPulse;
      pm.finMat.emissive.copy(this._goldEmissive);
      pm.finMat.emissiveIntensity = fPulse * 0.9;
      this.feverRing.visible = true;
      this.feverRing.rotation.z = t * 5.0;
      const rs = 1.0 + Math.sin(t * 12) * 0.08;
      this.feverRing.scale.set(rs, rs, rs);
    } else {
      pm.bodyMat.emissive.copy(this._zeroEmissive);
      pm.bodyMat.emissiveIntensity = 0;
      pm.finMat.emissive.copy(this._zeroEmissive);
      pm.finMat.emissiveIntensity = 0;
      this.feverRing.visible = false;
    }

    if (p.dashTimer > 0) {
      this.dashRing.visible = true;
      this.dashRing.scale.setScalar(1 + Math.sin(t * 28) * 0.12);
    } else {
      this.dashRing.visible = false;
    }

    // 3D Yön göstergesi
    if (f.fx && f.fx.active) {
      this.dirGroup.visible = true;
      const dirAng = Math.atan2(f.fx.dy, f.fx.dx);
      const k = 0.35 + 0.65 * f.fx.f;
      this.dirGroup.position.set(px3, SWIM_Y, pz3);
      this.dirGroup.rotation.y = -dirAng;
      const arcR = pr3 * 1.45 + 0.6;
      this.dirArc.scale.setScalar(arcR);
      for (let i = 0; i < 3; i++) {
        const ph = (t * 1.7 + i / 3) % 1;
        const dist = pr3 * 1.55 + 1.4 + ph * 5.0 * k;
        this.dirDots[i].position.set(dist, 0, 0);
        this.dirDots[i].scale.setScalar(Math.max(0.15, (1 - ph * 0.65) * 1.1));
        this.dirDots[i].material.opacity = (1 - ph) * 0.65;
      }
    } else {
      this.dirGroup.visible = false;
    }

    // 8. Gölge sayacı
    let shIdx = 0;
    const pushShadow = (x3, z3, r3) => {
      if (shIdx >= this._maxShadows) return;
      d.position.set(x3, seafloorY(x3, z3) + 0.14, z3);
      d.rotation.set(0, 0, 0);
      d.scale.set(r3, 1, r3);
      d.updateMatrix();
      this.shadowMesh.setMatrixAt(shIdx++, d.matrix);
    };
    pushShadow(px3, pz3, pr3 * 1.15);

    // 9. Yardımcı dostlar (GC sıfır integer stamp ile senkronizasyon)
    const stamp = ++this._helperStamp;
    for (let i = 0; i < f.helpers.length; i++) {
      const h = f.helpers[i];
      let m = this._helperModels.get(h);
      if (!m) {
        if (h.def.sprite === "crab") m = createCrabModel(h.def.color);
        else if (h.def.sprite === "manta") m = createMantaModel(h.def.color);
        else if (h.def.sprite === "turtle") m = createTurtleModel(h.def.color);
        else m = createCuteFishModel(h.def.color, shadeColor(h.def.color, 0.78), null, null);
        this.helperGroup.add(m.root);
        this._helperModels.set(h, m);
      }
      m._stamp = stamp;
      const hx3 = h.x * SCALE, hz3 = h.y * SCALE, hr3 = h.def.radius * SCALE;
      m.root.position.set(hx3, SWIM_Y + Math.sin(h.phase * 0.5) * 0.25, hz3);
      m.root.rotation.y = -h.angle;
      m.root.scale.setScalar(hr3 * 1.1);
      pushShadow(hx3, hz3, hr3 * 1.1);

      if (m.kind === "crab") {
        const sw = Math.sin(h.phase);
        m.clawL.rotation.y = sw * 0.28;
        m.clawR.rotation.y = -sw * 0.28;
        for (const l of m.legs) l.mesh.rotation.z = Math.sin(h.phase * 1.5 + l.idx) * 0.35 * l.side;
      } else if (m.kind === "manta") {
        const fl = Math.sin(h.phase * 0.75) * 0.45;
        m.wingL.rotation.x = fl;
        m.wingR.rotation.x = -fl;
        m.tailPivot.rotation.y = Math.sin(h.phase) * 0.35;
      } else if (m.kind === "turtle") {
        for (const fl of m.flippers) fl.mesh.rotation.y = fl.side * (0.4 + Math.sin(h.phase * 0.65 + fl.idx) * 0.45);
      } else {
        const w = Math.sin(h.phase);
        m.tailPivot.rotation.y = w * 0.55;
        m.finL.rotation.y = 0.25 + w * 0.25;
        m.finR.rotation.y = -0.25 - w * 0.25;
      }
    }
    for (const [h, m] of this._helperModels) {
      if (m._stamp !== stamp) {
        this.helperGroup.remove(m.root);
        this._disposeObject(m.root);
        this._helperModels.delete(h);
      }
    }

    // 10. 280+ Çöp InstancedMesh + Altın Hale Halkası
    for (const pool of this.trashPools.values()) { pool.nCount = 0; pool.gCount = 0; }
    let haloCount = 0;
    const cullDistSq = (115 * zoomScale) ** 2;

    for (let i = 0; i < f.trashes.length; i++) {
      const tr = f.trashes[i];
      const pool = this.trashPools.get(tr.def.id);
      if (!pool) continue;

      const tx3 = tr.x * SCALE, tz3 = tr.y * SCALE;
      const dx = tx3 - camTargetX, dz = tz3 - camTargetZ;
      if (dx * dx + dz * dz > cullDistSq) continue;

      const shrink = tr.pulling ? (1 - (tr.pullShrink || 0) * 0.52) : 1;
      const r3 = tr.def.radius * SCALE * (tr.def.tier === 1 ? 1.18 : 1.05) * shrink;
      const pullLift = tr.pulling ? (tr.pullShrink || 0) * 0.45 : 0;
      const ty3 = SWIM_Y - 0.35 + pullLift + Math.sin(t * 2.2 + tr.bob) * 0.32;
      d.position.set(tx3, ty3, tz3);
      d.rotation.set(Math.sin(t * 1.3 + tr.bob) * 0.16, tr.rot + t * (tr.golden ? 1.1 : 0.22), Math.cos(t * 1.1 + tr.bob) * 0.14);
      d.scale.setScalar(r3);
      d.updateMatrix();

      if (tr.golden && pool.gCount < 48) {
        pool.golden.setMatrixAt(pool.gCount++, d.matrix);
        if (haloCount < 48) {
          const hs = r3 * (1.05 + 0.14 * Math.sin(t * 5.2 + tr.bob));
          d.rotation.set(0, t * 1.4 + tr.bob, 0);
          d.scale.setScalar(hs);
          d.updateMatrix();
          this.goldenHaloMesh.setMatrixAt(haloCount++, d.matrix);
        }
      } else if (pool.nCount < pool.normal.instanceMatrix.count) {
        pool.normal.setMatrixAt(pool.nCount++, d.matrix);
      }
      if (tr.def.tier >= 2 || shIdx < 220) pushShadow(tx3, tz3, r3 * 0.95);
    }

    for (const pool of this.trashPools.values()) {
      pool.normal.count = pool.nCount;
      if (pool.nCount > 0 || pool.prevNCount > 0) pool.normal.instanceMatrix.needsUpdate = true;
      pool.prevNCount = pool.nCount;

      pool.golden.count = pool.gCount;
      if (pool.gCount > 0 || pool.prevGCount > 0) pool.golden.instanceMatrix.needsUpdate = true;
      pool.prevGCount = pool.gCount;
    }

    this.goldenHaloMesh.count = haloCount;
    if (haloCount > 0 || this._prevHaloCount > 0) this.goldenHaloMesh.instanceMatrix.needsUpdate = true;
    this._prevHaloCount = haloCount;

    this.shadowMesh.count = shIdx;
    this.shadowMesh.instanceMatrix.needsUpdate = true;

    // 11. Parçacıklar InstancedMesh (sıfır GC count destekli)
    const pLen = f.particleCount !== undefined ? f.particleCount : f.particles.length;
    let pCount = 0;
    for (let i = 0; i < pLen && pCount < this._maxParticles; i++) {
      const pt = f.particles[i];
      const lifeRatio = Math.max(0.05, Math.min(1, pt.life * 2.2));
      d.position.set(pt.x * SCALE, SWIM_Y + (1 - lifeRatio) * 1.6, pt.y * SCALE);
      d.rotation.set(0, 0, 0);
      d.scale.setScalar(pt.r * SCALE * 1.15 * lifeRatio);
      d.updateMatrix();
      this.particleMesh.setMatrixAt(pCount, d.matrix);
      this._color.set(pt.color);
      this.particleMesh.setColorAt(pCount, this._color);
      pCount++;
    }
    this.particleMesh.count = pCount;
    if (pCount > 0 || this._prevParticleCount > 0) {
      this.particleMesh.instanceMatrix.needsUpdate = true;
      if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;
    }
    this._prevParticleCount = pCount;

    // 12. DOĞRUDAN WebGL RENDER (iOS Safari güvenli: composer / bloom YOK)
    this.renderer.render(this.scene, this.camera);

    // 13. 2D Overlay çizimi (🔒T rozetleri, +kabuk, pusula okları, dokunmatik joystick)
    this._renderOverlay(f, camTargetX, camTargetZ, cullDistSq);
  }

  _project(x3, y3, z3) {
    this._vec3.set(x3, y3, z3).project(this.camera);
    if (this._vec3.z > 1) return null;
    this._projOut.x = (this._vec3.x * 0.5 + 0.5) * this.W;
    this._projOut.y = (-this._vec3.y * 0.5 + 0.5) * this.H;
    return this._projOut;
  }

  _drawCompassArrow(c, wx, wy, f, color, icon, topSafe, botSafe) {
    const W = this.W, H = this.H, v = f.view;
    const sc = this._project(wx * SCALE, SWIM_Y, wy * SCALE);
    const onScreen = sc && sc.x >= 18 && sc.x <= W - 18 && sc.y >= (v.topH || 56) + 12 && sc.y <= H - (v.bottomH || 110) - 8;
    if (onScreen) return;

    const dx = wx - v.camX;
    const dy = wy - v.camY;
    const distM = Math.round(Math.hypot(wx - f.player.x, wy - f.player.y) / 10);
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len, uy = dy / len;

    const padX = 30;
    const cx = v.cx || W * 0.5;
    const cy = Math.max(topSafe + 10, Math.min(botSafe - 10, v.cy || H * 0.5));
    const maxTx = ux > 0.001 ? (W - padX - cx) / ux : ux < -0.001 ? (padX - cx) / ux : 1e9;
    const maxTy = uy > 0.001 ? (botSafe - cy) / uy : uy < -0.001 ? (topSafe - cy) / uy : 1e9;
    const tHit = Math.max(20, Math.min(maxTx, maxTy));
    const ax = cx + ux * tHit;
    const ay = cy + uy * tHit;
    const ang = Math.atan2(uy, ux);

    // Yuvarlak ok rozeti
    c.save();
    c.translate(ax, ay);
    c.fillStyle = "rgba(5, 28, 42, 0.84)";
    c.strokeStyle = color;
    c.lineWidth = 2;
    c.beginPath();
    c.arc(0, 0, 15, 0, TAU);
    c.fill();
    c.stroke();

    // Dışa dönük yön üçgeni (chevron)
    c.save();
    c.rotate(ang);
    c.fillStyle = color;
    c.beginPath();
    c.moveTo(22, 0);
    c.lineTo(13, -6);
    c.lineTo(13, 6);
    c.closePath();
    c.fill();
    c.restore();

    c.font = "bold 11px sans-serif";
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillStyle = color;
    c.fillText(icon, 0, -1);

    c.font = "800 9px sans-serif";
    c.fillStyle = "#eef9fc";
    c.strokeStyle = "rgba(0,15,24,0.85)";
    c.lineWidth = 2.5;
    const labelY = ay > H * 0.72 ? -22 : 22;
    const txt = distM + "m";
    c.strokeText(txt, 0, labelY);
    c.fillText(txt, 0, labelY);
    c.restore();
  }

  _renderOverlay(f, camTargetX, camTargetZ, cullDistSq) {
    const c = this.octx, W = this.W, H = this.H;
    c.setTransform(this.DPR, 0, 0, this.DPR, 0, 0);
    c.clearRect(0, 0, W, H);

    // 1. Kilitli yüksek tier çöp rozetleri (🔒T2..T6)
    const ptier = f.playerTier;
    c.font = "bold 9px sans-serif";
    c.textAlign = "center";
    c.textBaseline = "alphabetic";
    for (let i = 0; i < f.trashes.length; i++) {
      const tr = f.trashes[i];
      if (tr.def.tier <= ptier) continue;
      const tx3 = tr.x * SCALE, tz3 = tr.y * SCALE;
      const dx = tx3 - camTargetX, dz = tz3 - camTargetZ;
      if (dx * dx + dz * dz > cullDistSq) continue;
      const sc = this._project(tx3, SWIM_Y + tr.def.radius * SCALE * 1.15 + 0.6, tz3);
      if (!sc || sc.x < -30 || sc.x > W + 30 || sc.y < -30 || sc.y > H + 30) continue;
      c.fillStyle = tr.lockFlash > 0 ? "#ff595e" : "rgba(0, 14, 24, 0.68)";
      c.beginPath();
      c.roundRect(sc.x - 18, sc.y - 12, 36, 15, 6);
      c.fill();
      c.fillStyle = "#ffffff";
      c.fillText("🔒T" + tr.def.tier, sc.x, sc.y - 1);
    }

    // 2. Ekran dışı Pusula Okları (Mercan İstasyonu & en yakın Altın Atık)
    const topSafe = Math.max((f.view.topH || 70) + 52, 98);
    const botSafe = Math.min(H - (f.view.bottomH || 130) - 36, H - 64);
    if (botSafe > topSafe + 40) {
      const st = f.station;
      if (Math.hypot(st.x - f.player.x, st.y - f.player.y) > 260) {
        this._drawCompassArrow(c, st.x, st.y, f, "#38e4c5", "♻", topSafe, botSafe);
      }

      // En yakın yenebilir altın atık (yoksa herhangi bir altın atık)
      let bestGold = null, bestGd = Infinity;
      let anyGold = null, anyGd = Infinity;
      for (let i = 0; i < f.trashes.length; i++) {
        const tr = f.trashes[i];
        if (!tr.golden) continue;
        const dx = tr.x - f.player.x, dy = tr.y - f.player.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < anyGd) { anyGd = d2; anyGold = tr; }
        if (tr.def.tier <= ptier && d2 < bestGd) { bestGd = d2; bestGold = tr; }
      }
      const gTarget = bestGold || anyGold;
      if (gTarget) {
        this._drawCompassArrow(c, gTarget.x, gTarget.y, f, "#ffd166", "✨", topSafe, botSafe);
      }
    }

    // 3. Uçan kazanç yazıları (+1, +2, ✨ +16)
    const flLen = f.floatCount !== undefined ? f.floatCount : f.floats.length;
    if (flLen > 0) {
      c.font = "800 13px sans-serif";
      c.textAlign = "center";
      c.textBaseline = "alphabetic";
      c.lineJoin = "round";
      c.lineWidth = 3;
      c.strokeStyle = "rgba(0, 20, 30, 0.72)";
      for (let i = 0; i < flLen; i++) {
        const fl = f.floats[i];
        const rise = (0.9 - fl.life) * 3.5;
        const sc = this._project(fl.x * SCALE, SWIM_Y + 1.4 + rise, fl.y * SCALE);
        if (!sc) continue;
        c.globalAlpha = Math.max(0, Math.min(1, fl.life * 1.2));
        c.strokeText(fl.text, sc.x, sc.y);
        c.fillStyle = fl.color;
        c.fillText(fl.text, sc.x, sc.y);
      }
      c.globalAlpha = 1;
    }

    // 4. Dokunmatik kayan joystick (yumuşak parlayan halka + belirgin topuz)
    if (f.touch && f.touch.active) {
      const touch = f.touch, R = f.joyRadius;
      const dx = touch.x - touch.ox, dy = touch.y - touch.oy, d = Math.hypot(dx, dy) || 1, m = Math.min(d, R);
      const kx = touch.ox + (dx / d) * m;
      const ky = touch.oy + (dy / d) * m;

      c.fillStyle = "rgba(56, 228, 197, 0.08)";
      c.strokeStyle = "rgba(190, 250, 255, 0.42)";
      c.lineWidth = 2;
      c.beginPath(); c.arc(touch.ox, touch.oy, R, 0, TAU); c.fill(); c.stroke();

      c.strokeStyle = "rgba(255,255,255,0.22)";
      c.lineWidth = 1.5;
      c.beginPath(); c.moveTo(touch.ox, touch.oy); c.lineTo(kx, ky); c.stroke();

      c.fillStyle = "rgba(120, 240, 255, 0.44)";
      c.strokeStyle = "rgba(255, 255, 255, 0.88)";
      c.lineWidth = 2;
      c.beginPath(); c.arc(kx, ky, 21, 0, TAU); c.fill(); c.stroke();
    }
  }
}

export { Renderer };
