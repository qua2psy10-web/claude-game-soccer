// スタジアム・ピッチ・選手モデル・ボールの3D表現
import * as THREE from 'three';
import { F } from './data.js';

export function createRenderer(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  return renderer;
}

function canvasTex(w, h, draw, opts = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (opts.repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...opts.repeat); }
  return t;
}

function pitchTexture(renderer) {
  const PX = 18, M = 4;
  const W = (F.L + M * 2) * PX, H = (F.W + M * 2) * PX;
  const tex = canvasTex(W, H, (g) => {
    const X = x => (x + F.HL + M) * PX, Y = z => (z + F.HW + M) * PX;
    g.fillStyle = '#3c8a36'; g.fillRect(0, 0, W, H);
    const band = F.L / 18;
    for (let i = -2; i < 20; i++) {
      g.fillStyle = i % 2 ? '#3f9038' : '#4ca244';
      g.fillRect(X(-F.HL + i * band), 0, band * PX + 1, H);
    }
    // 芝のムラ
    for (let i = 0; i < 9000; i++) {
      g.fillStyle = `rgba(${Math.random() < 0.5 ? '20,60,20' : '120,180,90'},${Math.random() * 0.06})`;
      g.fillRect(Math.random() * W, Math.random() * H, 2 + Math.random() * 10, 2 + Math.random() * 10);
    }
    g.strokeStyle = 'rgba(255,255,255,0.93)'; g.lineWidth = 0.12 * PX + 0.6; g.fillStyle = 'rgba(255,255,255,0.93)';
    const rect = (x0, z0, x1, z1) => g.strokeRect(X(x0), Y(z0), (x1 - x0) * PX, (z1 - z0) * PX);
    rect(-F.HL, -F.HW, F.HL, F.HW);
    g.beginPath(); g.moveTo(X(0), Y(-F.HW)); g.lineTo(X(0), Y(F.HW)); g.stroke();
    g.beginPath(); g.arc(X(0), Y(0), F.circle * PX, 0, Math.PI * 2); g.stroke();
    const dot = (x, z, r = 0.2) => { g.beginPath(); g.arc(X(x), Y(z), r * PX, 0, Math.PI * 2); g.fill(); };
    dot(0, 0, 0.25);
    for (const s of [-1, 1]) {
      const gx = s * F.HL;
      rect(Math.min(gx, gx - s * F.boxD), -F.boxHW, Math.max(gx, gx - s * F.boxD), F.boxHW);
      rect(Math.min(gx, gx - s * F.sixD), -F.sixHW, Math.max(gx, gx - s * F.sixD), F.sixHW);
      const sx = gx - s * F.spot;
      dot(sx, 0);
      // ペナルティアーク
      const a = Math.acos((F.boxD - F.spot) / F.circle);
      g.beginPath();
      if (s > 0) g.arc(X(sx), Y(0), F.circle * PX, Math.PI - a, Math.PI + a);
      else g.arc(X(sx), Y(0), F.circle * PX, -a, a);
      g.stroke();
      for (const t of [-1, 1]) {
        g.beginPath();
        const cx = X(gx), cy = Y(t * F.HW);
        const st = s > 0 ? (t > 0 ? Math.PI : Math.PI / 2) : (t > 0 ? Math.PI * 1.5 : 0);
        g.arc(cx, cy, 1 * PX, st, st + Math.PI / 2); g.stroke();
      }
    }
  });
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return { tex, w: F.L + M * 2, h: F.W + M * 2 };
}

function crowdTexture(colors) {
  return canvasTex(512, 256, (g, w, h) => {
    g.fillStyle = '#1b2030'; g.fillRect(0, 0, w, h);
    const rows = 16, rh = h / rows;
    for (let r = 0; r < rows; r++) {
      g.fillStyle = r % 2 ? '#262c40' : '#20263a';
      g.fillRect(0, r * rh, w, rh);
      for (let x = 2; x < w; x += 6 + Math.random() * 3) {
        if (Math.random() < 0.12) continue;
        const c = Math.random() < 0.55 ? colors[Math.floor(Math.random() * colors.length)] :
          `hsl(${Math.random() * 360},${20 + Math.random() * 40}%,${30 + Math.random() * 40}%)`;
        g.fillStyle = c; g.fillRect(x, r * rh + rh * 0.45, 5, rh * 0.5);
        g.fillStyle = ['#f1c9a5', '#c68642', '#e0ac69', '#8d5524'][Math.floor(Math.random() * 4)];
        g.beginPath(); g.arc(x + 2.5, r * rh + rh * 0.32, 2.2, 0, Math.PI * 2); g.fill();
      }
    }
  }, { repeat: [6, 2] });
}

