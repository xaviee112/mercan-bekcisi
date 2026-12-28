// =========================================================================
// GERÇEK 3D ÇİZİM MOTORU (Three.js WebGL) — Mercan Bekçisi
// - iOS Safari uyumlu: EffectComposer / UnrealBloomPass YOK, doğrudan render.
// - ACESFilmicToneMapping (0.95) + FogExp2 + HemisphereLight + DirectionalLight.
// - 280+ çöp için birleştirilmiş vertex-renkli geometri + InstancedMesh.
// - Yuvarlatılmış, yüzgeç/kuyruk sallayan 3D balık ve yardımcı dost modelleri.
// - Hafif 2D overlay canvas: uçan +kabuk yazıları, 🔒T rozetleri, dokunmatik joystick.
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

/**
 * Birden fazla geometri parçasını tek bir vertex-renkli BufferGeometry içinde birleştirir.
 * Böylece çok renkli 3D çöpler tek InstancedMesh draw call ile çizilir.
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

  let offset = 0;
  for (const { g, col, count } of prepared) {
    positions.set(g.attributes.position.array, offset * 3);
    normals.set(g.attributes.normal.array, offset * 3);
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
  merged.computeBoundingSphere();
  return merged;
}

// =========================================================================
// PROSEDÜREL DOKULAR (Kum tabanı, akıntı şeridi, temas gölgesi)
// =========================================================================
function createSandTexture() {
  const cv = document.createElement("canvas");
  cv.width = cv.height = 256;
  const c = cv.getContext("2d");
  c.fillStyle = "#f2ecde";
  c.fillRect(0, 0, 256, 256);

  // Çok yumuşak, doğal kum kıvrımları
  const rng = mulberry32(4242);
  for (let i = 0; i < 12; i++) {
    const y = (i / 12) * 256;
    c.strokeStyle = i % 2 ? "rgba(255,255,248,0.16)" : "rgba(145,122,86,0.065)";
    c.lineWidth = 8 + rng() * 6;
    c.beginPath();
    for (let x = 0; x <= 256; x += 16) {
      const wy = y + Math.sin((x / 256) * TAU + i * 0.9) * 8;
      if (x === 0) c.moveTo(x, wy); else c.lineTo(x, wy);
    }
    c.stroke();
  }
  // Hafif su altı ışık (kaustik) parıltı halkaları
  c.strokeStyle = "rgba(185, 245, 255, 0.14)";
  c.lineWidth = 2.5;
  for (let i = 0; i < 14; i++) {
    const x = rng() * 256, y = rng() * 256, r = 18 + rng() * 26;
    c.beginPath();
    c.ellipse(x, y, r, r * 0.65, rng() * Math.PI, 0, TAU);
    c.stroke();
  }
  // İnce doğal kum taneleri
  for (let i = 0; i < 1200; i++) {
    const x = rng() * 256, y = rng() * 256;
    c.fillStyle = rng() > 0.5 ? "rgba(255,252,242,0.14)" : "rgba(110,92,64,0.08)";
    c.fillRect(x, y, 2, 2);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(16, 16);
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
  grad.addColorStop(0.5, "rgba(130,242,255,0.22)");
  grad.addColorStop(1, "rgba(110,235,255,0.0)");
  c.fillStyle = grad;
  c.fillRect(0, 0, 256, 128);

  c.strokeStyle = "rgba(200,252,255,0.75)";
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

// =========================================================================
// TİER 1-6 STYLIZED LOW-POLY 3D ÇÖP GEOMETRİLERİ (birim yarıçap r = 1)
// =========================================================================
function buildTrashGeometry(shape, hexColor) {
  const col = new THREE.Color(hexColor);
  const dark = shadeColor(hexColor, 0.68);
  const light = shadeColor(hexColor, 1.32);

  switch (shape) {
    // Tier 1: Mikroplastik — 3 küçük renkli plastik parçacık kümesi
    case "dot":
      return mergeParts([
        { geo: new THREE.IcosahedronGeometry(0.68, 1), color: col, pos: [0, 0, 0] },
        { geo: new THREE.DodecahedronGeometry(0.36, 0), color: light, pos: [0.68, 0.18, -0.45], rot: [0.5, 0.7, 0] },
        { geo: new THREE.OctahedronGeometry(0.38, 0), color: dark, pos: [-0.62, -0.1, 0.5], rot: [0.3, 1.1, 0.4] }
      ]);

    // Tier 1: Şişe kapağı — tırtıklı plastik kapak diski
    case "cap":
      return mergeParts([
        { geo: new THREE.CylinderGeometry(1.0, 1.04, 0.44, 14), color: col, pos: [0, 0, 0] },
        { geo: new THREE.CylinderGeometry(0.76, 0.76, 0.48, 12), color: dark, pos: [0, 0.04, 0] },
        { geo: new THREE.TorusGeometry(0.64, 0.08, 6, 12), color: light, pos: [0, 0.25, 0], rot: [Math.PI / 2, 0, 0] }
      ]);

    // Tier 1: İzmarit — turuncu filtre + krem kâğıt + kül ucu
    case "stick":
      return mergeParts([
        { geo: new THREE.CylinderGeometry(0.28, 0.28, 0.85, 8), color: col, pos: [0.58, 0, 0], rot: [0, 0, Math.PI / 2] },
        { geo: new THREE.CylinderGeometry(0.27, 0.27, 0.92, 8), color: "#f6f1e6", pos: [-0.28, 0, 0], rot: [0, 0, Math.PI / 2] },
        { geo: new THREE.CylinderGeometry(0.28, 0.26, 0.28, 8), color: "#52525b", pos: [-0.85, 0, 0], rot: [0, 0, Math.PI / 2] }
      ]);

    // Tier 2: Pet şişe — açık mavi gövde + kırmızı etiket + mavi kapak
    case "bottle":
      return mergeParts([
        { geo: new THREE.CylinderGeometry(0.46, 0.48, 1.32, 10), color: col, pos: [-0.12, 0, 0], rot: [0, 0, Math.PI / 2] },
        { geo: new THREE.CylinderGeometry(0.2, 0.45, 0.36, 10), color: light, pos: [0.68, 0, 0], rot: [0, 0, Math.PI / 2] },
        { geo: new THREE.CylinderGeometry(0.23, 0.23, 0.24, 10), color: "#2563eb", pos: [0.96, 0, 0], rot: [0, 0, Math.PI / 2] },
        { geo: new THREE.CylinderGeometry(0.49, 0.49, 0.46, 10), color: "#ef476f", pos: [-0.08, 0, 0], rot: [0, 0, Math.PI / 2] }
      ]);

    // Tier 2: Teneke kutu — kırmızı/beyaz gövde + metalik gümüş kapaklar
    case "can":
      return mergeParts([
        { geo: new THREE.CylinderGeometry(0.56, 0.56, 1.38, 12), color: col, pos: [0, 0, 0], rot: [0, 0, Math.PI / 2] },
        { geo: new THREE.CylinderGeometry(0.575, 0.575, 0.5, 12), color: "#f8fafc", pos: [0, 0, 0], rot: [0, 0, Math.PI / 2] },
        { geo: new THREE.CylinderGeometry(0.52, 0.56, 0.14, 12), color: "#cbd5e1", pos: [0.74, 0, 0], rot: [0, 0, Math.PI / 2] },
        { geo: new THREE.CylinderGeometry(0.56, 0.52, 0.14, 12), color: "#94a3b8", pos: [-0.74, 0, 0], rot: [0, 0, Math.PI / 2] }
      ]);

    // Tier 3: Plastik sandalye — 4 bacak + oturak + sırtlık
    case "chair":
      return mergeParts([
        { geo: new THREE.BoxGeometry(1.18, 0.16, 1.1), color: light, pos: [0, 0.05, 0] },
        { geo: new THREE.BoxGeometry(1.14, 1.05, 0.15), color: col, pos: [0, 0.62, -0.48] },
        { geo: new THREE.BoxGeometry(0.14, 0.82, 0.14), color: dark, pos: [-0.48, -0.4, -0.44] },
        { geo: new THREE.BoxGeometry(0.14, 0.82, 0.14), color: dark, pos: [0.48, -0.4, -0.44] },
        { geo: new THREE.BoxGeometry(0.14, 0.82, 0.14), color: dark, pos: [-0.48, -0.4, 0.44] },
        { geo: new THREE.BoxGeometry(0.14, 0.82, 0.14), color: dark, pos: [0.48, -0.4, 0.44] }
      ]);

    // Tier 3: Araba lastiği — kalın torus lastik + gümüş jant
    case "tire":
      return mergeParts([
        { geo: new THREE.TorusGeometry(0.68, 0.32, 10, 18), color: col, rot: [Math.PI / 2, 0, 0] },
        { geo: new THREE.CylinderGeometry(0.42, 0.42, 0.34, 12), color: "#94a3b8", pos: [0, 0, 0] },
        { geo: new THREE.CylinderGeometry(0.18, 0.18, 0.42, 8), color: "#475569", pos: [0, 0, 0] }
      ]);

    // Tier 4: Batık varil — paslı varil + sarı tehlike bandı + metal halkalar
    case "barrel":
      return mergeParts([
        { geo: new THREE.CylinderGeometry(0.62, 0.62, 1.56, 12), color: col, pos: [0, 0, 0], rot: [0.25, 0, Math.PI / 2] },
        { geo: new THREE.CylinderGeometry(0.64, 0.64, 0.4, 12), color: "#facc15", pos: [0, 0, 0], rot: [0.25, 0, Math.PI / 2] },
        { geo: new THREE.TorusGeometry(0.64, 0.055, 6, 12), color: "#1e293b", pos: [0.52, 0, 0], rot: [0, Math.PI / 2, 0] },
        { geo: new THREE.TorusGeometry(0.64, 0.055, 6, 12), color: "#1e293b", pos: [-0.52, 0, 0], rot: [0, Math.PI / 2, 0] }
      ]);

    // Tier 4: Eski buzdolabı — dikdörtgen gövde + kapı çizgisi + kulplar
    case "fridge":
      return mergeParts([
        { geo: new THREE.BoxGeometry(1.05, 1.62, 0.85), color: col, pos: [0, 0, 0] },
        { geo: new THREE.BoxGeometry(1.07, 0.06, 0.87), color: "#475569", pos: [0, 0.28, 0] },
        { geo: new THREE.BoxGeometry(0.1, 0.36, 0.12), color: "#334155", pos: [0.35, 0.55, 0.46] },
        { geo: new THREE.BoxGeometry(0.1, 0.56, 0.12), color: "#334155", pos: [0.35, -0.15, 0.46] },
        { geo: new THREE.BoxGeometry(0.45, 0.35, 0.06), color: "#9a5b32", pos: [-0.2, -0.45, 0.43] }
      ]);

    // Tier 5: Tekne enkazı — ahşap gövde + kırık direk + yırtık yelken
    case "boat":
      return mergeParts([
        { geo: new THREE.BoxGeometry(1.55, 0.56, 0.92), color: col, pos: [-0.1, -0.1, 0] },
        { geo: new THREE.ConeGeometry(0.56, 0.82, 4), color: dark, pos: [0.95, -0.08, 0], rot: [0, Math.PI / 4, -Math.PI / 2] },
        { geo: new THREE.BoxGeometry(1.65, 0.12, 0.98), color: "#d9a066", pos: [-0.06, 0.2, 0] },
        { geo: new THREE.CylinderGeometry(0.06, 0.08, 1.25, 6), color: "#4a3426", pos: [0.05, 0.72, 0], rot: [0, 0, -0.16] },
        { geo: new THREE.BoxGeometry(0.58, 0.65, 0.06), color: "#ecece0", pos: [0.35, 0.72, 0.06], rot: [0, 0.2, -0.15] }
      ]);

    // Tier 5: Hurda araba — şasi + kabin + mavi camlar + 4 tekerlek
    case "car":
      return mergeParts([
        { geo: new THREE.BoxGeometry(1.88, 0.52, 0.98), color: col, pos: [0, -0.05, 0] },
        { geo: new THREE.BoxGeometry(1.0, 0.46, 0.86), color: dark, pos: [-0.08, 0.42, 0] },
        { geo: new THREE.BoxGeometry(1.04, 0.32, 0.72), color: "#9ed3e6", pos: [-0.08, 0.42, 0] },
        { geo: new THREE.BoxGeometry(0.12, 0.18, 0.74), color: "#fde68a", pos: [0.92, -0.02, 0] },
        { geo: new THREE.CylinderGeometry(0.24, 0.24, 0.2, 10), color: "#1e293b", pos: [0.56, -0.32, 0.48], rot: [Math.PI / 2, 0, 0] },
        { geo: new THREE.CylinderGeometry(0.24, 0.24, 0.2, 10), color: "#1e293b", pos: [0.56, -0.32, -0.48], rot: [Math.PI / 2, 0, 0] },
        { geo: new THREE.CylinderGeometry(0.24, 0.24, 0.2, 10), color: "#1e293b", pos: [-0.56, -0.32, 0.48], rot: [Math.PI / 2, 0, 0] },
        { geo: new THREE.CylinderGeometry(0.24, 0.24, 0.2, 10), color: "#1e293b", pos: [-0.56, -0.32, -0.48], rot: [Math.PI / 2, 0, 0] }
      ]);

    // Tier 6: Kargo konteyneri — oluklu kızıl kutu + köşe kilitleri + kapı çubukları
    case "container": {
      const parts = [
        { geo: new THREE.BoxGeometry(1.92, 0.94, 0.96), color: col, pos: [0, 0, 0] },
        { geo: new THREE.BoxGeometry(1.96, 0.12, 1.0), color: dark, pos: [0, 0.46, 0] },
        { geo: new THREE.BoxGeometry(1.96, 0.12, 1.0), color: dark, pos: [0, -0.46, 0] },
        { geo: new THREE.BoxGeometry(0.08, 0.82, 0.08), color: "#cbd5e1", pos: [0.97, 0, 0.22] },
        { geo: new THREE.BoxGeometry(0.08, 0.82, 0.08), color: "#cbd5e1", pos: [0.97, 0, -0.22] }
      ];
      for (let i = -3; i <= 3; i++) {
        parts.push({ geo: new THREE.BoxGeometry(0.11, 0.78, 1.02), color: i % 2 ? dark : light, pos: [i * 0.24, 0, 0] });
      }
      return mergeParts(parts);
    }

    // Tier 6: Petrol tankı — yatay büyük silindir + kemer bantları + üst valf + tehlike elması
    case "tank":
      return mergeParts([
        { geo: new THREE.CylinderGeometry(0.56, 0.56, 1.5, 14), color: col, pos: [0, 0, 0], rot: [0, 0, Math.PI / 2] },
        { geo: new THREE.SphereGeometry(0.56, 12, 10), color: dark, pos: [0.75, 0, 0] },
        { geo: new THREE.SphereGeometry(0.56, 12, 10), color: dark, pos: [-0.75, 0, 0] },
        { geo: new THREE.TorusGeometry(0.58, 0.055, 6, 14), color: "#334155", pos: [0.42, 0, 0], rot: [0, Math.PI / 2, 0] },
        { geo: new THREE.TorusGeometry(0.58, 0.055, 6, 14), color: "#334155", pos: [-0.42, 0, 0], rot: [0, Math.PI / 2, 0] },
        { geo: new THREE.CylinderGeometry(0.16, 0.2, 0.28, 8), color: "#475569", pos: [0, 0.64, 0] },
        { geo: new THREE.BoxGeometry(0.32, 0.32, 0.08), color: "#b91c1c", pos: [0, 0.08, 0.56], rot: [0, 0, Math.PI / 4] }
      ]);

    default:
      return mergeParts([{ geo: new THREE.IcosahedronGeometry(0.8, 1), color: col }]);
  }
}

// =========================================================================
// ŞİRİN 3D BALIK & YARDIMCI DOST MODELLERİ (+X yönüne bakar)
// =========================================================================
function createCuteFishModel(bodyHex, finHex, stripeHex) {
  const root = new THREE.Group();

  const bodyMat = new THREE.MeshStandardMaterial({ color: bodyHex, roughness: 0.35, metalness: 0.05 });
  const finMat = new THREE.MeshStandardMaterial({ color: finHex, roughness: 0.42, metalness: 0.04 });
  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.22, metalness: 0.0 });
  const pupilMat = new THREE.MeshStandardMaterial({ color: 0x082032, roughness: 0.15, metalness: 0.1 });

  // Yuvarlatılmış tombul gövde
  const body = new THREE.Mesh(new THREE.SphereGeometry(1.0, 20, 14), bodyMat);
  body.scale.set(1.22, 0.86, 0.74);
  root.add(body);

  // Mercan / krem şerit (isteğe bağlı, oyuncu balığında belirgin)
  if (stripeHex) {
    const stripeMat = new THREE.MeshStandardMaterial({ color: stripeHex, roughness: 0.4 });
    const stripe = new THREE.Mesh(new THREE.TorusGeometry(0.75, 0.14, 10, 20), stripeMat);
    stripe.rotation.y = Math.PI / 2;
    stripe.scale.set(0.98, 1.06, 0.85);
    stripe.position.set(0.08, 0, 0);
    root.add(stripe);
  }

  // Üst sırt yüzgeci (yuvarlatılmış)
  const dorsal = new THREE.Mesh(new THREE.SphereGeometry(0.48, 12, 10), finMat);
  dorsal.scale.set(1.25, 0.85, 0.24);
  dorsal.position.set(-0.08, 0.78, 0);
  dorsal.rotation.z = 0.28;
  root.add(dorsal);

  // Kuyruk pivotu (yüzerken sallanır)
  const tailPivot = new THREE.Group();
  tailPivot.position.set(-1.05, 0, 0);
  const tailGeo = new THREE.SphereGeometry(0.58, 12, 10);
  const tailTop = new THREE.Mesh(tailGeo, finMat);
  tailTop.scale.set(1.25, 0.72, 0.22);
  tailTop.position.set(-0.46, 0.24, 0);
  tailTop.rotation.z = -0.35;
  tailPivot.add(tailTop);
  const tailBot = new THREE.Mesh(tailGeo, finMat);
  tailBot.scale.set(1.25, 0.72, 0.22);
  tailBot.position.set(-0.46, -0.24, 0);
  tailBot.rotation.z = 0.35;
  tailPivot.add(tailBot);
  root.add(tailPivot);

  // Yan yüzgeçler (sol ve sağ)
  const sideFinGeo = new THREE.SphereGeometry(0.36, 10, 8);
  const finL = new THREE.Mesh(sideFinGeo, finMat);
  finL.scale.set(1.05, 0.24, 0.78);
  finL.position.set(0.14, -0.16, 0.72);
  root.add(finL);

  const finR = new THREE.Mesh(sideFinGeo, finMat);
  finR.scale.set(1.05, 0.24, 0.78);
  finR.position.set(0.14, -0.16, -0.72);
  root.add(finR);

  // Büyük şirin gözler (çift taraflı, ışık yansımalı)
  const scleraGeo = new THREE.SphereGeometry(0.24, 10, 10);
  const pupilGeo = new THREE.SphereGeometry(0.13, 8, 8);
  const glintGeo = new THREE.SphereGeometry(0.05, 6, 6);
  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(scleraGeo, whiteMat);
    eye.position.set(0.62, 0.24, s * 0.46);
    root.add(eye);
    const pupil = new THREE.Mesh(pupilGeo, pupilMat);
    pupil.position.set(0.75, 0.24, s * 0.56);
    root.add(pupil);
    const glint = new THREE.Mesh(glintGeo, whiteMat);
    glint.position.set(0.82, 0.31, s * 0.6);
    root.add(glint);
  }

  // Şirin dudak / ağız ucu
  const mouth = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 8), finMat);
  mouth.scale.set(0.8, 0.65, 1.25);
  mouth.position.set(1.16, -0.06, 0);
  root.add(mouth);

  return { root, tailPivot, finL, finR };
}

function createCrabModel(hexColor) {
  const root = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: hexColor, roughness: 0.4 });
  const darkMat = new THREE.MeshStandardMaterial({ color: shadeColor(hexColor, 0.7), roughness: 0.45 });
  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.2 });
  const pupilMat = new THREE.MeshStandardMaterial({ color: 0x082032, roughness: 0.2 });

  const shell = new THREE.Mesh(new THREE.SphereGeometry(0.9, 14, 10), bodyMat);
  shell.scale.set(0.95, 0.58, 1.15);
  root.add(shell);

  // Kıskaçlar
  const clawL = new THREE.Group();
  clawL.position.set(0.62, 0.05, 0.68);
  const clawGeo = new THREE.SphereGeometry(0.36, 10, 8);
  const clmL = new THREE.Mesh(clawGeo, bodyMat);
  clmL.scale.set(1.3, 0.72, 0.85);
  clmL.position.set(0.32, 0, 0.05);
  clawL.add(clmL);
  root.add(clawL);

  const clawR = new THREE.Group();
  clawR.position.set(0.62, 0.05, -0.68);
  const clmR = new THREE.Mesh(clawGeo, bodyMat);
  clmR.scale.set(1.3, 0.72, 0.85);
  clmR.position.set(0.32, 0, -0.05);
  clawR.add(clmR);
  root.add(clawR);

  // 6 küçük bacak
  const legs = [];
  const legGeo = new THREE.CapsuleGeometry(0.08, 0.5, 4, 6);
  for (const s of [-1, 1]) {
    for (let k = -1; k <= 1; k++) {
      const leg = new THREE.Mesh(legGeo, darkMat);
      leg.position.set(k * 0.34, -0.2, s * 0.95);
      leg.rotation.x = s * 1.15;
      root.add(leg);
      legs.push({ mesh: leg, side: s, idx: k });
    }
  }

  // Göz sapları + gözler
  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 8), whiteMat);
    eye.position.set(0.55, 0.42, s * 0.3);
    root.add(eye);
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.1, 6, 6), pupilMat);
    pupil.position.set(0.68, 0.44, s * 0.34);
    root.add(pupil);
  }

  return { root, kind: "crab", clawL, clawR, legs };
}

function createMantaModel(hexColor) {
  const root = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: hexColor, roughness: 0.35, metalness: 0.06 });
  const darkMat = new THREE.MeshStandardMaterial({ color: shadeColor(hexColor, 0.65), roughness: 0.45 });
  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.2 });
  const pupilMat = new THREE.MeshStandardMaterial({ color: 0x082032, roughness: 0.2 });

  const body = new THREE.Mesh(new THREE.SphereGeometry(0.85, 14, 10), bodyMat);
  body.scale.set(1.35, 0.34, 0.85);
  root.add(body);

  // Kanat pivotları
  const wingGeo = new THREE.ConeGeometry(0.78, 1.55, 6);
  const wingL = new THREE.Group();
  wingL.position.set(0.05, 0, 0.35);
  const wMeshL = new THREE.Mesh(wingGeo, bodyMat);
  wMeshL.scale.set(1.15, 1.0, 0.24);
  wMeshL.rotation.set(Math.PI / 2, 0, 0.28);
  wMeshL.position.set(-0.15, 0, 0.72);
  wingL.add(wMeshL);
  root.add(wingL);

  const wingR = new THREE.Group();
  wingR.position.set(0.05, 0, -0.35);
  const wMeshR = new THREE.Mesh(wingGeo, bodyMat);
  wMeshR.scale.set(1.15, 1.0, 0.24);
  wMeshR.rotation.set(-Math.PI / 2, 0, 0.28);
  wMeshR.position.set(-0.15, 0, -0.72);
  wingR.add(wMeshR);
  root.add(wingR);

  // Uzun ince kuyruk
  const tailPivot = new THREE.Group();
  tailPivot.position.set(-0.95, 0, 0);
  const tail = new THREE.Mesh(new THREE.ConeGeometry(0.11, 1.45, 6), darkMat);
  tail.rotation.z = Math.PI / 2;
  tail.position.set(-0.7, 0, 0);
  tailPivot.add(tail);
  root.add(tailPivot);

  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 8), whiteMat);
    eye.position.set(0.72, 0.16, s * 0.3);
    root.add(eye);
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.07, 6, 6), pupilMat);
    pupil.position.set(0.8, 0.19, s * 0.33);
    root.add(pupil);
  }

  return { root, kind: "manta", wingL, wingR, tailPivot };
}

function createTurtleModel(hexColor) {
  const root = new THREE.Group();
  const shellMat = new THREE.MeshStandardMaterial({ color: hexColor, roughness: 0.45 });
  const rimMat = new THREE.MeshStandardMaterial({ color: shadeColor(hexColor, 0.62), roughness: 0.5 });
  const skinMat = new THREE.MeshStandardMaterial({ color: shadeColor(hexColor, 0.82), roughness: 0.4 });
  const pupilMat = new THREE.MeshStandardMaterial({ color: 0x082032, roughness: 0.2 });

  const shell = new THREE.Mesh(new THREE.SphereGeometry(0.92, 14, 10), shellMat);
  shell.scale.set(1.06, 0.58, 0.88);
  shell.position.set(0, 0.1, 0);
  root.add(shell);

  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.86, 0.12, 8, 16), rimMat);
  rim.rotation.x = Math.PI / 2;
  rim.scale.set(1.06, 0.88, 1);
  root.add(rim);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.36, 10, 8), skinMat);
  head.scale.set(1.15, 0.9, 0.95);
  head.position.set(1.08, 0.05, 0);
  root.add(head);

  for (const s of [-1, 1]) {
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.08, 6, 6), pupilMat);
    pupil.position.set(1.3, 0.14, s * 0.22);
    root.add(pupil);
  }

  const flippers = [];
  const flipGeo = new THREE.SphereGeometry(0.36, 8, 8);
  const coords = [[0.48, 1], [0.48, -1], [-0.52, 1], [-0.52, -1]];
  coords.forEach(([fx, s], i) => {
    const fl = new THREE.Mesh(flipGeo, skinMat);
    fl.scale.set(1.35, 0.22, 0.65);
    fl.position.set(fx, -0.08, s * 0.86);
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

    // 2D Overlay canvas (uçan +kabuk metinleri, kilit rozetleri, dokunmatik joystick)
    this.overlay = document.getElementById("uiOverlay");
    if (!this.overlay) {
      this.overlay = document.createElement("canvas");
      this.overlay.className = "ui-overlay";
      canvas.insertAdjacentElement("afterend", this.overlay);
    }
    this.octx = this.overlay.getContext("2d");

    // ---- Three.js WebGLRenderer (DOĞRUDAN RENDER, EffectComposer YOK) ----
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
    this.scene.fog = new THREE.FogExp2(b0.bgBot, 0.008);

    // Kamera (3D yarı üstten / izometrik takip)
    this.camera = new THREE.PerspectiveCamera(44, this.W / Math.max(1, this.H), 1, 420);
    this.camera.position.set(0, 44, 50);
    this.camera.lookAt(0, SWIM_Y * 0.65, 19);

    // Işıklar (Hemisphere + yumuşak Directional)
    this.hemiLight = new THREE.HemisphereLight(0x48cae4, 0x082436, 0.85);
    this.scene.add(this.hemiLight);

    this.dirLight = new THREE.DirectionalLight(0xfff3d6, 1.1);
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
    this._lastViewOffY = null;

    // Paylaşımlı dokular
    this._sandTex = createSandTexture();
    this._currentTex = createCurrentTexture();
    this._shadowTex = createShadowTexture();

    // Sahne bileşenleri
    this._initSeafloor();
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

    // Yardımcı dost 3D model havuzu (helper nesnesi -> model)
    this.helperGroup = new THREE.Group();
    this.scene.add(this.helperGroup);
    this._helperModels = new Map();
  }

  // ---------------- deniz tabanı & dünya sınırı ----------------
  _initSeafloor() {
    const size = this.cfg.settings.worldSize * SCALE * 1.55;
    const geo = new THREE.PlaneGeometry(size, size, 72, 72);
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

    // Taş platform (2 basamak)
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

    // Dış enerji dolum halkası (ST.radius * SCALE)
    const zoneR = ST.radius * SCALE;
    this.stationRing = new THREE.Group();
    this.stationRing.position.y = 0.32;
    const segMat = new THREE.MeshBasicMaterial({ color: accentHex, transparent: true, opacity: 0.42, depthWrite: false });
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

    // 3 renkli geri dönüşüm kutusu (Mavi, Yeşil, Sarı)
    const binSpec = [
      { x: -3.2, z: 0.6, rot: 0.22, col: 0x3b82f6 },
      { x: 0, z: -0.9, rot: 0, col: 0x22c55e },
      { x: 3.2, z: 0.6, rot: -0.22, col: 0xfacc15 }
    ];
    const badgeMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3 });
    for (const b of binSpec) {
      const bin = new THREE.Group();
      bin.position.set(b.x, 1.45, b.z);
      bin.rotation.y = b.rot;

      const body = new THREE.Mesh(
        new THREE.BoxGeometry(2.1, 2.7, 1.7),
        new THREE.MeshStandardMaterial({ color: b.col, roughness: 0.42 })
      );
      body.position.y = 1.35;
      bin.add(body);

      const lid = new THREE.Mesh(
        new THREE.BoxGeometry(2.36, 0.45, 1.95),
        new THREE.MeshStandardMaterial({ color: shadeColor(b.col, 0.7), roughness: 0.45 })
      );
      lid.position.y = 2.85;
      bin.add(lid);

      const badge = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.09, 6, 12), badgeMat);
      badge.position.set(0, 1.45, 0.88);
      bin.add(badge);

      g.add(bin);
    }

    // Platform kenar mercanları
    const coralColors = [0xff6b9d, 0xff9f43, 0xf368e0, 0xff7b7b];
    const coralSpots = [[-6.0, 2.2], [6.0, 2.0], [-5.2, -3.4], [5.4, -3.2], [-2.5, 4.8], [2.8, 4.6]];
    coralSpots.forEach(([cx, cz], i) => {
      const cm = new THREE.MeshStandardMaterial({ color: coralColors[i % coralColors.length], roughness: 0.6 });
      const c1 = new THREE.Mesh(new THREE.SphereGeometry(0.75, 10, 8), cm);
      c1.position.set(cx, 1.15, cz);
      g.add(c1);
      const c2 = new THREE.Mesh(new THREE.SphereGeometry(0.5, 8, 8), cm);
      c2.position.set(cx + 0.55, 1.55, cz - 0.3);
      g.add(c2);
    });

    // Üstte dönen 3D parlayan geri dönüşüm amblemi (3 oklu halka)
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
    const count = 80;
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
      emissiveIntensity: 0.25,
      transparent: true,
      opacity: 0.45,
      roughness: 0.15
    });
    this.bubbleMesh = new THREE.InstancedMesh(geo, mat, count);
    this.bubbleMesh.frustumCulled = false;
    this.scene.add(this.bubbleMesh);
  }

  // ---------------- 3D Çöp InstancedMesh havuzları ----------------
  _initTrashInstances() {
    const maxTrash = Math.max(300, this.cfg.settings.maxActiveTrash + 20);
    this._trashMatNormal = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.46,
      metalness: 0.1
    });
    this._trashMatGolden = new THREE.MeshStandardMaterial({
      color: 0xffd166,
      emissive: 0xb45309,
      emissiveIntensity: 0.45,
      roughness: 0.24,
      metalness: 0.55
    });

    this.trashPools = new Map();
    for (const def of this.cfg.trashTypes) {
      const geo = buildTrashGeometry(def.shape, def.color);
      const normal = new THREE.InstancedMesh(geo, this._trashMatNormal, maxTrash);
      normal.frustumCulled = false;
      normal.count = 0;
      this.scene.add(normal);

      const golden = new THREE.InstancedMesh(geo, this._trashMatGolden, 48);
      golden.frustumCulled = false;
      golden.count = 0;
      this.scene.add(golden);

      this.trashPools.set(def.id, { normal, golden, nCount: 0, gCount: 0 });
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

  // ---------------- 3D Oyuncu Balığı + Yön Göstergesi ----------------
  _initPlayer() {
    this.playerModel = createCuteFishModel(0xffb703, 0xff9f1c, 0xfff3d6);
    this.scene.add(this.playerModel.root);

    // Dash sırasında parlayan su halkası
    const dashGeo = new THREE.TorusGeometry(1.55, 0.12, 8, 24);
    const dashMat = new THREE.MeshBasicMaterial({ color: 0x90f1ff, transparent: true, opacity: 0.7 });
    this.dashRing = new THREE.Mesh(dashGeo, dashMat);
    this.dashRing.rotation.y = Math.PI / 2;
    this.dashRing.visible = false;
    this.playerModel.root.add(this.dashRing);

    // 3D Yön göstergesi (dokunmatik / fare basılıyken balığın önünde yay + 3 baloncuk)
    this.dirGroup = new THREE.Group();
    this.dirGroup.visible = false;
    const arcGeo = new THREE.RingGeometry(1.0, 1.18, 16, 1, -0.55, 1.1);
    arcGeo.rotateX(-Math.PI / 2);
    this.dirArc = new THREE.Mesh(arcGeo, new THREE.MeshBasicMaterial({
      color: 0xbefaff, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false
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

  // ---------------- Biyom 3D Dekoru ----------------
  setBiome(b) {
    this.decorBiome = b.id;

    // Arka plan, sis ve deniz tabanı rengi (istenen ışık/renk kuralları)
    this.scene.background = new THREE.Color(b.bgTop);
    this.scene.fog = new THREE.FogExp2(b.bgBot, 0.008);
    this.sandMat.color.set(b.sand);

    // İstasyon vurgu rengi
    this.stationAccentMat.color.set(b.accent);
    this.stationAccentMat.emissive.set(b.accent);
    this.stationRingMat.color.set(b.accent);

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
      const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 });
      const im = new THREE.InstancedMesh(blade, mat, n * 3);
      const d = this._dummy, c = new THREE.Color();
      let idx = 0;
      for (let i = 0; i < n; i++) {
        const [x, z] = pickPos(15);
        const baseY = seafloorY(x, z);
        const h = hMin + rng() * (hMax - hMin);
        c.setHSL((hueMin + rng() * hueRange) / 360, 0.56, 0.42);
        for (let k = 0; k < 3; k++) {
          d.position.set(x + (k - 1) * 0.42, baseY - 0.05, z + ((k % 2) - 0.5) * 0.35);
          d.rotation.set((rng() - 0.5) * 0.25, rng() * TAU, (k - 1) * 0.18);
          d.scale.set(1.0, h * (0.75 + rng() * 0.45), 1.0);
          d.updateMatrix();
          im.setMatrixAt(idx, d.matrix);
          im.setColorAt(idx, c);
          idx++;
        }
      }
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      this.biomeGroup.add(im);
    };

    if (b.decor === "reef") {
      addRocks(22, 0x2d5460);
      addSeagrass(46, 115, 45, 2.2, 4.4);

      // Dallı 3D mercan kümeleri
      const coralGeo = mergeParts([
        { geo: new THREE.CylinderGeometry(0.26, 0.42, 2.4, 7), color: 0xffffff, pos: [0, 1.2, 0] },
        { geo: new THREE.CylinderGeometry(0.2, 0.32, 1.8, 7), color: 0xffe4e6, pos: [0.65, 1.7, 0.2], rot: [0.15, 0, -0.58] },
        { geo: new THREE.CylinderGeometry(0.2, 0.3, 1.7, 7), color: 0xffe4e6, pos: [-0.62, 1.65, -0.22], rot: [-0.18, 0, 0.55] },
        { geo: new THREE.SphereGeometry(0.32, 8, 6), color: 0xffffff, pos: [0, 2.45, 0] },
        { geo: new THREE.SphereGeometry(0.26, 8, 6), color: 0xffffff, pos: [1.1, 2.4, 0.35] },
        { geo: new THREE.SphereGeometry(0.26, 8, 6), color: 0xffffff, pos: [-1.05, 2.35, -0.35] }
      ]);
      const coralMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.52 });
      const corals = new THREE.InstancedMesh(coralGeo, coralMat, 60);
      const d = this._dummy, c = new THREE.Color();
      const coralPalette = [0xff5d8f, 0xff7b54, 0xf72585, 0xff9f1c, 0xc77dff, 0xff6b6b];
      for (let i = 0; i < 60; i++) {
        const [x, z] = pickPos(16);
        const s = 0.9 + rng() * 1.15;
        d.position.set(x, seafloorY(x, z) - 0.05, z);
        d.rotation.set(0, rng() * TAU, 0);
        d.scale.set(s, s, s);
        d.updateMatrix();
        corals.setMatrixAt(i, d.matrix);
        c.setHex(coralPalette[Math.floor(rng() * coralPalette.length)]);
        corals.setColorAt(i, c);
      }
      corals.instanceMatrix.needsUpdate = true;
      corals.instanceColor.needsUpdate = true;
      this.biomeGroup.add(corals);

      // Denizyıldızları
      const starParts = [];
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * TAU;
        starParts.push({
          geo: new THREE.ConeGeometry(0.28, 1.1, 5),
          color: 0xff7f50,
          pos: [Math.cos(a) * 0.45, 0.14, Math.sin(a) * 0.45],
          rot: [0, -a, -Math.PI / 2]
        });
      }
      const starGeo = mergeParts(starParts);
      const starMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.65 });
      const stars = new THREE.InstancedMesh(starGeo, starMat, 20);
      for (let i = 0; i < 20; i++) {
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
      addSeagrass(36, 105, 45, 2.5, 5.2);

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
      const kelpMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.68 });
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
      addSeagrass(18, 110, 40, 2.0, 3.8);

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
        emissiveIntensity: 0.55,
        roughness: 0.25,
        metalness: 0.2
      });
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
          color: col, emissive: col, emissiveIntensity: 0.5, transparent: true, opacity: 0.62, roughness: 0.2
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

  /** Ekran (clientX, clientY) koordinatını yüzme düzlemindeki oyun (x, y) koordinatına çevirir. */
  screenToWorld(clientX, clientY) {
    this._ndc.set((clientX / this.W) * 2 - 1, -(clientY / this.H) * 2 + 1);
    this._raycaster.setFromCamera(this._ndc, this.camera);
    if (this._raycaster.ray.intersectPlane(this._swimPlane, this._hitPt)) {
      return { x: this._hitPt.x / SCALE, y: this._hitPt.z / SCALE };
    }
    return null;
  }

  /** Dünya animasyonları (dt tabanlı → FPS'den bağımsız). */
  tick(dt) {
    this._time += dt;
    // Ortam baloncukları yukarı süzülür
    for (const b of this.bubbles) {
      b.y += b.speed * dt;
      if (b.y > 14) b.y = 0.3;
    }
    // Akıntı şeritleri akar
    for (const mat of this._currentMats) {
      mat.map.offset.x -= dt * 1.45;
    }
  }

  // ---------------- ana 3D + 2D overlay çizimi ----------------
  render(f) {
    const v = f.view, b = f.biome, t = f.time;
    if (this.decorBiome !== b.id) this.setBiome(b);

    // 1. Kamera güncellemesi (yumuşak 3D yarı üstten / izometrik takip + dash/akıntı zoom-out)
    const aspect = this.W / Math.max(1, this.H);
    const portraitBoost = aspect < 1 ? Math.min(1.42, Math.pow(1 / aspect, 0.4)) : 1.0;
    const zoomScale = portraitBoost / Math.max(0.55, v.zoom || 1);

    const camTargetX = v.camX * SCALE;
    const camTargetZ = v.camY * SCALE;
    this.camera.position.set(camTargetX, 44 * zoomScale, camTargetZ + 30 * zoomScale);
    this.camera.lookAt(camTargetX, SWIM_Y * 0.65, camTargetZ);

    // Üst/alt HUD arasındaki boşluğu ortala (setViewOffset)
    const offY = Math.round(this.H * 0.5 - (v.cy || this.H * 0.5));
    if (this._lastViewOffY !== offY) {
      this._lastViewOffY = offY;
      if (Math.abs(offY) > 1) this.camera.setViewOffset(this.W, this.H, 0, offY, this.W, this.H);
      else this.camera.clearViewOffset();
    }
    this.camera.updateMatrixWorld();

    // 2. İstasyon animasyonları
    this.stationRing.rotation.y = t * 0.25;
    this.recycleEmblem.rotation.y = t * 0.85;
    this.recycleEmblem.position.y = 7.2 + Math.sin(t * 2.0) * 0.45;

    // 3. Biyom sallanma & süzülme animasyonları
    for (const s of this._swayItems) {
      s.obj.rotation.z = s.baseZ + Math.sin(t * 1.45 + s.ph) * s.amp;
    }
    for (const fl of this._floatItems) {
      fl.obj.position.y = fl.baseY + Math.sin(t * 1.2 + fl.ph) * fl.amp;
      fl.obj.rotation.y += 0.008 * fl.rotSpeed;
    }

    // 4. Ortam baloncukları InstancedMesh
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

    // 5. Oyuncu balığı + dash halkası + yön göstergesi
    const p = f.player;
    const pr3 = f.playerRadius * SCALE;
    const px3 = p.x * SCALE, pz3 = p.y * SCALE;
    const bobP = Math.sin(t * 3.2) * 0.22;
    const pm = this.playerModel;
    pm.root.position.set(px3, SWIM_Y + bobP, pz3);
    pm.root.rotation.y = -p.angle;
    pm.root.scale.setScalar(pr3);

    // Kuyruk ve yan yüzgeç sallanması
    const wag = Math.sin(p.tailPhase);
    pm.tailPivot.rotation.y = wag * 0.52;
    pm.finL.rotation.y = 0.25 + wag * 0.28;
    pm.finR.rotation.y = -0.25 - wag * 0.28;
    pm.finL.rotation.z = Math.sin(p.tailPhase * 0.7) * 0.2;
    pm.finR.rotation.z = -Math.sin(p.tailPhase * 0.7) * 0.2;

    if (p.dashTimer > 0) {
      this.dashRing.visible = true;
      const pulse = 1 + Math.sin(t * 28) * 0.12;
      this.dashRing.scale.setScalar(pulse);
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

    // 6. Gölge sayacı (oyuncu + dostlar + yakın çöpler)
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

    // 7. Yardımcı dostlar (model havuzunu senkronize et)
    const activeHelpers = new Set(f.helpers);
    for (const [h, model] of this._helperModels) {
      if (!activeHelpers.has(h)) {
        this.helperGroup.remove(model.root);
        this._disposeObject(model.root);
        this._helperModels.delete(h);
      }
    }
    for (const h of f.helpers) {
      let m = this._helperModels.get(h);
      if (!m) {
        if (h.def.sprite === "crab") m = createCrabModel(h.def.color);
        else if (h.def.sprite === "manta") m = createMantaModel(h.def.color);
        else if (h.def.sprite === "turtle") m = createTurtleModel(h.def.color);
        else m = createCuteFishModel(h.def.color, shadeColor(h.def.color, 0.78), null);
        this.helperGroup.add(m.root);
        this._helperModels.set(h, m);
      }
      const hx3 = h.x * SCALE, hz3 = h.y * SCALE, hr3 = h.def.radius * SCALE;
      m.root.position.set(hx3, SWIM_Y + Math.sin(h.phase * 0.5) * 0.25, hz3);
      m.root.rotation.y = -h.angle;
      m.root.scale.setScalar(hr3 * 1.08);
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

    // 8. 280+ Çöp InstancedMesh güncellemesi
    for (const pool of this.trashPools.values()) { pool.nCount = 0; pool.gCount = 0; }
    const cullDistSq = (115 * zoomScale) ** 2;

    for (let i = 0; i < f.trashes.length; i++) {
      const tr = f.trashes[i];
      const pool = this.trashPools.get(tr.def.id);
      if (!pool) continue;

      const tx3 = tr.x * SCALE, tz3 = tr.y * SCALE;
      const dx = tx3 - camTargetX, dz = tz3 - camTargetZ;
      if (dx * dx + dz * dz > cullDistSq) continue;

      const r3 = tr.def.radius * SCALE * (tr.def.tier === 1 ? 1.18 : 1.05);
      const ty3 = SWIM_Y - 0.35 + Math.sin(t * 2.2 + tr.bob) * 0.34;
      d.position.set(tx3, ty3, tz3);
      d.rotation.set(Math.sin(t * 1.3 + tr.bob) * 0.16, tr.rot + t * (tr.golden ? 0.9 : 0.22), Math.cos(t * 1.1 + tr.bob) * 0.14);
      d.scale.setScalar(r3);
      d.updateMatrix();

      if (tr.golden && pool.gCount < 48) {
        pool.golden.setMatrixAt(pool.gCount++, d.matrix);
      } else if (pool.nCount < pool.normal.instanceMatrix.count) {
        pool.normal.setMatrixAt(pool.nCount++, d.matrix);
      }
      if (tr.def.tier >= 2 || shIdx < 220) pushShadow(tx3, tz3, r3 * 0.95);
    }

    for (const pool of this.trashPools.values()) {
      pool.normal.count = pool.nCount;
      pool.normal.instanceMatrix.needsUpdate = true;
      pool.golden.count = pool.gCount;
      pool.golden.instanceMatrix.needsUpdate = true;
    }

    // Gölgeleri commit et
    this.shadowMesh.count = shIdx;
    this.shadowMesh.instanceMatrix.needsUpdate = true;

    // 9. Parçacıklar InstancedMesh
    let pCount = 0;
    for (let i = 0; i < f.particles.length && pCount < this._maxParticles; i++) {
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
    this.particleMesh.instanceMatrix.needsUpdate = true;
    if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;

    // 10. DOĞRUDAN WebGL RENDER (iOS Safari güvenli: composer / bloom YOK)
    this.renderer.render(this.scene, this.camera);

    // 11. 2D Overlay çizimi (uçan +kabuk, 🔒T rozetleri, dokunmatik joystick)
    this._renderOverlay(f, camTargetX, camTargetZ, cullDistSq);
  }

  _project(x3, y3, z3) {
    this._vec3.set(x3, y3, z3).project(this.camera);
    if (this._vec3.z > 1) return null;
    return {
      x: (this._vec3.x * 0.5 + 0.5) * this.W,
      y: (-this._vec3.y * 0.5 + 0.5) * this.H
    };
  }

  _renderOverlay(f, camTargetX, camTargetZ, cullDistSq) {
    const c = this.octx, W = this.W, H = this.H;
    c.setTransform(this.DPR, 0, 0, this.DPR, 0, 0);
    c.clearRect(0, 0, W, H);

    // Kilitli yüksek tier çöp rozetleri (🔒T2..T6)
    const ptier = f.playerTier;
    c.font = "bold 9px sans-serif";
    c.textAlign = "center";
    for (let i = 0; i < f.trashes.length; i++) {
      const tr = f.trashes[i];
      if (tr.def.tier <= ptier) continue;
      const tx3 = tr.x * SCALE, tz3 = tr.y * SCALE;
      const dx = tx3 - camTargetX, dz = tz3 - camTargetZ;
      if (dx * dx + dz * dz > cullDistSq) continue;
      const sc = this._project(tx3, SWIM_Y + tr.def.radius * SCALE * 1.15 + 0.6, tz3);
      if (!sc || sc.x < -30 || sc.x > W + 30 || sc.y < -30 || sc.y > H + 30) continue;
      c.fillStyle = tr.lockFlash > 0 ? "#ff595e" : "rgba(0, 14, 24, 0.65)";
      c.beginPath();
      c.roundRect(sc.x - 18, sc.y - 12, 36, 15, 6);
      c.fill();
      c.fillStyle = "#ffffff";
      c.fillText("🔒T" + tr.def.tier, sc.x, sc.y - 1);
    }

    // Uçan kazanç yazıları (+1, +2, ✨ +16)
    if (f.floats.length) {
      c.font = "800 13px sans-serif";
      c.textAlign = "center";
      c.lineJoin = "round";
      c.lineWidth = 3;
      c.strokeStyle = "rgba(0, 20, 30, 0.72)";
      for (const fl of f.floats) {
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

    // Dokunmatik kayan joystick
    if (f.touch && f.touch.active) {
      const touch = f.touch, R = f.joyRadius;
      const dx = touch.x - touch.ox, dy = touch.y - touch.oy, d = Math.hypot(dx, dy) || 1, m = Math.min(d, R);
      c.fillStyle = "rgba(190, 250, 255, 0.08)";
      c.strokeStyle = "rgba(190, 250, 255, 0.42)";
      c.lineWidth = 2;
      c.beginPath(); c.arc(touch.ox, touch.oy, R, 0, TAU); c.fill(); c.stroke();
      c.fillStyle = "rgba(190, 250, 255, 0.48)";
      c.strokeStyle = "rgba(255, 255, 255, 0.8)";
      c.beginPath(); c.arc(touch.ox + (dx / d) * m, touch.oy + (dy / d) * m, 22, 0, TAU); c.fill(); c.stroke();
    }
  }
}

export { Renderer };
