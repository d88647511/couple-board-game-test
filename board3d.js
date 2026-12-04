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

// 底板＝棋盤圖向外「暈開」的延展：中央照原圖比例，
// 四周取圖的邊緣色帶向外拉伸＋輕微模糊，底板看起來就是同一張畫的延續，
// 棋盤邊緣不再是一條硬線。gw/gh 是底板貼圖尺寸（底板 34x22、棋盤 24x13.19）。
function makeExtendedGroundTexture(img, gw, gh){
  const c = document.createElement('canvas'); c.width = gw; c.height = gh;
  const g = c.getContext('2d');
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  const bw = Math.round(gw * 24 / 34), bh = Math.round(gh * 13.19 / 22);
  const bx = Math.round((gw - bw) / 2), by = Math.round((gh - bh) / 2);
  const S = 48; // 取邊緣 48px 的色帶向外拉伸
  // 上／下環（只取中央寬度那段，角落留給左右環）
  g.drawImage(img, 0, 0, iw, S, bx, 0, bw, by);
  g.drawImage(img, 0, ih - S, iw, S, bx, by + bh, bw, gh - by - bh);
  // 左／右環
  g.drawImage(img, 0, 0, S, ih, 0, by, bx, bh);
  g.drawImage(img, iw - S, 0, S, ih, bx + bw, by, gw - bx - bw, bh);
  // 四角填角落色（取角落 48x48 的平均色近似）
  g.drawImage(img, 0, 0, S, S, 0, 0, bx, by);
  g.drawImage(img, iw - S, 0, S, S, bx + bw, 0, gw - bx - bw, by);
  g.drawImage(img, 0, ih - S, S, S, 0, by + bh, bx, gh - by - bh);
  g.drawImage(img, iw - S, ih - S, S, S, bx + bw, by + bh, gw - bx - bw, gh - by - bh);
  // 中央照原圖比例（跟棋盤平面的貼圖完全對齊）
  g.drawImage(img, bx, by, bw, bh);
  // 整張輕微模糊，把色帶與中央的接縫化開（中央反正被棋盤蓋住）
  try { g.filter = 'blur(3px)'; g.drawImage(c, 0, 0); g.filter = 'none'; } catch (e) {}
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

// 棋盤邊緣羽化：alphaMap 四邊由白漸黑，棋盤圖的矩形邊緣溶進底板
function featherAlphaTexture(){
  const c = document.createElement('canvas'); c.width = 512; c.height = 282;
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, 512, 282);
  const f = 30;
  let gr;
  gr = g.createLinearGradient(0, 0, 0, f);
  gr.addColorStop(0, '#000'); gr.addColorStop(1, '#fff');
  g.fillStyle = gr; g.fillRect(0, 0, 512, f);
  gr = g.createLinearGradient(0, 282, 0, 282 - f);
  gr.addColorStop(0, '#000'); gr.addColorStop(1, '#fff');
  g.fillStyle = gr; g.fillRect(0, 282 - f, 512, f);
  gr = g.createLinearGradient(0, 0, f, 0);
  gr.addColorStop(0, '#000'); gr.addColorStop(1, '#fff');
  g.fillStyle = gr; g.fillRect(0, 0, f, 282);
  gr = g.createLinearGradient(512, 0, 512 - f, 0);
  gr.addColorStop(0, '#000'); gr.addColorStop(1, '#fff');
  g.fillStyle = gr; g.fillRect(512 - f, 0, f, 282);
  return new THREE.CanvasTexture(c);
}

// 取圖四個角落的平均色（背景／霧的實測天色）
function sampleEdgeColor(img){
  try {
    const c = document.createElement('canvas'); c.width = 8; c.height = 8;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0, 8, 8);
    const d = g.getImageData(0, 0, 8, 8).data;
    let r = 0, gn = 0, b = 0, n = 0;
    [[0, 0], [7, 0], [0, 7], [7, 7], [3, 0], [4, 0], [0, 3], [0, 4], [7, 3], [7, 4], [3, 7], [4, 7]]
      .forEach(([x, y]) => {
        const i = (y * 8 + x) * 4;
        r += d[i]; gn += d[i + 1]; b += d[i + 2]; n++;
      });
    return new THREE.Color(r / n / 255, gn / n / 255, b / n / 255);
  } catch (e) {
    return new THREE.Color(0xc9d6e2);
  }
}