function adTexture() {
  const ads = [['ARC ENGINEERING', '#0b3d91', '#ffffff'], ['MIRAI BANK', '#ffffff', '#c2185b'], ['SORA AIRLINES', '#00a3e0', '#ffffff'],
    ['GREEN FIELD WATER', '#1b5e20', '#e8f5e9'], ['TSUKUBA TECH', '#111111', '#ffd23f'], ['HIKARI ELECTRIC', '#ff6f00', '#ffffff']];
  return canvasTex(2048, 64, (g, w, h) => {
    const seg = w / ads.length;
    ads.forEach(([t, bg, fg], i) => {
      g.fillStyle = bg; g.fillRect(i * seg, 0, seg, h);
      g.fillStyle = fg; g.font = 'bold 38px Helvetica, Arial, sans-serif';
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(t, i * seg + seg / 2, h / 2 + 2);
    });
  }, { repeat: [3, 1] });
}

function netTexture() {
  return canvasTex(128, 128, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.strokeStyle = 'rgba(255,255,255,0.85)'; g.lineWidth = 2.2;
    for (let i = 0; i <= 8; i++) {
      g.beginPath(); g.moveTo(i * 16, 0); g.lineTo(i * 16, h); g.stroke();
      g.beginPath(); g.moveTo(0, i * 16); g.lineTo(w, i * 16); g.stroke();
    }
  }, { repeat: [1, 1] });
}

function makeGoal(s) {
  const grp = new THREE.Group();
  const white = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 });
  const r = 0.06;
  const postG = new THREE.CylinderGeometry(r, r, F.goalH, 10);
  for (const t of [-1, 1]) {
    const p = new THREE.Mesh(postG, white);
    p.position.set(s * (F.HL + r), F.goalH / 2, t * F.goalHW); p.castShadow = true; grp.add(p);
  }
  const bar = new THREE.Mesh(new THREE.CylinderGeometry(r, r, F.goalHW * 2 + r * 2, 10), white);
  bar.rotation.x = Math.PI / 2; bar.position.set(s * (F.HL + r), F.goalH, 0); bar.castShadow = true; grp.add(bar);

  const nt = netTexture();
  const mk = (w, h, rx, ry) => { const t = nt.clone(); t.needsUpdate = true; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry); return new THREE.MeshBasicMaterial({ map: t, transparent: true, side: THREE.DoubleSide, depthWrite: false, opacity: 0.8 }); };
  const D = F.goalDepth, W2 = F.goalHW * 2, H = F.goalH;
  // 奥の面（下が深く上が浅い）
  const backH = Math.hypot(H, D * 0.45);
  const back = new THREE.Mesh(new THREE.PlaneGeometry(W2, backH), mk(W2, backH, W2 / 0.9, backH / 0.9));
  back.position.set(s * (F.HL + D * 0.775), H / 2, 0);
  back.rotation.y = Math.PI / 2;
  back.rotateX(-s * Math.atan2(D * 0.45, H));
  grp.add(back);
  const top = new THREE.Mesh(new THREE.PlaneGeometry(D * 0.55, W2), mk(D, W2, D / 0.9, W2 / 0.9));
  top.rotation.x = -Math.PI / 2; top.position.set(s * (F.HL + D * 0.275), H, 0); grp.add(top);
  for (const t of [-1, 1]) {
    const shape = new THREE.Shape();
    shape.moveTo(0, 0); shape.lineTo(D, 0); shape.lineTo(D * 0.55, H); shape.lineTo(0, H); shape.lineTo(0, 0);
    const sg = new THREE.ShapeGeometry(shape);
    const uv = sg.attributes.uv; const pos = sg.attributes.position;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, pos.getX(i) / 0.9, pos.getY(i) / 0.9);
    const side = new THREE.Mesh(sg, mk(1, 1, 1, 1));
    side.material.map.repeat.set(1, 1);
    side.position.set(s * F.HL, 0, t * F.goalHW);
    if (s < 0) side.scale.x = -1;
    grp.add(side);
  }
  return grp;
}

