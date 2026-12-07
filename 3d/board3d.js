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

function spaceTypeFromElement(el){
  const cls = typeof el.className === 'string' ? el.className : '';
  return cls.includes('god') ? 'god' : cls.includes('trial') ? 'trial'
    : cls.includes('event') ? 'event' : cls.includes('gift') ? 'gift'
    : cls.includes('love') ? 'love' : cls.includes('fun') ? 'fun'
    : cls.includes('memory') ? 'memory' : cls.includes('start') ? 'start'
    : cls.includes('goal') ? 'goal' : 'cream';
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

// 底板＝棋盤圖直接向外延伸：中央是原圖（跟棋盤平面完全對齊），
// 外圍是整張底圖模糊放大後的暈染——同一張圖、同一色盤，沒有鏡像、
// 沒有接縫；越往外越柔（取樣自縮小版底圖，放大自然柔化，
// 不用 ctx.filter，舊 Safari 也不支援它）。
// 上一版是鏡像薄條延展：3px 邊帶拉到 5 個單位寬，交界處是銳利原圖
// 對上幾乎純色的淡帶，眼睛把銳利度落差讀成一條線，截圖裡棋盤四邊
// 還是看得出來。模糊整圖當底色就沒有這個問題。
// 底板貼圖是正方形（1024x1024），對應直徑 34 的圓形底板；
// 棋盤 24x13.19 在正中央，寬佔 24/34、高佔 13.19/34，跟棋盤平面对齊。
function makeExtendedGroundTexture(img, size){
  const gw = size, gh = size;
  const c = document.createElement('canvas'); c.width = gw; c.height = gh;
  const g = c.getContext('2d');
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  const bw = Math.round(gw * 24 / 34), bh = Math.round(gh * 13.19 / 34);
  const bx = Math.round((gw - bw) / 2), by = Math.round((gh - bh) / 2);
  // 底色：整張底圖縮到 64px 再放大鋪滿（cover），非常柔和，
  // 只有整幅畫的色調、沒有任何圖案
  const sw = 64, sh = Math.round(64 * ih / iw);
  const small = document.createElement('canvas'); small.width = sw; small.height = sh;
  small.getContext('2d').drawImage(img, 0, 0, sw, sh);
  const scale = Math.max(gw / sw, gh / sh);
  const dw = sw * scale, dh = sh * scale;
  g.drawImage(small, (gw - dw) / 2, (gh - dh) / 2, dw, dh);
  // 中央銳利圖層沿用棋盤平面的柔邊遮罩，避免底板上留下第二條矩形接縫。
  const sharp = document.createElement('canvas'); sharp.width = bw; sharp.height = bh;
  const sg = sharp.getContext('2d');
  sg.drawImage(img, 0, 0, bw, bh);
  sg.globalCompositeOperation = 'destination-in';
  const fx = Math.round(bw * 2.4 / 24), fy = Math.round(bh * 2.4 / 13.19);
  sg.drawImage(edgeMaskCanvas(bw, bh, fx, fy, fy), 0, 0);
  sg.globalCompositeOperation = 'source-over';
  g.drawImage(sharp, bx, by);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

// 柔邊 alpha 遮罩：中央不透明，四邊在約 2.4 個世界單位內平滑淡出；
// 微弱的低頻變化讓邊界不會像尺畫的一樣筆直，仍維持平順水彩感。
function edgeMaskCanvas(w, h, fx, fyTop, fyBot){
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  const image = g.createImageData(w, h);
  const data = image.data;
  const smooth = (v) => { v = Math.max(0, Math.min(1, v)); return v * v * (3 - 2 * v); };
  for (let y = 0; y < h; y++){
    const dy = Math.min((y + 0.5) / Math.max(1, fyTop), (h - y - 0.5) / Math.max(1, fyBot));
    for (let x = 0; x < w; x++){
      const dx = Math.min((x + 0.5) / Math.max(1, fx), (w - x - 0.5) / Math.max(1, fx));
      // Low-frequency deterministic variation breaks the ruler-straight rectangle
      // without making the watercolor edge look noisy or torn.
      const grain = Math.sin(x * 0.031 + y * 0.019) * 0.55
        + Math.sin(x * 0.014 - y * 0.037) * 0.3
        + Math.cos(y * 0.052 + x * 0.009) * 0.15;
      const a = Math.round(smooth(Math.min(dx, dy) + grain * 0.11) * 255);
      const i = (y * w + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = data[i + 3] = a;
    }
  }
  g.putImageData(image, 0, 0);
  return c;
}

// 邊緣淡出（alphaMap）：中央不透明、四邊向外漸漸透明。
function fadeTexture(w, h, fx, fyTop, fyBot){
  return new THREE.CanvasTexture(edgeMaskCanvas(w, h, fx, fyTop, fyBot));
}

// 棋盤貼圖：中央銳利、四邊漸漸模糊。邊界看得出來的另一個原因是銳利度：
// 棋盤圖是 2400px 全銳利，底板延展是 64px 放大的柔糊，眼睛把
// 銳利→模糊的交界直接讀成一條線。先把棋盤四邊磨糊（跟底板同一張
// 模糊底色），再用羽化 alpha 溶進底板，交界處銳利度和顏色同時過渡。
function makeBoardTexture(img){
  const W = 1024, H = Math.round(1024 * 13.19 / 24);
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  const sw = 64, sh = Math.round(64 * ih / iw);
  const small = document.createElement('canvas'); small.width = sw; small.height = sh;
  small.getContext('2d').drawImage(img, 0, 0, sw, sh);
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.drawImage(small, 0, 0, W, H); // 模糊底：整圖放大
  const sharp = document.createElement('canvas'); sharp.width = W; sharp.height = H;
  sharp.getContext('2d').drawImage(img, 0, 0, W, H);
  const sg = sharp.getContext('2d');
  sg.globalCompositeOperation = 'destination-in';
  const fx = Math.round(W * 2.4 / 24), fy = Math.round(H * 2.4 / 13.19);
  sg.drawImage(edgeMaskCanvas(W, H, fx, fy, fy), 0, 0);
  sg.globalCompositeOperation = 'source-over';
  g.drawImage(sharp, 0, 0);
  drawBoardSpaceInk(g, W, H);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

// 格子不再是一顆顆加上去的立體物件：數字和名稱直接印進棋盤插畫貼圖。
// 底圖本身的手繪石頭就是棋格，這裡只加柔和墨色字樣，不畫白色膠囊或硬邊。
function drawBoardSpaceInk(g, W, H){
  const ink = {
    cream: '#624c43', memory: '#805762', god: '#87631b', trial: '#514f59',
    event: '#68527a', gift: '#886a24', love: '#964e68', fun: '#895b3b',
    start: '#a54868', goal: '#a33e68',
  };
  const font = '"PingFang TC","Microsoft JhengHei","Noto Sans TC",sans-serif';
  const spaces = Array.from(document.querySelectorAll('.space'));
  g.save();
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
  g.lineWidth = 3; g.strokeStyle = 'rgba(255,250,238,0.82)';
  g.shadowColor = 'rgba(255,248,229,0.72)'; g.shadowBlur = 3;
  spaces.forEach((el) => {
    const idx = parseInt(el.dataset.index || '0', 10);
    const left = parseFloat(el.style.left) || 0;
    const top = parseFloat(el.style.top) || 0;
    const w = parseFloat(el.style.width) || 180;
    const h = parseFloat(el.style.height) || 130;
    const world = boardPointToWorld(left + w / 2, top + h / 2);
    const x = (world.x + 12) / 24 * W;
    const y = (world.z + 13.19 / 2) / 13.19 * H;
    const name = el.querySelector('.space-name')?.textContent.replace(/\s+/g, ' ').trim() || '';
    const color = ink[spaceTypeFromElement(el)] || ink.cream;
    g.fillStyle = color;
    if (idx === 0){
      g.font = `bold 17px ${font}`;
      g.strokeText('START', x, y, 88); g.fillText('START', x, y, 88);
    } else if (idx === 30){
      g.font = `bold 11px ${font}`;
      g.strokeText('♥', x, y - 8, 24); g.fillText('♥', x, y - 8, 24);
      g.font = `bold 15px ${font}`;
      g.strokeText(name || 'LOVE 終點', x, y + 7, 96); g.fillText(name || 'LOVE 終點', x, y + 7, 96);
    } else {
      g.font = `bold 10px ${font}`;
      g.strokeText(String(idx), x, y - 8, 24); g.fillText(String(idx), x, y - 8, 24);
      g.font = `bold 14px ${font}`;
      g.strokeText(name, x, y + 7, 78); g.fillText(name, x, y + 7, 78);
    }
  });
  g.restore();
}

// 底板邊緣淡出（圓形底板專用）：徑向漸層，中央不透明、
// 往外漸漸透明。棋盤四角離圓心約 13.7（半徑 17 的 0.8），
// 淡出從 0.72 半徑處開始，剛好蓋住棋盤區、只溶外圍延展。
function groundRadialAlphaTexture(){
  const c = document.createElement('canvas'); c.width = c.height = 512;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(256, 256, 0, 256, 256, 256);
  grad.addColorStop(0, '#fff');
  grad.addColorStop(0.72, '#fff');
  grad.addColorStop(0.86, '#777');
  grad.addColorStop(1, '#000');
  g.fillStyle = grad; g.fillRect(0, 0, 512, 512);
  return new THREE.CanvasTexture(c);
}

// 棋盤邊緣羽化：alphaMap 四邊平滑淡出約 2.4 個單位，與棋盤貼圖、底板中央圖層
// 使用一致的尺度，讓矩形邊緣溶進底板而不留下第二條接縫。
function featherAlphaTexture(){
  const w = 512, h = 282;
  const fx = Math.round(w * 2.4 / 24), fy = Math.round(h * 2.4 / 13.19);
  return fadeTexture(w, h, fx, fy, fy);
}

// 水彩雲朵貼圖：一簇柔和雲霧，邊緣完全透明，拿來鋪在棋盤／底板四邊，
// 把矩形邊界暈開。底部帶一點藍灰，讓雲有水彩的層次。
function cloudTexture(){
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  const puffs = [
    [128, 150, 78], [82, 160, 55], [176, 158, 58], [108, 118, 52],
    [152, 112, 46], [66, 128, 38], [192, 126, 40], [128, 88, 34],
  ];
  puffs.forEach(([x, y, r]) => {
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, 'rgba(255,255,255,0.85)');
    grad.addColorStop(0.6, 'rgba(255,255,255,0.45)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  });
  const shade = g.createRadialGradient(128, 195, 10, 128, 195, 115);
  shade.addColorStop(0, 'rgba(185,200,220,0.18)');
  shade.addColorStop(1, 'rgba(185,200,220,0)');
  g.fillStyle = shade; g.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

// 天空漸層背景：上淡藍、下暖白，取代單色底；霧的顏色仍用邊緣實測色，
// 遠處底板溶進去時色調一致。
function skyGradientTexture(base){
  const c = document.createElement('canvas'); c.width = 4; c.height = 256;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 256);
  const top = base.clone().lerp(new THREE.Color(0xffffff), 0.45);
  const bot = base.clone().lerp(new THREE.Color(0xf6e8cf), 0.35);
  grad.addColorStop(0, '#' + top.getHexString());
  grad.addColorStop(0.55, '#' + base.getHexString());
  grad.addColorStop(1, '#' + bot.getHexString());
  g.fillStyle = grad; g.fillRect(0, 0, 4, 256);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

// 固定種子的亂數：雲的位置每個人開都一樣，不會每次重整換位置
function mulberry32(a){
  return function(){
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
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
  const startScreenEl = document.getElementById('startScreen');
  if (!container || !viewport) return { ok: false, reason: 'no-container' };
  if (!webglAvailable()) return { ok: false, reason: 'no-webgl' };

  let renderer;
  try {
    // MSAA 關掉：水彩畫面本來就柔，0.75／0.5 縮放＋放大本身就有平滑效果；
    // 行動裝置 tile-based GPU 上 MSAA 是吃頻寬的大戶，關掉是最大單項省電。
    renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    if (!renderer.getContext()) throw new Error('no-context');
  } catch (e) {
    return { ok: false, reason: 'renderer-failed' };
  }
  // 各向異性過濾封頂 4x：棋盤是 34 度斜視，16x 的取樣成本很高，4x 看起來幾乎一樣
  const MAX_ANISO = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  // 背景先用棋盤圖邊緣的實測天色（淡藍 #c9d6e2）做的天空漸層，
  // 圖載好後再用實測值微調；單色底＋硬邊底板就是截圖裡三層分界的來源
  scene.background = skyGradientTexture(new THREE.Color(0xc9d6e2));
  scene.fog = new THREE.Fog(0xc9d6e2, 22, 55); // 霧拉近一點，遠處底板邊緣再溶進去一些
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
  // 底板是圓的，不是長方形：矩形底板不管怎麼羽化，拉遠看都是一塊
  // 長方形；圓形底板沒有直線邊、沒有角，邊緣用徑向漸層溶進天空，
  // 看起來就是一幅畫浮在雲裡。直徑 34，跟底板貼圖的正方形對齊。
  const groundMat = new THREE.MeshStandardMaterial({ color: 0xc9d6e2, roughness: 1,
    transparent: true, alphaMap: groundRadialAlphaTexture() });
  const ground = new THREE.Mesh(new THREE.CircleGeometry(17, 64), groundMat);
  ground.rotation.x = -Math.PI / 2; ground.position.y = -0.14; ground.receiveShadow = true;
  scene.add(ground);
  function applyBoardArt(source){
    const edge = sampleEdgeColor(source);
    scene.background = skyGradientTexture(edge); scene.fog.color.copy(edge);
    const gt = makeExtendedGroundTexture(source, 1024);
    gt.anisotropy = MAX_ANISO;
    groundMat.map = gt;
    groundMat.color.set(0xffffff);
    groundMat.needsUpdate = true;
  }
  const boardMat = new THREE.MeshStandardMaterial({ map: fallbackBoardTexture(),
    roughness: 0.92, metalness: 0, transparent: true, alphaMap: featherAlphaTexture() });
  boardMat.map.anisotropy = MAX_ANISO;
  const board = new THREE.Mesh(new THREE.PlaneGeometry(24, 13.19), boardMat);
  board.rotation.x = -Math.PI / 2; board.position.y = -0.05; board.receiveShadow = true;
  scene.add(board);
  try {
    if (typeof BOARD_IMG_DATA_URI === 'string' && BOARD_IMG_DATA_URI.startsWith('data:image')) {
      const img = new Image();
      img.onload = () => {
        const tex = makeBoardTexture(img);
        tex.anisotropy = MAX_ANISO;
        boardMat.map = tex; boardMat.needsUpdate = true;
        applyBoardArt(img);
      };
      img.src = BOARD_IMG_DATA_URI;
    } else {
      applyBoardArt(boardMat.map.image);
    }
  } catch (e) {
    applyBoardArt(boardMat.map.image);
  }

  // ---- 最外圍雲朵：沿棋盤四邊＋圓形底板邊緣鋪幾圈柔和雲霧，把邊界暈開 ----
  // 棋盤是 24x13.19（x ±12、z ±6.6），底板是直徑 34 的圓（半徑 17）。
  // 內圈雲壓在棋盤邊線上（只探進棋盤不到半個單位，不蓋格子），
  // 外圈雲坐在圓形底板邊緣上、更大更淡，連底板自己的邊緣一起溶進天空。
  // 雲是平貼在地面上的水彩雲，跟畫裡的雲同一語彙；位置固定種子亂數，每次開都一樣。
  const cloudTex = cloudTexture();
  const cloudRng = mulberry32(20261204);
  // 效能：100 朵雲本來是 100 個 mesh／100 個材質（100 次 draw call）。
  // 改成先收起來、按透明度分 4 桶合併成 4 個 mesh——位置／大小／朝向完全一樣，
  // 畫面不變，draw call 少 96 次。
  const cloudParts = []; // {geo, opacity}
  function addCloud(x, z, size, opacity){
    const g = new THREE.PlaneGeometry(size, size * 0.72).toNonIndexed();
    const m = new THREE.Matrix4().makeRotationX(-Math.PI / 2);
    m.multiply(new THREE.Matrix4().makeRotationZ(cloudRng() * Math.PI));
    m.setPosition(x, 0.06 + cloudRng() * 0.12, z);
    g.applyMatrix4(m);
    cloudParts.push({ geo: g, opacity });
  }
  function mergeGeometries(list){
    // 最小合併：只接 position／normal／uv；indexed 的先轉 non-indexed
    let vCount = 0;
    const geos = list.map(src => {
      const g = src.index ? src.toNonIndexed() : src;
      vCount += g.attributes.position.count;
      return g;
    });
    const pos = new Float32Array(vCount * 3);
    const nor = new Float32Array(vCount * 3);
    const uv = new Float32Array(vCount * 2);
    let o = 0;
    geos.forEach(g => {
      const n = g.attributes.position.count;
      pos.set(g.attributes.position.array, o * 3);
      nor.set(g.attributes.normal.array, o * 3);
      uv.set(g.attributes.uv.array, o * 2);
      o += n;
      g.dispose();
    });
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    return out;
  }
  function buildClouds(){
    // 透明度分桶（每桶一個材質，桶內取中位數——雲本來就互相疊，看不出差別）
    const buckets = [[], [], [], []];
    cloudParts.forEach(p => {
      const b = p.opacity < 0.45 ? 0 : p.opacity < 0.6 ? 1 : p.opacity < 0.75 ? 2 : 3;
      buckets[b].push(p.geo);
    });
    const mid = [0.38, 0.52, 0.67, 0.8];
    buckets.forEach((list, i) => {
      if (!list.length) return;
      scene.add(new THREE.Mesh(mergeGeometries(list),
        new THREE.MeshBasicMaterial({ map: cloudTex, transparent: true, depthWrite: false, opacity: mid[i] })));
    });
  }
  for (let i = 0; i < 28; i++){
    const side = i % 4;
    let x, z;
    // 雲心直接壓在棋盤邊線上（半朵在棋盤內、半朵在外）：上一版雲放在
    // 邊線外 1.2–2.2 單位，邊線本身是空的，線就露出來
    const off = -0.5 + cloudRng() * 1.3;
    if (side === 0){ x = -12 + cloudRng() * 24; z = -6.6 - off; }
    else if (side === 1){ x = -12 + cloudRng() * 24; z = 6.6 + off; }
    else if (side === 2){ z = -6.6 + cloudRng() * 13.2; x = -12 - off; }
    else { z = -6.6 + cloudRng() * 13.2; x = 12 + off; }
    addCloud(x, z, 4 + cloudRng() * 2.5, 0.55 + cloudRng() * 0.3);
  }
  // 上緣再補一排雲貼著邊線（截圖裡最硬的那條線就是棋盤上緣），下緣也補一排
  for (let i = 0; i < 8; i++){
    addCloud(-11 + (i + cloudRng() * 0.6) * (22 / 8), -6.6 + (cloudRng() - 0.5) * 1.2,
      4 + cloudRng() * 2, 0.5 + cloudRng() * 0.25);
  }
  for (let i = 0; i < 6; i++){
    addCloud(-10 + (i + cloudRng() * 0.6) * (20 / 6), 6.6 + (cloudRng() - 0.5) * 1.2,
      4 + cloudRng() * 2, 0.45 + cloudRng() * 0.25);
  }
  // 外圈雲：沿著圓形底板邊緣（半徑 17–19.5）排開，角度均分＋隨機偏移
  for (let i = 0; i < 18; i++){
    const a = (i / 18) * Math.PI * 2 + cloudRng() * 0.3;
    const r = 17 + cloudRng() * 2.5;
    addCloud(Math.cos(a) * r, Math.sin(a) * r, 7 + cloudRng() * 4, 0.35 + cloudRng() * 0.25);
  }
  // 壓線雲：雲心直接坐在底板圓邊上（半徑 17），一半在板內一半在板外，
  // 把圓邊從中間截斷；角度均分，整圈都有
  for (let i = 0; i < 16; i++){
    const a = (i / 16) * Math.PI * 2 + cloudRng() * 0.2;
    addCloud(Math.cos(a) * 17, Math.sin(a) * 17, 8 + cloudRng() * 4, 0.4 + cloudRng() * 0.25);
  }
  // 四角再補幾朵大的淡雲，角落的直角最容易看出來
  [[-19, -13], [19, -13], [-19, 13], [19, 13]].forEach(([x, z]) => {
    addCloud(x + (cloudRng() - 0.5) * 2, z + (cloudRng() - 0.5) * 2,
      8 + cloudRng() * 3, 0.3 + cloudRng() * 0.2);
  });
  // 上緣（遠端）再補一排較密的雲：截圖裡最硬的那條線就是底板上緣，
  // 雲沿著 z=-11 外框排開、兩排錯開，把整條線藏起來；下緣也補一排
  for (let i = 0; i < 12; i++){
    const x = -16 + (i + cloudRng() * 0.7) * (32 / 12);
    addCloud(x, -11.3 - cloudRng() * 1.6, 6 + cloudRng() * 4, 0.5 + cloudRng() * 0.25);
  }
  for (let i = 0; i < 8; i++){
    const x = -15 + (i + cloudRng() * 0.7) * (30 / 8);
    addCloud(x, 11.3 + cloudRng() * 1.6, 6 + cloudRng() * 4, 0.45 + cloudRng() * 0.25);
  }
  buildClouds();

  // 棋格視覺已烘焙在 boardMat 的同一張插畫貼圖；這裡只保留遊戲座標資料。
  const tiles = [];       // {type, index, world:{x,z}}，供骰子、棋子與事件流程使用
  const spaceEls = Array.from(document.querySelectorAll('.space'));
  spaceEls.forEach((el) => {
    const idx = parseInt(el.dataset.index || '0', 10);
    const left = parseFloat(el.style.left) || 0;
    const top = parseFloat(el.style.top) || 0;
    const w = parseFloat(el.style.width) || 180;
    const h = parseFloat(el.style.height) || 130;
    const cx = left + w / 2, cy = top + h / 2;
    const type = spaceTypeFromElement(el);
    const world = boardPointToWorld(cx, cy);
    tiles[idx] = { type, index: idx, world };
  });

  // 所有棋格都與棋盤共面；棋子和骰子使用插畫棋盤的平面高度。
  function groundHeightAt(){ return -0.05; }

  // ---- 人偶：真 3D 立體夫妻（2026-12-07，取代原本的平面 Sprite 立牌） ----
  // 幾何體拼出 chibi 夫妻：大頭＋衣服是團隊色，牽手、底座＋金邊；
  // 臉是畫在 canvas 貼圖上的（眼睛／微笑／腮紅，球面 u=0.25 朝鏡頭）。
  // 身體（不含頭）合併成 1 個頂點色 mesh、兩顆頭合併成 1 個貼圖 mesh，
  // 每隊人偶只要 2 次 draw call（原本 Sprite＋軟影＋金圈是 3 次）。
  // 腳下只有當前隊金圈（圈內透明）＋軟影；隊伍顏色由衣服本身辨認。
  const PAWN_COLOR_KEYS = ['red', 'blue', 'green', 'yellow', 'purple'];
  // 團隊色（從 pawn-data.js 原畫衣服取樣，3D 燈光下略加飽和）
  const PAWN_TEAM_HEX = { red: 0xcf4a42, blue: 0x5b87b0, green: 0x7fae7d, yellow: 0xe9c46a, purple: 0x9a7fc0 };
  function faceTexture(){
    const c = document.createElement('canvas'); c.width = 256; c.height = 128;
    const g = c.getContext('2d');
    g.fillStyle = '#ffdfc0'; g.fillRect(0, 0, 256, 128); // 膚色
    const blush = (x) => {
      const r = g.createRadialGradient(x, 74, 2, x, 74, 12);
      r.addColorStop(0, 'rgba(255,130,150,0.55)'); r.addColorStop(1, 'rgba(255,130,150,0)');
      g.fillStyle = r; g.beginPath(); g.arc(x, 74, 12, 0, Math.PI * 2); g.fill();
    };
    blush(44); blush(84);
    const eye = (x) => {
      g.fillStyle = '#2a1c16';
      g.beginPath(); g.ellipse(x, 54, 5.5, 7.5, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#fff';
      g.beginPath(); g.arc(x + 2, 51, 2, 0, Math.PI * 2); g.fill();
    };
    eye(52); eye(76);
    g.strokeStyle = '#7a5a40'; g.lineWidth = 2; g.lineCap = 'round';
    g.beginPath(); g.moveTo(47, 44); g.quadraticCurveTo(52, 41, 57, 44); g.stroke();
    g.beginPath(); g.moveTo(71, 44); g.quadraticCurveTo(76, 41, 81, 44); g.stroke();
    g.strokeStyle = '#c65a6a'; g.lineWidth = 3;
    g.beginPath(); g.moveTo(56, 74); g.quadraticCurveTo(64, 81, 72, 74); g.stroke();
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  }
  const faceMat = new THREE.MeshStandardMaterial({ map: faceTexture(), roughness: 0.55 });
  const figureBodyMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62 });
  // 帶頂點色的合併：parts = [{geo, color}]，geo 須先 bake 好矩陣
  function mergeColored(parts){
    let vCount = 0;
    const geos = parts.map(p => {
      const g = p.geo.index ? p.geo.toNonIndexed() : p.geo;
      vCount += g.attributes.position.count;
      return g;
    });
    const pos = new Float32Array(vCount * 3);
    const nor = new Float32Array(vCount * 3);
    const uv = new Float32Array(vCount * 2);
    const col = new Float32Array(vCount * 3);
    let o = 0;
    parts.forEach((p, i) => {
      const g = geos[i];
      const n = g.attributes.position.count;
      pos.set(g.attributes.position.array, o * 3);
      nor.set(g.attributes.normal.array, o * 3);
      uv.set(g.attributes.uv.array, o * 2);
      const cc = new THREE.Color(p.color);
      for (let k = 0; k < n; k++){ col[(o + k) * 3] = cc.r; col[(o + k) * 3 + 1] = cc.g; col[(o + k) * 3 + 2] = cc.b; }
      o += n;
      g.dispose();
    });
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    out.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return out;
  }
  // 幾何體＋位移／旋轉／縮放＋顏色，打包成一個 part
  function part(geo, color, px, py, pz, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1){
    const m = new THREE.Matrix4();
    m.compose(new THREE.Vector3(px, py, pz),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
      new THREE.Vector3(sx, sy, sz));
    geo.applyMatrix4(m);
    return { geo, color };
  }
  // 兩點之間的膠囊肢體（手臂／腿）
  function limbBetween(a, b, r, color){
    const dir = new THREE.Vector3().subVectors(b, a);
    const len = dir.length();
    const geo = new THREE.CapsuleGeometry(r, Math.max(0.01, len - 2 * r), 4, 10);
    const m = new THREE.Matrix4();
    m.compose(new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5),
      new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()),
      new THREE.Vector3(1, 1, 1));
    geo.applyMatrix4(m);
    return { geo, color };
  }
  // 一對夫妻（總高約 1.08，跟原本 Sprite 同尺寸）：男人左、女人右，中間牽手
  function buildCoupleFigure(teamHex){
    const C = { team: teamHex, dark: 0x333a4d, hair: 0x2a2320, skin: 0xffdfc0, cream: 0xf7e8dd, gold: 0xd4a017 };
    const P = [];
    // 底座＋金邊（小一號、顏色收斂，別搶棋盤的戲）
    P.push(part(new THREE.CylinderGeometry(0.46, 0.49, 0.07, 28), C.cream, 0, 0.035, 0, 0, 0, 0, 1.25, 1, 0.72));
    P.push(part(new THREE.TorusGeometry(0.46, 0.014, 8, 40), C.gold, 0, 0.072, 0, Math.PI / 2, 0, 0, 1.25, 0.72, 1));
    // 男人（左，x=-0.33）：腿、鞋、身體、手臂、頭髮
    P.push(part(new THREE.CylinderGeometry(0.055, 0.055, 0.24, 10), C.dark, -0.39, 0.19, 0));
    P.push(part(new THREE.CylinderGeometry(0.055, 0.055, 0.24, 10), C.dark, -0.27, 0.19, 0));
    P.push(part(new THREE.SphereGeometry(0.07, 12, 8), C.dark, -0.39, 0.075, 0.02, 0, 0, 0, 1, 0.55, 1.5));
    P.push(part(new THREE.SphereGeometry(0.07, 12, 8), C.dark, -0.27, 0.075, 0.02, 0, 0, 0, 1, 0.55, 1.5));
    P.push(part(new THREE.CapsuleGeometry(0.135, 0.22, 4, 14), C.team, -0.33, 0.52, 0));
    P.push(limbBetween(new THREE.Vector3(-0.47, 0.60, 0), new THREE.Vector3(-0.50, 0.38, 0), 0.042, C.team));
    P.push(limbBetween(new THREE.Vector3(-0.21, 0.60, 0.01), new THREE.Vector3(-0.02, 0.53, 0.02), 0.042, C.team));
    P.push(part(new THREE.SphereGeometry(0.20, 20, 14), C.hair, -0.33, 0.96, -0.03, 0, 0, 0, 1, 0.68, 1));
    P.push(part(new THREE.SphereGeometry(0.15, 14, 10), C.hair, -0.33, 0.86, -0.09, 0, 0, 0, 0.95, 0.95, 0.7));
    // 牽手（中間一顆膚色小球）
    P.push(part(new THREE.SphereGeometry(0.05, 10, 8), C.skin, 0, 0.53, 0.02));
    // 女人（右，x=+0.33）：洋裝、鞋、手臂、頭髮（長髮垂背）
    P.push(part(new THREE.CylinderGeometry(0.13, 0.27, 0.58, 16), C.team, 0.33, 0.39, 0));
    P.push(part(new THREE.SphereGeometry(0.06, 10, 8), C.dark, 0.27, 0.08, 0.03, 0, 0, 0, 1, 0.5, 1.4));
    P.push(part(new THREE.SphereGeometry(0.06, 10, 8), C.dark, 0.39, 0.08, 0.03, 0, 0, 0, 1, 0.5, 1.4));
    P.push(limbBetween(new THREE.Vector3(0.21, 0.58, 0.01), new THREE.Vector3(0.02, 0.53, 0.02), 0.04, C.team));
    P.push(limbBetween(new THREE.Vector3(0.45, 0.58, 0), new THREE.Vector3(0.48, 0.38, 0), 0.04, C.team));
    P.push(part(new THREE.SphereGeometry(0.195, 20, 14), C.hair, 0.33, 0.94, -0.03, 0, 0, 0, 1, 0.70, 1));
    P.push(part(new THREE.SphereGeometry(0.17, 14, 10), C.hair, 0.33, 0.62, -0.10, 0, 0, 0, 1, 1.7, 0.6));
    const body = new THREE.Mesh(mergeColored(P), figureBodyMat);
    body.castShadow = true;
    const heads = new THREE.Mesh(mergeGeometries([
      new THREE.SphereGeometry(0.185, 24, 18).translate(-0.33, 0.88, 0),
      new THREE.SphereGeometry(0.18, 24, 18).translate(0.33, 0.86, 0),
    ]), faceMat);
    heads.castShadow = true;
    return { body, heads };
  }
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
    let figure = null, sprite = null, texA = null, texB = null;
    try {
      const f = buildCoupleFigure(PAWN_TEAM_HEX[colorKey] || 0xcf4a42);
      g.add(f.body); g.add(f.heads);
      figure = f;
    } catch (e) {
      // 立體人偶建失敗才退回舊 Sprite（遊戲不能沒有人偶）
      const aspect = PAWN_ASPECT[colorKey] || (169 / 220);
      texA = pawnFrameTexture(colorKey, 0);
      texB = pawnFrameTexture(colorKey, 1);
      if (texA || texB){
        sprite = new THREE.Sprite(new THREE.SpriteMaterial({
          map: texA || texB, transparent: true, depthWrite: false }));
        const h = 1.35 * aspect;
        sprite.scale.set(1.35, h, 1);
        sprite.position.y = h / 2 + 0.02;
        sprite.renderOrder = 2;
        g.add(sprite);
      }
    }
    // 金圈：只有當前隊顯示，圈內透明（底盤已拿掉）
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.62, 0.74, 40),
      new THREE.MeshBasicMaterial({ color: 0xd4a017, side: THREE.DoubleSide, transparent: true, opacity: 0.95 }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.03; g.add(ring);
    g.userData.ring = ring;
    return { group: g, figure, sprite, texA, texB };
  }
  const pawns = [];
  for (let i = 0; i < 5; i++){
    const { group, figure, sprite, texA, texB } = makeCouple(PAWN_COLOR_KEYS[i]);
    group.position.set(-6.5, 0, -3.06);
    scene.add(group);
    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(1.5, 0.9),
      new THREE.MeshBasicMaterial({ map: pawnShadowTex, transparent: true, depthWrite: false, opacity: 0.85 }));
    shadow.rotation.x = -Math.PI / 2; shadow.position.set(-6.5, 0.02, -3.06);
    scene.add(shadow);
    pawns.push({ group, figure, sprite, texA, texB, shadow, frame: 0, frameT: 0,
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
    // 骰子滾動區＝當前隊人偶正下方（畫面下方＝+z 靠鏡頭那側，視角固定不轉），
    // 離人偶約 1.5（約 2/3 格距），不壓人偶、不壓格子；
    // 人偶在最底列時 z 夾在棋盤圖內（≤6.4），不掉出棋盤外。
    const cur = currentPawnWorld();
    return new THREE.Vector3(cur.x, 0.55, Math.min(cur.z + 1.5, 6.4));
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
  // 試煉提示只重用一個短暫的平面環，不為每一格建立常駐物件。
  const trialFlashMaterial = new THREE.MeshBasicMaterial({ color: 0x74839b,
    transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false });
  const trialFlash = new THREE.Mesh(new THREE.RingGeometry(0.68, 0.78, 48), trialFlashMaterial);
  trialFlash.rotation.x = -Math.PI / 2; trialFlash.position.y = -0.033;
  trialFlash.visible = false; trialFlash.renderOrder = 2; scene.add(trialFlash);
  let particleT = -1, beamT = -1, trialFlashT = -1;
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

  // ---- 自製輕量鏡頭：拖曳平移（視角固定約 34 度不轉）、滾輪縮放、跟隨人偶 ----
  const orbit = { theta: 0, phi: 0.98, radius: 20, tTheta: 0, tPhi: 0.98, tRadius: 20 };
  const orbitTarget = new THREE.Vector3(0, 0, 0.8);
  const followTarget = new THREE.Vector3(0, 0, 0.8);
  function homeRadius(){
    const a = viewport.clientWidth / Math.max(1, viewport.clientHeight);
    return a < 0.8 ? 31 : a < 1.1 ? 27 : 20;
  }
  // 聚焦半徑（跟隨人偶時的拉近距離，約為遠景 homeRadius 的一半）：
  // 手機直式 16、窄螢幕 14、桌機 12——人偶夠大、附近幾格也看得見。
  // 只在 follow-cam 期間把目標半徑設成這個值（updateCamera 會平滑拉近）；
  // 跟隨結束後半徑留在聚焦值（不彈回遠景），按「全景」才回遠景。
  function focusRadius(){
    const a = viewport.clientWidth / Math.max(1, viewport.clientHeight);
    return a < 0.8 ? 16 : a < 1.1 ? 14 : 12;
  }
  function resetCamera(){
    orbit.tTheta = 0; orbit.tPhi = 0.98; orbit.tRadius = homeRadius();
    orbitTarget.set(0, 0, 0.8); followTarget.set(0, 0, 0.8);
  }
  function updateCamera(dt){
    // 幀率無關的平滑（dt 是秒）：60fps 時約等於舊的 0.12／幀，慢機器（電視 9 FPS）也不會拖慢鏡頭
    const k = 1 - Math.exp(-dt * 8);
    orbit.theta += (orbit.tTheta - orbit.theta) * k;
    orbit.phi += (orbit.tPhi - orbit.phi) * k;
    orbit.radius += (orbit.tRadius - orbit.radius) * k;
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
    sun.castShadow = shadows;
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
  function animate(now){
    requestAnimationFrame(animate);
    const dt = Math.min((now - lastNow) / 1000, 0.1);
    lastNow = now;
    const t = now / 1000;
    // 封面還在時不跑 3D 迴圈、不渲染（畫布被開始畫面蓋住，渲染是純浪費電）；
    // rAF 照跑、dt 照更新，開始遊戲後第一幀就正常畫。
    if (startScreenEl && !startScreenEl.classList.contains('hidden')){
      return;
    }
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
          // 走路姿態：立體人偶以前傾＋左右擺動表現走路（幀數照算，供除錯 API）；
          // 萬一退回 Sprite，才走舊的兩幀輪換
          if (p.figure){
            if (st.walking){
              p.frameT += dt;
              if (p.frameT >= 0.18){ p.frameT = 0; p.frame = 1 - p.frame; }
              p.group.rotation.x = 0.07;
              p.group.rotation.z = Math.sin(p.hopPhase) * 0.05;
              p.group.rotation.y = 0;
            } else if (st.dancing){
              p.frame = 0; p.frameT = 0;
              p.group.rotation.x = 0;
              p.group.rotation.z = 0;
              p.group.rotation.y = Math.sin(t * 6) * 0.12;
            } else {
              p.frame = 0; p.frameT = 0;
              p.group.rotation.x = 0;
              p.group.rotation.y = 0;
              p.group.rotation.z = 0;
            }
          } else if (st.walking && p.sprite && p.texA && p.texB){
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
          // 人偶踩在棋盤插畫平面上，再疊加走路跳起／跳舞微動。
          const gh = groundHeightAt(p.group.position.x, p.group.position.z);
          let y = gh;
          if (dist > 0.005) y += Math.abs(Math.sin(p.hopPhase)) * 0.35;
          if (st.dancing && !st.walking) y += Math.sin(t * 6) * 0.06;
          p.group.position.y = y;
          // 跳舞搖擺（退回 Sprite 時才用材質旋轉；立體人偶已在上面轉身）
          if (p.sprite && !p.figure){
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

    if (trialFlashT >= 0){
      trialFlashT += dt;
      const k = Math.min(1, trialFlashT / 1.2);
      trialFlash.scale.setScalar(0.9 + 0.35 * k);
      trialFlashMaterial.opacity = (1 - k) * 0.8;
      if (k >= 1){ trialFlash.visible = false; trialFlashT = -1; }
    }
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

    // 鏡頭：跟隨中就跟著當前隊人偶並拉近（聚焦半徑），否則停在原地（雙指／拖曳可自由看）
    if (viewport.classList.contains('follow-cam')){
      const cur = currentPawnWorld();
      followTarget.set(cur.x, 0, cur.z);
      orbit.tRadius = focusRadius();
    }
    orbitTarget.lerp(followTarget, 1 - Math.exp(-dt * 3.5));
    updateCamera(dt);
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
      trialFlash.position.set(tiles[best].world.x, -0.033, tiles[best].world.z);
      trialFlash.scale.setScalar(0.9);
      trialFlashMaterial.opacity = 0.8;
      trialFlash.visible = true; trialFlashT = 0;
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
    dicePos: () => ({ x: diceMesh.position.x, y: diceMesh.position.y, z: diceMesh.position.z }),
    perf: () => ({ calls: renderer.info.render.calls, triangles: renderer.info.render.triangles,
      geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures }),
    pawnFrame: (i) => (pawns[i] ? pawns[i].frame : -1),
    pawnHasSprite: (i) => !!(pawns[i] && (pawns[i].figure || pawns[i].sprite)),
  };
  window.__cbgt3d = S;
  return S;
}