function hexA(hex, a){
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

// 水彩鵝卵石貼圖：底色＋暈染斑塊＋深色勾邊＋紙紋斑點，
// 顏色刻意壓暗壓灰，跟棋盤圖上畫的鵝卵石同一語彙，
// 不再是亮面塑膠蛋。Canvas 256，石頭佔內切圓（UV 是正投影）。
function pebbleTexture(base, dark, light){
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = base; g.fillRect(0, 0, 256, 256);
  // 暈染斑塊：深／淺兩種洗色，邊緣柔和
  for (let i = 0; i < 46; i++){
    const x = Math.random() * 256, y = Math.random() * 256;
    const r = 14 + Math.random() * 46;
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    const col = Math.random() < 0.55 ? dark : light;
    grad.addColorStop(0, hexA(col, 0.05 + Math.random() * 0.10));
    grad.addColorStop(1, hexA(col, 0));
    g.fillStyle = grad;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  }
  // 頂光：很淡的上方亮面（柔光，不是高光點）
  const top = g.createRadialGradient(128, 92, 8, 128, 128, 150);
  top.addColorStop(0, 'rgba(255,255,255,0.08)');
  top.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = top; g.fillRect(0, 0, 256, 256);
  // 紙紋斑點
  for (let i = 0; i < 320; i++){
    const x = Math.random() * 256, y = Math.random() * 256;
    g.fillStyle = Math.random() < 0.5 ? hexA(dark, 0.05) : 'rgba(255,255,255,0.05)';
    g.beginPath(); g.arc(x, y, 0.6 + Math.random() * 1.4, 0, Math.PI * 2); g.fill();
  }
  // 勾邊已拿掉：硬描邊是「貼紙感」的來源之一，格子邊緣只靠下面的羽化溶開
  // 邊緣暈：由外向內的深色漸層，讓石頭邊緣沉下去
  const rim = g.createRadialGradient(128, 128, 92, 128, 128, 128);
  rim.addColorStop(0, hexA(dark, 0));
  rim.addColorStop(1, hexA(dark, 0.14));
  g.fillStyle = rim; g.fillRect(0, 0, 256, 256);
  // 格子邊緣羽化：把外圈的 alpha 漸漸收掉，格子邊緣溶進棋盤圖而不是一條硬線
  g.globalCompositeOperation = 'destination-in';
  const feather = g.createRadialGradient(128, 128, 96, 128, 128, 128);
  feather.addColorStop(0, 'rgba(255,255,255,1)');
  feather.addColorStop(0.55, 'rgba(255,255,255,1)');
  feather.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = feather; g.fillRect(0, 0, 256, 256);
  g.globalCompositeOperation = 'source-over';
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

// 低圓頂鵝卵石：平面圓＋頂部微隆（高 0.04，幾乎是平的），UV 是正投影，
// 水彩貼圖不會像球面那樣被拉扯；圓頂壓扁後格子不再把人偶的金圈／底盤吃掉
function makePebbleGeo(radius, height){
  const geo = new THREE.CircleGeometry(radius, 48);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++){
    const x = pos.getX(i), y = pos.getY(i);
    const r = Math.min(1, Math.hypot(x, y) / radius);
    pos.setZ(i, height * Math.pow(Math.cos(r * Math.PI / 2), 0.8));
  }
  geo.computeVertexNormals();
  geo.rotateX(-Math.PI / 2);
  return geo;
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
  // 底色先用棋盤圖邊緣的實測天色（淡藍 #c9d6e2），圖載好後再用實測值微調；
  // 截圖裡三層分界生硬，就是粉紅底＋米色底板跟棋盤圖的顏色對不上
  scene.background = new THREE.Color(0xc9d6e2);
  scene.fog = new THREE.Fog(0xc9d6e2, 26, 60);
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
  // 三層融成一張畫：底板＝棋盤圖向外暈開的延展、背景＝圖邊緣的實測天色、
  // 棋盤邊緣再羽化溶進底板。圖載好前底板先用實測天色佔位，不閃粉紅。
  const groundMat = new THREE.MeshStandardMaterial({ color: 0xc9d6e2, roughness: 1 });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(34, 22), groundMat);
  ground.rotation.x = -Math.PI / 2; ground.position.y = -0.14; ground.receiveShadow = true;
  scene.add(ground);
  function applyBoardArt(source){
    const edge = sampleEdgeColor(source);
    scene.background = edge; scene.fog.color.copy(edge);
    const gt = makeExtendedGroundTexture(source, 1024, 664);
    gt.anisotropy = renderer.capabilities.getMaxAnisotropy();
    groundMat.map = gt;
    groundMat.color.set(0xffffff);
    groundMat.needsUpdate = true;
  }
  let boardTex;
  try {
    if (typeof BOARD_IMG_DATA_URI === 'string' && BOARD_IMG_DATA_URI.startsWith('data:image')) {
      const img = new Image();
      boardTex = new THREE.Texture(img);
      img.onload = () => { boardTex.needsUpdate = true; applyBoardArt(img); };
      img.src = BOARD_IMG_DATA_URI;
      boardTex.colorSpace = THREE.SRGBColorSpace;
    } else {
      boardTex = fallbackBoardTexture();
      applyBoardArt(boardTex.image);
    }
  } catch (e) {
    boardTex = fallbackBoardTexture();
    applyBoardArt(boardTex.image);
  }
  boardTex.anisotropy = renderer.capabilities.getMaxAnisotropy();

  const board = new THREE.Mesh(
    new THREE.PlaneGeometry(24, 13.19),
    new THREE.MeshStandardMaterial({ map: boardTex, roughness: 0.92, metalness: 0,
      transparent: true, alphaMap: featherAlphaTexture() }));
  board.rotation.x = -Math.PI / 2; board.position.y = -0.05; board.receiveShadow = true;
  scene.add(board);

  // ---- 格子：低圓頂水彩鵝卵石（平面 UV＋暈染貼圖），不是亮面球體 ----
  const glowTex = glowTexture();
  const tileGeo = makePebbleGeo(0.88, 0.04);
  // 各類格子的水彩配色：再壓淡壓灰，格子是半透明水彩洗色（見下方 opacity），
  // 畫上的鵝卵石會從底下透出來，格子看起來是畫在石頭上的 tint，不是貼紙
  const PEBBLE = {
    cream: ['#e9dfc6', '#cfbd97', '#f8f1de'],
    memory: ['#ecdde2', '#d5b3c2', '#f9eef2'],
    god: ['#dcc184', '#a68a45', '#ecd9a0'],
    trial: ['#5f5f6d', '#3a3a46', '#83839a'],
    event: ['#e4ddf2', '#c0aede', '#f2edfb'],
    gift: ['#efdf9e', '#d3b266', '#f9eec4'],
    love: ['#f2c6d4', '#d89ab2', '#fbe4ee'],
    fun: ['#efcfae', '#d0a276', '#f9e4cd'],
    start: ['#eeb9cf', '#cf93ac', '#f8d5e4'],
    goal: ['#ee9ec0', '#cc6a94', '#f9c2d8'],
  };
  // 格子不透明度：半透明，底下的畫的鵝卵石透出來才像畫上去的；
  // 神格／試煉要一眼認得出，稍微不透明一點
  const PEBBLE_OPACITY = {
    cream: 0.6, memory: 0.6, god: 0.68, trial: 0.68, event: 0.6,
    gift: 0.62, love: 0.6, fun: 0.6, start: 0.6, goal: 0.6,
  };
  const tileMats = {};
  Object.keys(PEBBLE).forEach((k) => {
    const [base, dark, light] = PEBBLE[k];
    tileMats[k] = new THREE.MeshStandardMaterial({
      map: pebbleTexture(base, dark, light),
      roughness: 0.96, metalness: 0,
      transparent: true, opacity: PEBBLE_OPACITY[k] || 0.6,
      emissive: k === 'god' ? 0x2a1c05 : k === 'goal' ? 0x881144 : 0x000000,
      emissiveIntensity: k === 'god' ? 0.25 : k === 'goal' ? 0.15 : 0,
    });
  });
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
    const bsx = big ? 1.35 : 1.06, bsz = big ? 1.05 : 0.78;
    m.scale.set(bsx, 1, bsz);
    m.position.set(world.x, 0.02, world.z);
    m.rotation.y = -rot * Math.PI / 180;
    m.receiveShadow = true;
    scene.add(m);
    tiles[idx] = { mesh: m, type, index: idx, world,
      radius: 0.88 * Math.max(bsx, bsz), baseScale: { x: bsx, z: bsz } };
    if (idx > 0 && idx < 30) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({
        map: labelTexture(idx, name, type === 'god'), transparent: true, depthWrite: false }));
      // 標籤 renderOrder=1：永遠畫在半透明格子洗色（renderOrder 0）之上。
      // 否則靠近鏡頭的格子會在透明排序中後畫、把洗色蓋到名字上，名字像隔著毛玻璃。
      // 人偶是 renderOrder 2，仍會正常畫在標籤前面。
      sp.renderOrder = 1;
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
    heart.renderOrder = 1; // 同上：終點牌也畫在格子洗色之上
    scene.add(heart);
  }

  // 地面高度：棋盤圖平面 -0.05，格子頂面 0.02 + 圓頂高（圓頂已壓扁到 0.04）；
  // 人偶、金圈、軟影都踩在這個高度上，格子圓頂再也不會把金圈吃掉
  function groundHeightAt(x, z){
    let h = -0.05;
    for (let i = 0; i < tiles.length; i++){
      const tl = tiles[i];
      if (!tl) continue;
      const d = Math.hypot(x - tl.world.x, z - tl.world.z) / tl.radius;
      if (d < 1){
        h = Math.max(h, 0.02 + 0.04 * Math.pow(Math.cos(d * Math.PI / 2), 0.8));
      }
    }
    return h;
  }

  // ---- 人偶：正式版 chibi 夫妻圖（pawn-data.js，五隊 x 兩張走路幀） ----
  // 做成直立 Sprite 永遠面向鏡頭；走路輪換兩幀，待機跳舞微動；
  // 腳下只有當前隊金圈（圈內透明）＋軟影。隊伍色實心底盤已拿掉，
  // 隊伍顏色由人偶衣服本身辨認，金圈裡面直接看到格子／棋盤圖。
  const PAWN_COLOR_KEYS = ['red', 'blue', 'green', 'yellow', 'purple'];
  const PAWN_ASPECT = { red: 169 / 220, blue: 173 / 220, green: 184 / 220, yellow: 182 / 220, purple: 169 / 220 };
  function pawnFrameTexture(colorKey, frame){
    const uri = (typeof PAWN_FRAMES !== 'undefined' && PAWN_FRAMES[colorKey])
      ? PAWN_FRAMES[colorKey][frame === 1 ? 'b' : 'a'] : null;
    if (!uri) return null;
    const img = new Image();
    const t = new THREE.Texture(img);
    img.onload = () => { t.needsUpdate = true; };
    img.src = uri;
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }
  function shadowTexture(){
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(64, 64, 4, 64, 64, 62);
    grad.addColorStop(0, 'rgba(40,20,30,0.32)');
    grad.addColorStop(1, 'rgba(40,20,30,0)');
    g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
  }
  const pawnShadowTex = shadowTexture();
  function makeCouple(colorKey){
    const g = new THREE.Group();
    const aspect = PAWN_ASPECT[colorKey] || (169 / 220);
    const texA = pawnFrameTexture(colorKey, 0);
    const texB = pawnFrameTexture(colorKey, 1);
    let sprite = null;
    if (texA || texB){
      sprite = new THREE.Sprite(new THREE.SpriteMaterial({
        map: texA || texB, transparent: true, depthWrite: false }));
      const h = 1.35 * aspect;
      sprite.scale.set(1.35, h, 1);
      sprite.position.y = h / 2 + 0.02;
      sprite.renderOrder = 2;
      g.add(sprite);
    }
    // 金圈：只有當前隊顯示，圈內透明（底盤已拿掉）
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.62, 0.74, 40),
      new THREE.MeshBasicMaterial({ color: 0xd4a017, side: THREE.DoubleSide, transparent: true, opacity: 0.95 }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.03; g.add(ring);
    g.userData.ring = ring;
    return { group: g, sprite, texA, texB };
  }
  const pawns = [];
  for (let i = 0; i < 5; i++){
    const { group, sprite, texA, texB } = makeCouple(PAWN_COLOR_KEYS[i]);
    group.position.set(-6.5, 0, -3.06);
    scene.add(group);
    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(1.5, 0.9),
      new THREE.MeshBasicMaterial({ map: pawnShadowTex, transparent: true, depthWrite: false, opacity: 0.85 }));
    shadow.rotation.x = -Math.PI / 2; shadow.position.set(-6.5, 0.02, -3.06);
    scene.add(shadow);
    pawns.push({ group, sprite, texA, texB, shadow, frame: 0, frameT: 0,
      target: new THREE.Vector3(-6.5, 0, -3.06), hopPhase: 0, snapped: false });
  }

  // ---- 骰子：真 3D 立方體，PBR 白底粉點，對面相加為 7 ----
  // 平常藏起來；擲骰才在棋盤正中央（LOVE 終點圈）出現、翻滾、落定，1 秒後淡出
  // 材質順序 [+x,-x,+y,-y,+z,-z] = [3,4,1,6,2,5]
  const diceMats = [3, 4, 1, 6, 2, 5].map(n => new THREE.MeshStandardMaterial({
    map: pipTexture(n), roughness: 0.28, metalness: 0.05, transparent: true }));
  const diceMesh = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.95, 0.95), diceMats);
  diceMesh.castShadow = true;
  diceMesh.visible = false;
  diceMesh.position.set(0, 0.55, 0.8);
  scene.add(diceMesh);
  let diceHideAt = -1, diceFading = false;
  const DICE_EULER = {
    1: [0, 0, 0], 6: [Math.PI, 0, 0], 2: [-Math.PI / 2, 0, 0],
    5: [Math.PI / 2, 0, 0], 3: [0, 0, Math.PI / 2], 4: [0, 0, -Math.PI / 2],
  };
  function diceRestPos(){
    // 骰子滾動區＝棋盤正中央（LOVE 終點那一圈），壓到終點格沒關係，不壓其他格
    const love = tiles[30];
    if (love) return new THREE.Vector3(love.world.x, 0.55, love.world.z);
    return new THREE.Vector3(0, 0.55, 0.8);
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

  // ---- 自製輕量鏡頭：拖曳平移（視角固定 45 度不轉）、滾輪縮放、跟隨人偶 ----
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
  // 拖曳＝平移（視角固定不轉）：抓住棋盤拖，內容跟著手走；
  // 單指觸控拖曳也是平移。滾輪縮放。theta/phi 固定不動。
  // 雙指捏合＝縮放（跟滾輪同一範圍 8–34）：兩指落下不觸發平移，
  // 放開一指後剩下的那指繼續平移、位置重設不跳動。
  const pointers = new Map(); // pointerId -> {x, y, touch}
  let dragging = false, dragPointerId = null, lastX = 0, lastY = 0;
  let pinch = null; // {startDist, startRadius}
  function panBy(dx, dy){
    const h = viewport.clientHeight || 600;
    const k = 2 * orbit.radius * Math.tan(THREE.MathUtils.degToRad(21)) / h;
    const nx = THREE.MathUtils.clamp(orbitTarget.x - dx * k, -14, 14);
    const nz = THREE.MathUtils.clamp(orbitTarget.z - dy * k / Math.sin(orbit.phi), -9, 11);
    orbitTarget.set(nx, 0, nz);
    followTarget.copy(orbitTarget);
  }
  function touchPoints(){
    const t = [];
    pointers.forEach(p => { if (p.touch) t.push(p); });
    return t;
  }
  renderer.domElement.addEventListener('pointerdown', e => {
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, touch: e.pointerType === 'touch' });
    const t = touchPoints();
    if (t.length === 2){
      // 第二指落下：進入捏合，停止平移
      dragging = false; dragPointerId = null;
      const d = Math.hypot(t[0].x - t[1].x, t[0].y - t[1].y);
      pinch = d > 0 ? { startDist: d, startRadius: orbit.tRadius } : null;
    } else if (pointers.size === 1 && e.button === 0){
      dragging = true; dragPointerId = e.pointerId;
      lastX = e.clientX; lastY = e.clientY;
    }
  });
  addEventListener('pointermove', e => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, touch: e.pointerType === 'touch' });
    const t = touchPoints();
    if (pinch && t.length === 2){
      const d = Math.hypot(t[0].x - t[1].x, t[0].y - t[1].y);
      if (d > 0) orbit.tRadius = THREE.MathUtils.clamp(pinch.startRadius * pinch.startDist / d, 8, 34);
      return;
    }
    if (dragging && e.pointerId === dragPointerId){
      panBy(e.clientX - lastX, e.clientY - lastY);
      lastX = e.clientX; lastY = e.clientY;
    }
  });
  function endPointer(e){
    pointers.delete(e.pointerId);
    if (touchPoints().length < 2) pinch = null;
    if (e.pointerId === dragPointerId){ dragging = false; dragPointerId = null; }
    if (pointers.size === 1){
      // 捏合結束剩一指：剩下的那指繼續平移，位置重設、不跳動
      const ids = [...pointers.keys()];
      const p = pointers.get(ids[0]);
      dragging = true; dragPointerId = ids[0];
      lastX = p.x; lastY = p.y;
    } else if (pointers.size === 0){
      dragging = false; dragPointerId = null;
    }
  }
  addEventListener('pointerup', endPointer);
  addEventListener('pointercancel', endPointer);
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

  // ---- 骰子動畫：真實時間 tween（不吃 capped dt） ----
  // 翻滾 1.6 秒、轉 4 圈、easeOut 減速落定；正式版 rollBtn 的延遲同步改成 1600ms，
  // 人偶在骰子落定那一刻起步，不多等
  const easeInOutQuad = k => k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
  const easeOutCubic = k => 1 - Math.pow(1 - k, 3);
  const tweens = [];
  function tween(dur, onUpdate, onDone, ease){
    tweens.push({ t: 0, dur, onUpdate, onDone, ease: ease || easeInOutQuad });
  }
  function stepTweens(dt){
    for (let i = tweens.length - 1; i >= 0; i--){
      const tw = tweens[i]; tw.t += dt;
      const k = Math.min(1, tw.t / tw.dur);
      const e = tw.ease(k);
      tw.onUpdate(e, k);
      if (k >= 1){ tweens.splice(i, 1); if (tw.onDone) tw.onDone(); }
    }
  }
  function animateDice(value, tumble){
    const e = DICE_EULER[value] || DICE_EULER[1];
    if (!tumble){
      // 初始同步：只擺好面，繼續藏著（等擲骰才出現）
      diceMesh.rotation.set(e[0], e[1], e[2]);
      diceMesh.position.copy(diceRestPos());
      return;
    }
    // 取消進行中的淡出，重新出現
    diceHideAt = -1; diceFading = false;
    diceMats.forEach(m => { m.opacity = 1; });
    diceMesh.visible = true;
    // 用尤拉角插值：終點加四整圈，翻滾看得見（四元數 slerp 加 8π 等於沒轉）
    const startPos = diceMesh.position.clone();
    const startRot = diceMesh.rotation.clone();
    const endRot = new THREE.Euler(e[0] + Math.PI * 8, e[1] + Math.PI * 8, e[2]);
    const land = diceRestPos();
    tween(1.6, (ek, k) => {
      diceMesh.position.lerpVectors(startPos, land, ek);
      diceMesh.position.y = THREE.MathUtils.lerp(startPos.y, land.y, ek) + Math.sin(k * Math.PI) * 1.6;
      diceMesh.rotation.set(
        startRot.x + (endRot.x - startRot.x) * ek,
        startRot.y + (endRot.y - startRot.y) * ek,
        startRot.z + (endRot.z - startRot.z) * ek);
    }, () => {
      diceMesh.rotation.set(e[0], e[1], e[2]);
      diceMesh.position.copy(land);
      diceHideAt = performance.now() + 1000;
    }, easeOutCubic);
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

    // 人偶：跟著 DOM #piece 走（chibi 立牌＋走路幀＋跳舞＋軟影）
    for (let i = 0; i < 5; i++){
      const st = domPieceState(i);
      const p = pawns[i];
      p.group.visible = st.visible;
      p.shadow.visible = st.visible;
      if (!st.visible) continue;
      p.group.userData.ring.visible = st.active;
      const w = domPieceWorld(i);
      if (w){
        const tx = w.x, tz = w.z;
        if (firstSync){ p.target.set(tx, 0, tz); p.group.position.set(tx, groundHeightAt(tx, tz), tz); }
        else {
          const dx = tx - p.target.x, dz = tz - p.target.z;
          const dist = Math.hypot(dx, dz);
          p.target.set(tx, 0, tz);
          // 跟上 DOM 的滑動（DOM 用 0.9s transition，這裡用 lerp 跟隨）
          const k = 1 - Math.exp(-dt * 10);
          p.group.position.x += (tx - p.group.position.x) * k;
          p.group.position.z += (tz - p.group.position.z) * k;
          if (dist > 0.005){ p.hopPhase += dt * 9; }
          // 走路幀：DOM walking 時兩幀輪換（0.18 秒一幀）
          if (st.walking && p.sprite && p.texA && p.texB){
            p.frameT += dt;
            if (p.frameT >= 0.18){
              p.frameT = 0;
              p.frame = 1 - p.frame;
              p.sprite.material.map = p.frame === 1 ? p.texB : p.texA;
              p.sprite.material.needsUpdate = true;
            }
          } else if (p.frame !== 0 && p.sprite && p.texA){
            p.frame = 0; p.frameT = 0;
            p.sprite.material.map = p.texA;
            p.sprite.material.needsUpdate = true;
          }
          // 人偶踩在當下位置的地面高度上（格子頂面或棋盤圖平面），
          // 再疊加走路跳起／跳舞微動；軟影也貼著同一高度，不會被格子吃掉
          const gh = groundHeightAt(p.group.position.x, p.group.position.z);
          let y = gh;
          if (dist > 0.005) y += Math.abs(Math.sin(p.hopPhase)) * 0.35;
          if (st.dancing && !st.walking) y += Math.sin(t * 6) * 0.06;
          p.group.position.y = y;
          // 跳舞搖擺：立牌在畫面內左右搖（SpriteMaterial.rotation）
          if (p.sprite){
            p.sprite.material.rotation = (st.dancing && !st.walking) ? Math.sin(t * 6) * 0.05 : 0;
          }
          // 腳下軟影：跟著人偶走，跳起來時縮小變淡
          p.shadow.position.set(p.group.position.x, gh + 0.012, p.group.position.z);
          const sh = Math.max(0.55, 1 - y * 0.9);
          p.shadow.scale.set(sh, sh, 1);
          p.shadow.material.opacity = 0.85 * sh;
        }
        if (firstSync){
          p.shadow.position.set(p.group.position.x,
            groundHeightAt(p.group.position.x, p.group.position.z) + 0.012, p.group.position.z);
        }
      }
    }
    firstSync = false;

    // 當前格發光脈衝（讀 .space.active）：格子已壓扁，改成水平微脹而不是頂起來
    const actEl = document.querySelector('.space.active');
    const actIdx = actEl ? parseInt(actEl.dataset.index || '-1', 10) : -1;
    if (actIdx !== activeTileIdx){
      const old = tiles[activeTileIdx];
      if (old) old.mesh.scale.set(old.baseScale.x, 1, old.baseScale.z);
      activeTileIdx = actIdx;
    }
    if (tiles[activeTileIdx]){
      const tl = tiles[activeTileIdx];
      const s = 1 + Math.sin(t * 3) * 0.025;
      tl.mesh.scale.set(tl.baseScale.x * s, 1, tl.baseScale.z * s);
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
    // 骰子淡出：落定 1 秒後 0.4 秒淡出消失
    if (diceMesh.visible && diceHideAt > 0 && now >= diceHideAt && !diceFading){
      diceFading = true;
    }
    if (diceFading){
      let op = diceMats[0].opacity - dt / 0.4;
      if (op <= 0){
        op = 0; diceMesh.visible = false; diceFading = false; diceHideAt = -1;
      }
      diceMats.forEach(m => { m.opacity = op; });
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
    getRadius: () => orbit.tRadius,
    getTarget: () => ({ x: orbitTarget.x, z: orbitTarget.z }),
    resetCamera,
    burstGod,
    diceVisible: () => diceMesh.visible,
    pawnFrame: (i) => (pawns[i] ? pawns[i].frame : -1),
    pawnHasSprite: (i) => !!(pawns[i] && pawns[i].sprite),
  };
  window.__cbgt3d = S;
  return S;
}