export function buildStadium(scene, renderer) {
  scene.background = new THREE.Color(0x0a1326);
  scene.fog = new THREE.Fog(0x0a1326, 140, 260);

  const hemi = new THREE.HemisphereLight(0xbfd6ff, 0x2a4a22, 1.1); scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff4e0, 2.6);
  sun.position.set(-30, 70, 40);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera; sc.left = -62; sc.right = 62; sc.top = 45; sc.bottom = -45; sc.near = 10; sc.far = 180;
  sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.02;
  scene.add(sun);
  const fill = new THREE.DirectionalLight(0xcfe0ff, 0.7); fill.position.set(40, 50, -50); scene.add(fill);

  const { tex, w, h } = pitchTexture(renderer);
  const pitch = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshLambertMaterial({ map: tex }));
  pitch.rotation.x = -Math.PI / 2; pitch.receiveShadow = true; scene.add(pitch);
  const surround = new THREE.Mesh(new THREE.PlaneGeometry(170, 120), new THREE.MeshLambertMaterial({ color: 0x2f6b2b }));
  surround.rotation.x = -Math.PI / 2; surround.position.y = -0.02; surround.receiveShadow = true; scene.add(surround);

  scene.add(makeGoal(1)); scene.add(makeGoal(-1));

  // 広告ボード
  const adMat = new THREE.MeshBasicMaterial({ map: adTexture() });
  const boardG = new THREE.BoxGeometry(1, 0.9, 0.12);
  const boards = [
    [0, F.HW + 4, 118, 0], [0, -(F.HW + 4), 118, Math.PI],
    [F.HL + 5, -22, 36, -Math.PI / 2], [F.HL + 5, 22, 36, -Math.PI / 2],
    [-(F.HL + 5), -22, 36, Math.PI / 2], [-(F.HL + 5), 22, 36, Math.PI / 2],
  ];
  for (const [x, z, len, ry] of boards) {
    const m = new THREE.Mesh(boardG, adMat);
    m.scale.x = len; m.position.set(x, 0.45, z); m.rotation.y = ry; scene.add(m);
  }

  // 観客席
  const crowd = crowdTexture(['#1c3f94', '#ffd23f', '#d7263d', '#ffffff']);
  const standMat = new THREE.MeshLambertMaterial({ map: crowd });
  const concrete = new THREE.MeshLambertMaterial({ color: 0x3a4152 });
  const stand = (len, depth, rise) => {
    const g = new THREE.Group();
    const slope = Math.hypot(depth, rise);
    const p = new THREE.Mesh(new THREE.PlaneGeometry(len, slope), standMat);
    p.rotation.x = -Math.PI / 2 + Math.atan2(rise, depth);
    p.position.set(0, rise / 2 + 1.2, -depth / 2);
    g.add(p);
    const wall = new THREE.Mesh(new THREE.BoxGeometry(len, 1.2, 0.5), concrete); wall.position.set(0, 0.6, 0.2); g.add(wall);
    const back = new THREE.Mesh(new THREE.BoxGeometry(len, rise + 6, 1), concrete); back.position.set(0, (rise + 6) / 2, -depth - 0.5); g.add(back);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(len + 2, 0.6, depth * 0.75), new THREE.MeshLambertMaterial({ color: 0x20263a }));
    roof.position.set(0, rise + 6, -depth * 0.62); g.add(roof);
    return g;
  };
  const s1 = stand(124, 26, 16); s1.position.set(0, 0, -(F.HW + 7)); scene.add(s1);
  // カメラ側のスタンドは中継映像に映らないので置かない
  const s3 = stand(80, 22, 13); s3.position.set(F.HL + 9, 0, 0); s3.rotation.y = -Math.PI / 2; scene.add(s3);
  const s4 = stand(80, 22, 13); s4.position.set(-(F.HL + 9), 0, 0); s4.rotation.y = Math.PI / 2; scene.add(s4);

  // 照明塔
  const towerMat = new THREE.MeshLambertMaterial({ color: 0x555d70 });
  const lampMat = new THREE.MeshBasicMaterial({ color: 0xfffbe8 });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const t = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 1, 46, 8), towerMat); pole.position.y = 23; t.add(pole);
    const panel = new THREE.Mesh(new THREE.BoxGeometry(9, 5, 0.6), lampMat); panel.position.y = 47; t.add(panel);
    t.position.set(sx * (F.HL + 22), 0, sz * (F.HW + 28));
    t.lookAt(0, 0, 0); t.rotation.x = 0;
    scene.add(t);
  }

  // ベンチ
  const benchMat = new THREE.MeshLambertMaterial({ color: 0x8899aa, transparent: true, opacity: 0.7 });
  for (const sx of [-1, 1]) {
    const b = new THREE.Mesh(new THREE.BoxGeometry(8, 2, 1.6), benchMat);
    b.position.set(sx * 12, 1, F.HW + 5.6); scene.add(b);
  }
  return { sun };
}

