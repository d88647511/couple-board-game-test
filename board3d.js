// ============================================================
// board3d.js — 3D 棋盤層（2026-12-04，整款 3D 化）
// 設計原則：3D 只是 DOM 的「鏡子」，不動任何遊戲邏輯。
//   格子：讀 .space 的位置／類別／名字（正式版 buildBoard 建的）
//   人偶：每幀讀 #pieceN 的 style.left/top（DOM 走路動畫自己滑過去，3D 跟著走）
//   骰子：監聽 #dice 的 data-face ＋ rolling class
//   神格／試煉／勝利：監聽對應 overlay 的 show class
//   WebGL 不可用或載入失敗 → 保持 2D，不報錯、不擋遊戲
// Three.js 走本地 vendor/three.module.js（importmap），不用 CDN、不用 addons。
// ============================================================
import * as THREE from 'three';

const TEAM_COLORS = [0xff5a6e, 0x5b8dd9, 0x58b368, 0xf2c14e, 0x9b7ede];
const QUALITY_KEY = 'cbgt_3d_quality';

export function webglAvailable(){
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch (e) { return false; }
}

function boardPointToWorld(bx, by){
  return { x: (bx - 1200) / 100, z: (by - 825) / 100 };
}

function roundRect(g, x, y, w, h, r){
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

// D17 格子標籤：數字金邊小牌 + 深莓紅名字 + 柔和白暈
function labelTexture(num, name, gold){
  const c = document.createElement('canvas'); c.width = 256; c.height = 112;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 256, 112);
  g.fillStyle = 'rgba(255,252,240,.92)';
  g.strokeStyle = gold ? '#c9963a' : '#d8a0b8'; g.lineWidth = 3;
  roundRect(g, 96, 2, 64, 30, 15); g.fill(); g.stroke();
  g.fillStyle = gold ? '#8a6a1a' : '#6d3a4e';
  g.font = 'bold 20px "PingFang TC","Microsoft JhengHei",sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(String(num), 128, 18);
  g.font = 'bold 26px "PingFang TC","Microsoft JhengHei",sans-serif';
  g.shadowColor = 'rgba(255,255,255,.9)'; g.shadowBlur = 8;
  g.fillStyle = '#6d3a4e';
  g.fillText(name, 128, 68);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

function glowTexture(){
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 4, 64, 64, 62);
  grad.addColorStop(0, 'rgba(255,214,90,.95)');
  grad.addColorStop(0.45, 'rgba(255,190,60,.45)');
  grad.addColorStop(1, 'rgba(255,190,60,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

function pipTexture(n){
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#fffdf8'; g.fillRect(0, 0, 128, 128);
  g.strokeStyle = '#f2b8cc'; g.lineWidth = 6; g.strokeRect(4, 4, 120, 120);
  const pts = { 1: [[64, 64]], 2: [[38, 38], [90, 90]], 3: [[36, 36], [64, 64], [92, 92]],
    4: [[38, 38], [90, 38], [38, 90], [90, 90]],
    5: [[36, 36], [92, 36], [64, 64], [36, 92], [92, 92]],
    6: [[38, 32], [90, 32], [38, 64], [90, 64], [38, 96], [90, 96]] }[n];
  g.fillStyle = '#d84c8d';
  pts.forEach(([x, y]) => { g.beginPath(); g.arc(x, y, 12, 0, Math.PI * 2); g.fill(); });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

function fallbackBoardTexture(){
  const c = document.createElement('canvas'); c.width = 1024; c.height = 560;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 560);
  grad.addColorStop(0, '#fdeef3'); grad.addColorStop(1, '#f6e3c8');
  g.fillStyle = grad; g.fillRect(0, 0, 1024, 560);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

function detectAutoQuality(){
  try {
    const coarse = window.matchMedia && window.matchMedia('(pointer:coarse)').matches;
    const cores = navigator.hardwareConcurrency || 4;
    const mem = navigator.deviceMemory || 4;
    if (coarse || cores <= 4 || mem <= 4) return 'low';
    if (cores >= 8 && mem >= 8) return 'high';
    return 'medium';
  } catch (e) { return 'medium'; }
}

let S = null;

export function init3D(){
  if (S) return S;
  const container = document.getElementById('board3d');
  const viewport = document.getElementById('boardViewport');
  if (!container || !viewport) return { ok: false, reason: 'no-container' };
  if (!webglAvailable()) return { ok: false, reason: 'no-webgl' };

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    if (!renderer.getContext()) throw new Error('no-context');
  } catch (e) {
    return { ok: false, reason: 'renderer-failed' };
  }
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xfdf3f6);
  scene.fog = new THREE.Fog(0xfdf3f6, 34, 62);
  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 120);

  scene.add(new THREE.HemisphereLight(0xfff0f5, 0xe8dcc8, 0.95));
  const sun = new THREE.DirectionalLight(0xfff2d8, 1.7);
  sun.position.set(7, 13, 5); sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.left = -15; sun.shadow.camera.right = 15;
  sun.shadow.camera.top = 15; sun.shadow.camera.bottom = -15;
  sun.shadow.camera.far = 40; sun.shadow.bias = -0.0006;
  scene.add(sun);

  // ---- 棋盤：正式版同一張水彩圖當貼圖（光影已烘焙在圖裡） ----
  let boardTex;
  try {
    if (typeof BOARD_IMG_DATA_URI === 'string' && BOARD_IMG_DATA_URI.startsWith('data:image')) {
      const img = new Image();
      boardTex = new THREE.Texture(img);
      img.onload = () => { boardTex.needsUpdate = true; };
      img.src = BOARD_IMG_DATA_URI;
      boardTex.colorSpace = THREE.SRGBColorSpace;
    } else boardTex = fallbackBoardTexture();
  } catch (e) { boardTex = fallbackBoardTexture(); }
  boardTex.anisotropy = renderer.capabilities.getMaxAnisotropy();

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(34, 22),
    new THREE.MeshStandardMaterial({ color: 0xf3e2d3, roughness: 1 }));
  ground.rotation.x = -Math.PI / 2; ground.position.y = -0.14; ground.receiveShadow = true;
  scene.add(ground);
  const board = new THREE.Mesh(
    new THREE.PlaneGeometry(24, 13.19),
    new THREE.MeshStandardMaterial({ map: boardTex, roughness: 0.92, metalness: 0 }));
  board.rotation.x = -Math.PI / 2; board.position.y = -0.05; board.receiveShadow = true;
  scene.add(board);

  // ---- 格子：讀 DOM .space（buildBoard 建的） ----
  const glowTex = glowTexture();
  const tileGeo = new THREE.SphereGeometry(0.88, 28, 18);
  const tileMats = {
    cream: new THREE.MeshStandardMaterial({ color: 0xf7ead0, roughness: 0.85 }),
    memory: new THREE.MeshStandardMaterial({ color: 0xf3dde6, roughness: 0.85 }),
    god: new THREE.MeshStandardMaterial({ color: 0xffd24d, roughness: 0.22, metalness: 0.9, emissive: 0x664400, emissiveIntensity: 0.35 }),
    trial: new THREE.MeshStandardMaterial({ color: 0x3a4356, roughness: 0.5, metalness: 0.35 }),
    event: new THREE.MeshStandardMaterial({ color: 0xe9defc, roughness: 0.85 }),
    gift: new THREE.MeshStandardMaterial({ color: 0xffe9a8, roughness: 0.8 }),
    love: new THREE.MeshStandardMaterial({ color: 0xffc9de, roughness: 0.85 }),
    fun: new THREE.MeshStandardMaterial({ color: 0xffd9c2, roughness: 0.85 }),
    start: new THREE.MeshStandardMaterial({ color: 0xff9ecf, roughness: 0.7 }),
    goal: new THREE.MeshStandardMaterial({ color: 0xff5fa8, roughness: 0.6, emissive: 0x881144, emissiveIntensity: 0.25 }),
  };
  const tiles = [];       // {mesh, type, index, world:{x,z}}
  const godGlows = [];
  const spaceEls = Array.from(document.querySelectorAll('.space'));
  spaceEls.forEach((el) => {
    const idx = parseInt(el.dataset.index || '0', 10);
    const left = parseFloat(el.style.left) || 0;
    const top = parseFloat(el.style.top) || 0;
    const w = parseFloat(el.style.width) || 180;
    const h = parseFloat(el.style.height) || 130;
    const cx = left + w / 2, cy = top + h / 2;
    const rot = parseFloat((el.style.getPropertyValue('--tile-rot') || '0').replace('deg', '')) || 0;
    const cls = el.className;
    const type = cls.includes('god') ? 'god' : cls.includes('trial') ? 'trial'
      : cls.includes('event') ? 'event' : cls.includes('gift') ? 'gift'
      : cls.includes('love') ? 'love' : cls.includes('fun') ? 'fun'
      : cls.includes('memory') ? 'memory' : cls.includes('start') ? 'start'
      : cls.includes('goal') ? 'goal' : 'cream';
    const nameEl = el.querySelector('.space-name');
    const name = nameEl ? nameEl.textContent.replace(/\s+/g, ' ').trim() : '';
    const world = boardPointToWorld(cx, cy);
    const big = (idx === 0 || idx === 30);
    const m = new THREE.Mesh(tileGeo, tileMats[type] || tileMats.cream);
    m.scale.set(big ? 1.35 : 1.06, 0.26, big ? 1.05 : 0.78);
    m.position.set(world.x, 0.02, world.z);
    m.rotation.y = -rot * Math.PI / 180;
    m.receiveShadow = true;
    scene.add(m);
    tiles[idx] = { mesh: m, type, index: idx, world };
    if (idx > 0 && idx < 30) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({
        map: labelTexture(idx, name, type === 'god'), transparent: true, depthWrite: false }));
      sp.scale.set(1.9, 0.83, 1); sp.position.set(world.x, 0.62, world.z);
      scene.add(sp);
    }
    if (type === 'god') {
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glowTex, transparent: true, opacity: 0.5,
        blending: THREE.AdditiveBlending, depthWrite: false }));
      glow.scale.set(2.6, 2.6, 1); glow.position.set(world.x, 0.35, world.z);
      scene.add(glow); godGlows.push(glow);
    }
  });
  // LOVE 終點愛心牌
  if (tiles[30]) {
    const heart = new THREE.Sprite(new THREE.SpriteMaterial({
      map: labelTexture('♥', 'LOVE 終點', true), transparent: true, depthWrite: false }));
    heart.scale.set(2.4, 1.05, 1);
    heart.position.set(tiles[30].world.x, 0.9, tiles[30].world.z);
    scene.add(heart);
  }

  // ---- 人偶：五隊夫妻（男藍＋女粉），隊伍色底盤＋當前隊金圈 ----
  function makeFigure(shirt){
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.42, 6, 12),
      new THREE.MeshStandardMaterial({ color: shirt, roughness: 0.6 }));
    body.position.y = 0.48; body.castShadow = true; g.add(body);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.19, 18, 14),
      new THREE.MeshStandardMaterial({ color: 0xffd9b8, roughness: 0.55 }));
    head.position.y = 0.92; head.castShadow = true; g.add(head);
    return g;
  }
  function makeCouple(color){
    const g = new THREE.Group();
    const man = makeFigure(0x5b8dd9); man.position.x = -0.24; g.add(man);
    const woman = makeFigure(0xff7eb0); woman.position.x = 0.24; g.add(woman);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.62, 0.07, 28),
      new THREE.MeshStandardMaterial({ color, roughness: 0.5 }));
    base.position.y = 0.04; base.receiveShadow = true; g.add(base);
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.62, 0.74, 40),
      new THREE.MeshBasicMaterial({ color: 0xd4a017, side: THREE.DoubleSide, transparent: true, opacity: 0.95 }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.09; g.add(ring);
    g.userData.ring = ring;
    return g;
  }
  const pawns = [];
  for (let i = 0; i < 5; i++){
    const p = makeCouple(TEAM_COLORS[i]);
    p.position.set(-6.5, 0, -3.06);
    scene.add(p);
    pawns.push({ group: p, target: new THREE.Vector3(-6.5, 0, -3.06), hopPhase: 0, snapped: false });
  }

  // ---- 骰子：真 3D 立方體，PBR 白底粉點，對面相加為 7 ----
  // 材質順序 [+x,-x,+y,-y,+z,-z] = [3,4,1,6,2,5]
  const diceMats = [3, 4, 1, 6, 2, 5].map(n => new THREE.MeshStandardMaterial({
    map: pipTexture(n), roughness: 0.28, metalness: 0.05 }));
  const diceMesh = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.95, 0.95), diceMats);
  diceMesh.castShadow = true;
  diceMesh.position.set(-6.5, 0.55, -1.4);
  scene.add(diceMesh);
  const DICE_EULER = {
    1: [0, 0, 0], 6: [Math.PI, 0, 0], 2: [-Math.PI / 2, 0, 0],
    5: [Math.PI / 2, 0, 0], 3: [0, 0, Math.PI / 2], 4: [0, 0, -Math.PI / 2],
  };
  function diceRestPos(){
    // 放在當前隊人偶旁邊（人偶 +z 方向 1.7，朝鏡頭）
    const cur = currentPawnWorld();
    return new THREE.Vector3(cur.x, 0.55, cur.z + 1.7);
  }

  // ---- 神格特效：光柱＋上升金粉 ----
  const beamMat = new THREE.MeshBasicMaterial({ color: 0xffd76a, transparent: true, opacity: 0,
    blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.85, 7, 24, 1, true), beamMat);
  beam.visible = false; scene.add(beam);
  const P_COUNT = 70;
  const pGeo = new THREE.BufferGeometry();
  const pPos = new Float32Array(P_COUNT * 3);
  pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
  const particles = new THREE.Points(pGeo, new THREE.PointsMaterial({
    color: 0xffd76a, size: 0.16, transparent: true, opacity: 0,
    blending: THREE.AdditiveBlending, depthWrite: false }));
  particles.visible = false; scene.add(particles);
  let particleT = -1, beamT = -1;
  function burstGod(pos){
    beam.position.set(pos.x, 3.5, pos.z); beam.visible = true; beamT = 0;
    for (let i = 0; i < P_COUNT; i++){
      pPos[i * 3] = pos.x + (Math.random() - 0.5) * 1.6;
      pPos[i * 3 + 1] = 0.3 + Math.random() * 0.5;
      pPos[i * 3 + 2] = pos.z + (Math.random() - 0.5) * 1.6;
    }
    pGeo.attributes.position.needsUpdate = true;
    particles.visible = true; particles.material.opacity = 1; particleT = 0;
  }

  // ---- 自製輕量軌道鏡頭：拖曳旋轉、滾輪縮放、跟隨人偶 ----
  const orbit = { theta: 0, phi: 0.695, radius: 20, tTheta: 0, tPhi: 0.695, tRadius: 20 };
  const orbitTarget = new THREE.Vector3(0, 0, 0.8);
  const followTarget = new THREE.Vector3(0, 0, 0.8);
  function homeRadius(){
    const a = viewport.clientWidth / Math.max(1, viewport.clientHeight);
    return a < 0.8 ? 31 : a < 1.1 ? 27 : 20;
  }
  function resetCamera(){
    orbit.tTheta = 0; orbit.tPhi = 0.695; orbit.tRadius = homeRadius();
    orbitTarget.set(0, 0, 0.8); followTarget.set(0, 0, 0.8);
  }
  function updateCamera(){
    orbit.theta += (orbit.tTheta - orbit.theta) * 0.12;
    orbit.phi += (orbit.tPhi - orbit.phi) * 0.12;
    orbit.radius += (orbit.tRadius - orbit.radius) * 0.12;
    const sp = Math.sin(orbit.phi), cp = Math.cos(orbit.phi);
    camera.position.set(
      orbitTarget.x + orbit.radius * sp * Math.sin(orbit.theta),
      orbitTarget.y + orbit.radius * cp,
      orbitTarget.z + orbit.radius * sp * Math.cos(orbit.theta));
    camera.lookAt(orbitTarget);
  }
  let dragging = false, lastX = 0, lastY = 0;
  renderer.domElement.addEventListener('pointerdown', e => { dragging = true; lastX = e.clientX; lastY = e.clientY; });
  addEventListener('pointermove', e => {
    if (!dragging) return;
    orbit.tTheta -= (e.clientX - lastX) * 0.005;
    orbit.tPhi = THREE.MathUtils.clamp(orbit.tPhi - (e.clientY - lastY) * 0.004, 0.35, 1.15);
    lastX = e.clientX; lastY = e.clientY;
  });
  addEventListener('pointerup', () => { dragging = false; });
  renderer.domElement.addEventListener('wheel', e => {
    orbit.tRadius = THREE.MathUtils.clamp(orbit.tRadius * Math.exp(e.deltaY * 0.001), 8, 34);
  }, { passive: true });

  // ---- DOM 鏡像：人偶位置、當前隊、跳舞／走路狀態 ----
  function domPieceWorld(i){
    const el = document.getElementById('piece' + i);
    if (!el) return null;
    const left = parseFloat(el.style.left);
    const top = parseFloat(el.style.top);
    if (!isFinite(left) || !isFinite(top)) return null;
    // 腳底：left+55、top+72 正好對到格子中心（placePieces／moveStep 的寫法）
    return boardPointToWorld(left + 55, top + 72);
  }
  function domPieceState(i){
    const el = document.getElementById('piece' + i);
    if (!el) return { visible: false, active: false, dancing: false, walking: false };
    return {
      visible: el.style.display !== 'none',
      active: el.classList.contains('active'),
      dancing: el.classList.contains('dancing'),
      walking: el.classList.contains('walking'),
    };
  }
  function currentTeamIndex(){
    for (let i = 0; i < 5; i++){
      if (domPieceState(i).active) return i;
    }
    return 0;
  }
  function currentPawnWorld(){
    const w = domPieceWorld(currentTeamIndex());
    return w ? new THREE.Vector3(w.x, 0, w.z) : new THREE.Vector3(-6.5, 0, -3.06);
  }

  // ---- 骰子動畫：真實時間 tween（不吃 capped dt，0.7 秒對上正式版 movePiece 的延遲） ----
  const tweens = [];
  function tween(dur, onUpdate, onDone){
    tweens.push({ t: 0, dur, onUpdate, onDone });
  }
  function stepTweens(dt){
    for (let i = tweens.length - 1; i >= 0; i--){
      const tw = tweens[i]; tw.t += dt;
      const k = Math.min(1, tw.t / tw.dur);
      const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      tw.onUpdate(e, k);
      if (k >= 1){ tweens.splice(i, 1); if (tw.onDone) tw.onDone(); }
    }
  }
  function animateDice(value, tumble){
    const e = DICE_EULER[value] || DICE_EULER[1];
    if (!tumble){
      diceMesh.rotation.set(e[0], e[1], e[2]);
      diceMesh.position.copy(diceRestPos());
      return;
    }
    // 用尤拉角插值：終點加兩整圈，翻滾看得見（四元數 slerp 加 4π 等於沒轉）
    const startPos = diceMesh.position.clone();
    const startRot = diceMesh.rotation.clone();
    const endRot = new THREE.Euler(e[0] + Math.PI * 4, e[1] + Math.PI * 4, e[2]);
    const land = diceRestPos();
    tween(0.7, (k) => {
      diceMesh.position.lerpVectors(startPos, land, k);
      diceMesh.position.y = THREE.MathUtils.lerp(startPos.y, land.y, k) + Math.sin(k * Math.PI) * 1.6;
      diceMesh.rotation.set(
        startRot.x + (endRot.x - startRot.x) * k,
        startRot.y + (endRot.y - startRot.y) * k,
        startRot.z + (endRot.z - startRot.z) * k);
    }, () => {
      diceMesh.rotation.set(e[0], e[1], e[2]);
      diceMesh.position.copy(land);
    });
  }

  // ---- 畫質分級：自動偵測＋手動選單，存在 localStorage ----
  const fpsBadge = document.getElementById('fpsBadge');
  const qualitySel = document.getElementById('qualitySel');
  let qualityLevel = 'medium';
  let renderScale = 0.75;
  function applyQuality(level){
    qualityLevel = level;
    renderScale = level === 'high' ? 1.0 : level === 'medium' ? 0.75 : 0.5;
    const shadows = level !== 'low';
    const glow = level !== 'low';
    sun.castShadow = shadows;
    godGlows.forEach(g => { g.visible = glow; });
    applySize();
  }
  function resolveQuality(setting){
    if (setting === 'high' || setting === 'medium' || setting === 'low') return setting;
    return detectAutoQuality();
  }
  function applySize(){
    const w = viewport.clientWidth || 800;
    const h = viewport.clientHeight || 600;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2) * renderScale);
    renderer.setSize(w, h);
  }

  // ---- 主迴圈：鏡像 DOM、神格呼吸、光柱金粉、FPS（真實時間） ----
  let lastNow = performance.now();
  let frames = 0, fpsLast = performance.now(), fps = 0;
  let firstSync = true;
  let activeTileIdx = -1;
  function animate(now){
    requestAnimationFrame(animate);
    const dt = Math.min((now - lastNow) / 1000, 0.1);
    lastNow = now;
    const t = now / 1000;
    stepTweens(dt);

    // 人偶：跟著 DOM #piece 走
    for (let i = 0; i < 5; i++){
      const st = domPieceState(i);
      const p = pawns[i];
      p.group.visible = st.visible;
      if (!st.visible) continue;
      p.group.userData.ring.visible = st.active;
      const w = domPieceWorld(i);
      if (w){
        const tx = w.x, tz = w.z;
        if (firstSync){ p.target.set(tx, 0, tz); p.group.position.set(tx, 0, tz); }
        else {
          const dx = tx - p.target.x, dz = tz - p.target.z;
          const dist = Math.hypot(dx, dz);
          p.target.set(tx, 0, tz);
          // 跟上 DOM 的滑動（DOM 用 0.9s transition，這裡用 lerp 跟隨）
          const k = 1 - Math.exp(-dt * 10);
          p.group.position.x += (tx - p.group.position.x) * k;
          p.group.position.z += (tz - p.group.position.z) * k;
          if (dist > 0.005){ p.hopPhase += dt * 9; }
          let y = 0;
          if (dist > 0.005) y = Math.abs(Math.sin(p.hopPhase)) * 0.35;
          if (st.dancing && !st.walking) y += Math.sin(t * 6) * 0.06;
          p.group.position.y = y;
          if (st.dancing && !st.walking) p.group.rotation.z = Math.sin(t * 6) * 0.03;
          else p.group.rotation.z = 0;
        }
      }
    }
    firstSync = false;

    // 當前格發光脈衝（讀 .space.active）
    const actEl = document.querySelector('.space.active');
    const actIdx = actEl ? parseInt(actEl.dataset.index || '-1', 10) : -1;
    if (actIdx !== activeTileIdx){
      if (tiles[activeTileIdx]) tiles[activeTileIdx].mesh.scale.y = 0.26;
      activeTileIdx = actIdx;
    }
    if (tiles[activeTileIdx]){
      tiles[activeTileIdx].mesh.scale.y = 0.26 + Math.sin(t * 3) * 0.02;
    }

    // 神格呼吸光
    godGlows.forEach((g, i) => {
      if (!g.visible) return;
      const s = 2.5 + Math.sin(t * 2 + i * 1.3) * 0.35;
      g.scale.set(s, s, 1);
      g.material.opacity = 0.42 + Math.sin(t * 2 + i * 1.3) * 0.14;
    });
    // 光柱淡出
    if (beamT >= 0){
      beamT += dt;
      beamMat.opacity = Math.max(0, 0.55 - beamT * 0.4);
      beam.rotation.y += dt * 0.8;
      if (beamT > 1.4){ beam.visible = false; beamT = -1; }
    }
    // 金粉上升淡出
    if (particleT >= 0){
      particleT += dt;
      for (let i = 0; i < P_COUNT; i++){
        pPos[i * 3 + 1] += dt * (0.9 + (i % 5) * 0.12);
        pPos[i * 3] += Math.sin(t * 3 + i) * dt * 0.25;
      }
      pGeo.attributes.position.needsUpdate = true;
      particles.material.opacity = Math.max(0, 1 - particleT * 0.8);
      if (particleT > 1.25){ particles.visible = false; particleT = -1; }
    }

    // 鏡頭：跟隨中就跟著當前隊人偶，否則停在原地（雙指／拖曳可自由看）
    if (viewport.classList.contains('follow-cam')){
      const cur = currentPawnWorld();
      followTarget.set(cur.x, 0, cur.z);
    }
    orbitTarget.lerp(followTarget, 0.045);
    updateCamera();
    renderer.render(scene, camera);

    // FPS：用真實時間算（capped dt 會在慢機器上灌水）
    frames++;
    if (now - fpsLast >= 500){
      fps = Math.round(frames * 1000 / (now - fpsLast));
      if (fpsBadge) fpsBadge.textContent = fps + ' FPS · ' + qualityLevel;
      frames = 0; fpsLast = now;
    }
  }

  // ---- 觀察者：骰子面、神格／試煉／祝福／勝利 overlay ----
  const diceEl = document.getElementById('dice');
  function syncDiceFace(instant){
    if (!diceEl) return;
    const v = parseInt(diceEl.dataset.face || '1', 10) || 1;
    if (instant || !diceEl.classList.contains('rolling')) animateDice(v, false);
    else animateDice(v, true);
  }
  if (diceEl){
    syncDiceFace(true);
    const diceObs = new MutationObserver((muts) => {
      for (const m of muts){
        if (m.attributeName === 'data-face'){ syncDiceFace(false); break; }
      }
    });
    diceObs.observe(diceEl, { attributes: true, attributeFilter: ['data-face'] });
  }
  function watchOverlay(id, fn){
    const el = document.getElementById(id);
    if (!el) return;
    const obs = new MutationObserver(() => {
      if (el.classList.contains('show')) fn();
    });
    obs.observe(el, { attributes: true, attributeFilter: ['class'] });
  }
  watchOverlay('godOverlay', () => burstGod(currentPawnWorld()));
  watchOverlay('blessingLeadOverlay', () => burstGod(currentPawnWorld()));
  watchOverlay('winnerOverlay', () => {
    const love = tiles[30];
    if (love) burstGod(new THREE.Vector3(love.world.x, 0, love.world.z));
  });
  watchOverlay('trialOverlay', () => {
    // 試煉：當前格短暫閃一下
    const cur = currentTeamIndex();
    const w = domPieceWorld(cur);
    if (!w) return;
    let best = -1, bestD = 1e9;
    tiles.forEach((tl, i) => {
      if (!tl) return;
      const d = Math.hypot(tl.world.x - w.x, tl.world.z - w.z);
      if (d < bestD){ bestD = d; best = i; }
    });
    if (best >= 0 && tiles[best]){
      const mat = tiles[best].mesh.material;
      const old = mat.emissive ? mat.emissive.getHex() : 0;
      if (mat.emissive){ mat.emissive.setHex(0x334455); mat.emissiveIntensity = 0.8; }
      setTimeout(() => { if (mat.emissive){ mat.emissive.setHex(old); mat.emissiveIntensity = 0.35; } }, 1200);
    }
  });

  // ---- 啟動 ----
  let savedQuality = null;
  try { savedQuality = localStorage.getItem(QUALITY_KEY); } catch (e) {}
  const initialSetting = savedQuality || 'auto';
  if (qualitySel){
    qualitySel.value = initialSetting;
    qualitySel.addEventListener('change', () => {
      const v = qualitySel.value;
      try { localStorage.setItem(QUALITY_KEY, v); } catch (e) {}
      applyQuality(resolveQuality(v));
    });
  }
  applyQuality(resolveQuality(initialSetting));
  resetCamera();
  applySize();
  addEventListener('resize', applySize);
  const camHomeBtn = document.getElementById('camHomeBtn');
  if (camHomeBtn) camHomeBtn.addEventListener('click', resetCamera);
  document.body.classList.add('mode-3d');
  const qw = document.getElementById('qualityWrap');
  if (qw) qw.hidden = false;
  requestAnimationFrame(animate);

  S = {
    ok: true, mode: '3d',
    setQuality: (v) => { if (qualitySel){ qualitySel.value = v; } applyQuality(resolveQuality(v)); },
    getQuality: () => qualityLevel,
    getFPS: () => fps,
    resetCamera,
    burstGod,
  };
  window.__cbgt3d = S;
  return S;
}