// ---------- ボール ----------
export function makeBall() {
  const tex = canvasTex(256, 128, (g, w, h) => {
    g.fillStyle = '#f7f7f7'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#1a1a1a';
    const pts = [[0.1, 0.5], [0.35, 0.2], [0.35, 0.8], [0.6, 0.5], [0.85, 0.2], [0.85, 0.8], [0.6, 0.0], [0.6, 1.0], [0.1, 0.0], [0.1, 1.0]];
    for (const [u, v] of pts) {
      g.beginPath();
      for (let i = 0; i < 5; i++) {
        const a = i / 5 * Math.PI * 2 - Math.PI / 2;
        const x = u * w + Math.cos(a) * 15, y = v * h + Math.sin(a) * 15;
        i ? g.lineTo(x, y) : g.moveTo(x, y);
      }
      g.fill();
    }
    g.strokeStyle = '#d33'; g.lineWidth = 3;
    g.beginPath(); g.moveTo(0, h * 0.5); g.lineTo(w, h * 0.5); g.stroke();
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(0.11 * 1.5, 20, 14), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.45 }));
  m.castShadow = true;
  return m;
}

// ---------- 選手モデル ----------
const geo = {};
function g() {
  if (geo.torso) return geo;
  geo.torso = new THREE.CylinderGeometry(0.21, 0.17, 0.56, 12); geo.torso.scale(1, 1, 0.65);
  geo.shorts = new THREE.CylinderGeometry(0.18, 0.19, 0.24, 12); geo.shorts.scale(1, 1, 0.7);
  geo.head = new THREE.SphereGeometry(0.115, 14, 10);
  geo.hair = new THREE.SphereGeometry(0.122, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.5);
  geo.neck = new THREE.CylinderGeometry(0.05, 0.06, 0.1, 8);
  geo.sleeve = new THREE.CylinderGeometry(0.065, 0.06, 0.2, 8); geo.sleeve.translate(0, -0.1, 0);
  geo.arm = new THREE.CylinderGeometry(0.048, 0.04, 0.42, 8); geo.arm.translate(0, -0.21, 0);
  geo.thigh = new THREE.CylinderGeometry(0.08, 0.065, 0.42, 8); geo.thigh.translate(0, -0.21, 0);
  geo.shin = new THREE.CylinderGeometry(0.062, 0.05, 0.4, 8); geo.shin.translate(0, -0.2, 0);
  geo.boot = new THREE.BoxGeometry(0.1, 0.07, 0.24); geo.boot.translate(0, -0.035, 0.05);
  geo.num = new THREE.PlaneGeometry(0.24, 0.24);
  return geo;
}

const matCache = new Map();
function mat(color) {
  if (!matCache.has(color)) matCache.set(color, new THREE.MeshLambertMaterial({ color }));
  return matCache.get(color);
}

function numberTex(num, color, name) {
  return canvasTex(128, 128, (c, w, h) => {
    c.clearRect(0, 0, w, h);
    c.fillStyle = color; c.font = 'bold 84px Helvetica, Arial, sans-serif';
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(String(num), w / 2, h / 2 + 10);
  });
}

export function makePlayerMesh(info, kit, isGK, gkColor) {
  const G = g();
  const shirtC = isGK ? gkColor : kit.shirt;
  const shortsC = isGK ? '#222222' : kit.shorts;
  const socksC = isGK ? gkColor : kit.socks;
  const root = new THREE.Group();
  const body = new THREE.Group(); body.position.y = 0.92; root.add(body);
  const add = (geom, m, parent, x, y, z) => { const o = new THREE.Mesh(geom, m); o.position.set(x, y, z); o.castShadow = true; parent.add(o); return o; };
  const skin = mat(info.skin), shirt = mat(shirtC), shorts = mat(shortsC), socks = mat(socksC), boot = mat('#111111');

  add(G.shorts, shorts, body, 0, 0.02, 0);
  add(G.torso, shirt, body, 0, 0.4, 0);
  add(G.neck, skin, body, 0, 0.72, 0);
  const headY = 0.86;
  add(G.head, skin, body, 0, headY, 0);
  add(G.hair, mat(info.hair), body, 0, headY + 0.012, -0.01);

  const numM = new THREE.MeshBasicMaterial({ map: numberTex(info.num, isGK ? '#ffffff' : kit.num), transparent: true, depthWrite: false });
  const n = new THREE.Mesh(G.num, numM); n.position.set(0, 0.45, -0.122); n.rotation.y = Math.PI; body.add(n);

  const limbs = {};
  for (const [side, sx] of [['L', 1], ['R', -1]]) {
    const sh = new THREE.Group(); sh.position.set(sx * 0.25, 0.64, 0); body.add(sh);
    add(G.sleeve, shirt, sh, 0, 0, 0);
    const fore = isGK ? mat(gkColor) : skin;
    add(G.arm, fore, sh, 0, -0.12, 0);
    const hip = new THREE.Group(); hip.position.set(sx * 0.1, -0.06, 0); body.add(hip);
    add(G.thigh, skin, hip, 0, 0, 0);
    const knee = new THREE.Group(); knee.position.set(0, -0.42, 0); hip.add(knee);
    add(G.shin, socks, knee, 0, 0, 0);
    add(G.boot, boot, knee, 0, -0.4, 0);
    limbs['arm' + side] = sh; limbs['hip' + side] = hip; limbs['knee' + side] = knee;
  }
  return { root, body, ...limbs };
}

// pose: 0走 1キック 2スライディング 3ダイブ左 8ダイブ右 4転倒 5歓喜 6スロー 7ヘディング 9タックル 10キャッチ保持
export function animatePlayer(m, phase, speed, pose, pt) {
  const amp = Math.min(speed / 7, 1);
  const sp = Math.sin(phase), cp = Math.cos(phase);
  m.body.position.y = 0.92 + Math.abs(sp) * 0.05 * amp;
  m.body.rotation.set(amp * 0.16, 0, 0);
  m.body.position.x = 0; m.body.position.z = 0;
  m.hipL.rotation.set(-sp * amp * 0.85, 0, 0);
  m.hipR.rotation.set(sp * amp * 0.85, 0, 0);
  m.kneeL.rotation.x = Math.max(0, cp) * amp * 1.3 + 0.05;
  m.kneeR.rotation.x = Math.max(0, -cp) * amp * 1.3 + 0.05;
  m.armL.rotation.set(sp * amp * 0.9, 0, 0.12);
  m.armR.rotation.set(-sp * amp * 0.9, 0, -0.12);

  if (pose === 1) { // キック
    const t = Math.min(pt / 0.32, 1);
    const sw = t < 0.35 ? (t / 0.35) * 0.9 : 0.9 - ((t - 0.35) / 0.65) * 2.2;
    m.hipR.rotation.x = sw; m.kneeR.rotation.x = t < 0.35 ? 1.2 * t / 0.35 : Math.max(0.1, 1.2 - (t - 0.35) * 3);
    m.hipL.rotation.x = 0.1; m.kneeL.rotation.x = 0.2;
    m.armL.rotation.set(-0.3, 0, 0.9); m.armR.rotation.set(0.4, 0, -0.7);
    m.body.rotation.x = -0.1;
  } else if (pose === 2) { // スライディング
    m.body.rotation.x = -1.05; m.body.position.y = 0.42; m.body.position.z = -0.2;
    m.hipR.rotation.x = -1.35; m.kneeR.rotation.x = 0.1;
    m.hipL.rotation.x = -0.6; m.kneeL.rotation.x = 1.4;
    m.armL.rotation.set(-0.5, 0, 0.9); m.armR.rotation.set(0.3, 0, -1.1);
  } else if (pose === 3 || pose === 8) { // ダイブ
    const s = pose === 8 ? 1 : -1;
    const t = Math.min(pt / 0.35, 1);
    m.body.rotation.z = s * 1.35 * t; m.body.rotation.x = 0;
    m.body.position.y = 0.92 + Math.sin(Math.min(pt / 0.7, 1) * Math.PI) * 0.35 - t * 0.45;
    m.armL.rotation.set(-2.9, 0, 0.2); m.armR.rotation.set(-2.9, 0, -0.2);
    m.hipL.rotation.x = 0.2; m.hipR.rotation.x = -0.2; m.kneeL.rotation.x = 0.4; m.kneeR.rotation.x = 0.3;
  } else if (pose === 4) { // 転倒
    const t = Math.min(pt / 0.3, 1);
    m.body.rotation.x = -1.45 * t; m.body.position.y = 0.92 - 0.72 * t;
    m.armL.rotation.set(-1.2, 0, 0.6); m.armR.rotation.set(-0.8, 0, -0.8);
    m.hipL.rotation.x = -0.5; m.hipR.rotation.x = -0.9; m.kneeL.rotation.x = 1.0; m.kneeR.rotation.x = 0.6;
  } else if (pose === 5) { // 歓喜
    const j = Math.abs(Math.sin(pt * 7));
    m.body.position.y = 0.92 + j * 0.25 * Math.min(1, speed < 2 ? 1 : 0.3);
    m.armL.rotation.set(-2.7 + Math.sin(pt * 9) * 0.2, 0, 0.4); m.armR.rotation.set(-2.7 - Math.sin(pt * 9) * 0.2, 0, -0.4);
  } else if (pose === 6) { // スローイン
    const t = Math.min(pt / 0.4, 1);
    m.armL.rotation.set(-2.9 + t * 1.6, 0, 0.1); m.armR.rotation.set(-2.9 + t * 1.6, 0, -0.1);
    m.body.rotation.x = -0.25 + t * 0.4;
  } else if (pose === 7) { // ヘディング
    m.body.position.y = 0.92 + Math.sin(Math.min(pt / 0.5, 1) * Math.PI) * 0.4;
    m.body.rotation.x = Math.sin(Math.min(pt / 0.5, 1) * Math.PI) * 0.4 - 0.15;
    m.armL.rotation.set(-0.6, 0, 0.9); m.armR.rotation.set(-0.6, 0, -0.9);
    m.kneeL.rotation.x = 0.8; m.kneeR.rotation.x = 0.5;
  } else if (pose === 9) { // スタンディングタックル
    m.body.position.y = 0.78; m.body.rotation.x = 0.1;
    m.hipR.rotation.x = -1.1; m.kneeR.rotation.x = 0.15; m.hipL.rotation.x = 0.4; m.kneeL.rotation.x = 0.9;
    m.armL.rotation.set(-0.2, 0, 0.7); m.armR.rotation.set(0.2, 0, -0.7);
  } else if (pose === 10) { // ボール保持（GK）
    m.armL.rotation.set(-1.3, 0, -0.25); m.armR.rotation.set(-1.3, 0, 0.25);
  }
}
