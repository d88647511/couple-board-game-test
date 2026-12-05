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
  g.fillStyle = '#eee6d8'; g.fillRect(0, 0, 128, 128);
  g.strokeStyle = '#b88c60'; g.lineWidth = 6; g.strokeRect(4, 4, 120, 120);
  const pts = { 1: [[64, 64]], 2: [[38, 38], [90, 90]], 3: [[36, 36], [64, 64], [92, 92]],
    4: [[38, 38], [90, 38], [38, 90], [90, 90]],
    5: [[36, 36], [92, 36], [64, 64], [36, 92], [92, 92]],
    6: [[38, 32], [90, 32], [38, 64], [90, 64], [38, 96], [90, 96]] }[n];
  g.fillStyle = n === 1 ? '#d96f5d' : '#173c47';
  pts.forEach(([x, y]) => { g.beginPath(); g.arc(x, y, 12, 0, Math.PI * 2); g.fill(); });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

function fallbackBoardTexture(){
  const c = document.createElement('canvas'); c.width = 1024; c.height = 560;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 560);
  grad.addColorStop(0, '#0a1c2a'); grad.addColorStop(1, '#12313b');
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
function makeExtendedGroundTexture(_img, size){
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d');
  const bg = g.createLinearGradient(0, 0, size, size);
  bg.addColorStop(0, '#101f33'); bg.addColorStop(0.52, '#0b1a2c'); bg.addColorStop(1, '#081522');
  g.fillStyle = bg; g.fillRect(0, 0, size, size);
  const glow = g.createRadialGradient(size*.5, size*.5, size*.05, size*.5, size*.5, size*.72);
  glow.addColorStop(0, 'rgba(66,91,125,.28)'); glow.addColorStop(.5, 'rgba(25,46,71,.17)'); glow.addColorStop(1, 'rgba(4,12,21,0)');
  g.fillStyle = glow; g.fillRect(0, 0, size, size);
  const rng = mulberry32(20261205);
  for(let i=0;i<260;i++){
    const x=rng()*size,y=rng()*size,r=.45+rng()*1.25;
    g.globalAlpha=.16+rng()*.28;g.fillStyle=rng()>.64?'#e0c487':'#a8bed5';
    g.beginPath();g.arc(x,y,r,0,Math.PI*2);g.fill();
  }
  g.globalAlpha=1;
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

// 午夜藍底板貼圖：把格位留給獨立 2.5D 石格，只在底層繪製星塵、軌道與羅盤紋。
function makeBoardTexture(){
  const W=1536,H=Math.round(1536*13.19/24);
  const c=document.createElement('canvas');c.width=W;c.height=H;
  const g=c.getContext('2d');
  const bg=g.createLinearGradient(0,0,0,H);
  bg.addColorStop(0,'#203a59');bg.addColorStop(.5,'#19314d');bg.addColorStop(1,'#142941');
  g.fillStyle=bg;g.fillRect(0,0,W,H);
  const glow=g.createRadialGradient(W*.5,H*.5,4,W*.5,H*.5,W*.62);
  glow.addColorStop(0,'rgba(94,119,151,.38)');glow.addColorStop(.56,'rgba(49,75,107,.22)');glow.addColorStop(1,'rgba(5,13,22,0)');
  g.fillStyle=glow;g.fillRect(0,0,W,H);
  const rng=mulberry32(20261205);
  for(let i=0;i<280;i++){
    const x=rng()*W,y=rng()*H,r=.55+rng()*1.45;
    g.globalAlpha=.16+rng()*.33;g.fillStyle=rng()>.65?'#e5ca8e':'#b3c8dc';
    g.beginPath();g.arc(x,y,r,0,Math.PI*2);g.fill();
  }
  g.globalAlpha=1;
  const centers=Array.from(document.querySelectorAll('.space')).map(el=>{
    const idx=parseInt(el.dataset.index||'0',10),left=parseFloat(el.style.left)||0,top=parseFloat(el.style.top)||0;
    const w=parseFloat(el.style.width)||180,h=parseFloat(el.style.height)||130;
    return {idx,x:(left+w/2)/2400*W,y:((top+h/2)-165)/1319*H};
  }).filter(p=>p.idx<30).sort((a,b)=>a.idx-b.idx);
  if(centers.length>2){
    g.save();g.beginPath();centers.forEach((p,i)=>i?g.lineTo(p.x,p.y):g.moveTo(p.x,p.y));g.closePath();
    g.lineJoin='round';g.lineCap='round';g.strokeStyle='rgba(207,174,105,.22)';g.lineWidth=22;g.shadowColor='rgba(226,189,112,.34)';g.shadowBlur=18;g.stroke();
    g.shadowBlur=0;g.strokeStyle='rgba(232,204,145,.34)';g.lineWidth=2.4;g.setLineDash([8,19]);g.stroke();g.restore();
  }
  g.save();g.translate(W/2,H/2);
  [105,132,158].forEach((r,i)=>{g.beginPath();g.arc(0,0,r,0,Math.PI*2);g.strokeStyle=i===0?'rgba(219,188,120,.23)':'rgba(219,188,120,.14)';g.lineWidth=i===0?2:1;g.stroke();});
  for(let i=0;i<16;i++){const a=i*Math.PI/8,r1=140,r2=i%2?148:160;g.beginPath();g.moveTo(Math.cos(a)*r1,Math.sin(a)*r1);g.lineTo(Math.cos(a)*r2,Math.sin(a)*r2);g.strokeStyle='rgba(221,192,130,.25)';g.lineWidth=i%2?1:2;g.stroke();}
  g.restore();
  const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;return t;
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

// Deep navy horizon, with a subtle teal edge for the atlas scene.
function skyGradientTexture(base){
  const c = document.createElement('canvas'); c.width = 4; c.height = 256;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#07121e');
  grad.addColorStop(0.55, '#' + base.getHexString());
  grad.addColorStop(1, '#101f33');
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
  renderer.toneMappingExposure = 1.18;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  // Midnight Atlas sky: deep navy with a restrained blue-gray horizon.
  scene.background = skyGradientTexture(new THREE.Color(0x102139));
  scene.fog = new THREE.Fog(0x102139, 28, 68);
  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 120);

  scene.add(new THREE.HemisphereLight(0xb7c9da, 0x0a1421, 0.92));
  const sun = new THREE.DirectionalLight(0xffd5a0, 1.45);
  sun.position.set(7, 13, 5); sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.left = -15; sun.shadow.camera.right = 15;
  sun.shadow.camera.top = 15; sun.shadow.camera.bottom = -15;
  sun.shadow.camera.far = 40; sun.shadow.bias = -0.0006;
  scene.add(sun);
  const atlasRim = new THREE.PointLight(0xc29b55, 0.52, 24);
  atlasRim.position.set(-7, 7, -5); scene.add(atlasRim);

  // ---- 午夜藍星圖底板 + 獨立 2.5D 石格 ----
  const groundMat = new THREE.MeshStandardMaterial({ color: 0x0b1a2c, roughness: 0.94,
    transparent: true, alphaMap: groundRadialAlphaTexture() });
  const ground = new THREE.Mesh(new THREE.CircleGeometry(17, 64), groundMat);
  ground.rotation.x = -Math.PI / 2; ground.position.y = -0.14; ground.receiveShadow = true;
  scene.add(ground);
  function applyBoardArt(){
    const edge=new THREE.Color(0x091626);
    scene.background=skyGradientTexture(edge);scene.fog.color.copy(edge);
    groundMat.map=makeExtendedGroundTexture(null,1024);
    groundMat.color.set(0xffffff);groundMat.needsUpdate=true;
  }
  const boardMat = new THREE.MeshStandardMaterial({ map: fallbackBoardTexture(),
    roughness: 0.82, metalness: 0.08, emissive: 0x172a43, emissiveIntensity: 0.28,
    transparent: true, alphaMap: featherAlphaTexture() });
  boardMat.map.anisotropy=renderer.capabilities.getMaxAnisotropy();
  const board=new THREE.Mesh(new THREE.PlaneGeometry(24,13.19),boardMat);
  board.rotation.x=-Math.PI/2;board.position.y=-0.05;board.receiveShadow=true;scene.add(board);
  applyBoardArt();
  boardMat.map=makeBoardTexture();
  boardMat.map.anisotropy=renderer.capabilities.getMaxAnisotropy();
  boardMat.needsUpdate=true;

  // ---- Outer haze: dim teal clouds soften the board edge without bright patches ----
  // 棋盤是 24x13.19（x ±12、z ±6.6），底板是直徑 34 的圓（半徑 17）。
  // 內圈雲壓在棋盤邊線上（只探進棋盤不到半個單位，不蓋格子），
  // 外圈雲坐在圓形底板邊緣上、更大更淡，連底板自己的邊緣一起溶進天空。
  // 雲是平貼在地面上的水彩雲，跟畫裡的雲同一語彙；位置固定種子亂數，每次開都一樣。
  const cloudTex = cloudTexture();
  const cloudRng = mulberry32(20261204);
  function addCloud(x, z, size, opacity){
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(size, size * 0.72),
      new THREE.MeshBasicMaterial({ map: cloudTex, color: 0x8399b4,
        transparent: true, depthWrite: false, opacity: opacity * 0.24 }));
    m.rotation.x = -Math.PI / 2;
    m.rotation.z = cloudRng() * Math.PI;
    m.position.set(x, 0.06 + cloudRng() * 0.12, z);
    scene.add(m);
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

  // 格位仍由既有 DOM / data-index 提供；本段只建立對應的 2.5D 外觀，不參與遊戲規則。
  const tiles=[];
  const spaceEls=Array.from(document.querySelectorAll('.space'));
  spaceEls.forEach((el)=>{
    const idx=parseInt(el.dataset.index||'0',10),left=parseFloat(el.style.left)||0,top=parseFloat(el.style.top)||0;
    const w=parseFloat(el.style.width)||180,h=parseFloat(el.style.height)||130;
    const cx=left+w/2,cy=top+h/2,type=spaceTypeFromElement(el),world=boardPointToWorld(cx,cy);
    const rot=parseFloat(el.style.getPropertyValue('--tile-rot'))||0;
    const name=el.querySelector('.space-name')?.textContent.replace(/\s+/g,' ').trim()||'';
    tiles[idx]={type,index:idx,world,rot,width:w/100,height:h/100,name};
  });

  const stonePalette={
    cream:0x4d6a89,memory:0x55738f,god:0xa88a50,trial:0x35475f,
    event:0x5b7694,gift:0x5c6f89,love:0x416688,fun:0x567a78,
    start:0xc09d5b,goal:0xd6bb78,
  };
  function tileLabelTexture(tile){
    const c=document.createElement('canvas');c.width=512;c.height=320;
    const g=c.getContext('2d');
    const gold=['god','start','goal'].includes(tile.type);
    const ink=gold?'#172338':'#f4ecd9';
    const accent=gold?'#f0d998':'#dfc783';
    g.save();g.textAlign='center';g.textBaseline='middle';g.lineJoin='round';
    g.shadowColor='rgba(3,9,16,.8)';g.shadowBlur=8;
    if(tile.index===0){
      g.font='900 68px "Noto Sans TC","Microsoft JhengHei",sans-serif';g.lineWidth=7;g.strokeStyle='rgba(5,12,20,.65)';g.fillStyle=ink;
      g.strokeText('START',256,152,430);g.fillText('START',256,152,430);
      g.font='700 22px sans-serif';g.fillStyle=accent;g.fillText('BEGIN YOUR JOURNEY',256,222,440);
    }else if(tile.index===30){
      g.font='900 104px Georgia,serif';g.lineWidth=9;g.strokeStyle='rgba(5,12,20,.6)';g.fillStyle=ink;
      g.strokeText('LOVE',256,130,430);g.fillText('LOVE',256,130,430);
      g.font='800 54px "Noto Sans TC","Microsoft JhengHei",sans-serif';g.fillStyle=accent;g.fillText('終點',256,224,300);
    }else{
      g.font='700 44px sans-serif';g.fillStyle=accent;g.fillText(String(tile.index).padStart(2,'0'),256,84);
      const max=tile.name.length>4?64:84;g.font=`800 ${max}px "Noto Sans TC","Microsoft JhengHei",sans-serif`;
      g.lineWidth=8;g.strokeStyle='rgba(4,11,19,.62)';g.fillStyle=ink;
      g.strokeText(tile.name,256,184,450);g.fillText(tile.name,256,184,450);
      g.beginPath();g.moveTo(160,250);g.lineTo(352,250);g.strokeStyle=gold?'rgba(38,40,43,.35)':'rgba(230,204,143,.44)';g.lineWidth=3;g.stroke();
    }
    g.restore();
    const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=4;return t;
  }
  function pebbleShape(width,height,seed,round){
    const rx=width/2,ry=height/2,shape=new THREE.Shape();
    if(round){shape.absellipse(0,0,rx*.88,ry*.88,0,Math.PI*2,false,0);return shape;}
    const a=.025*Math.sin(seed*2.13),b=.022*Math.cos(seed*1.71);
    shape.moveTo(-rx*.72,-ry*.96);
    shape.bezierCurveTo(-rx*(1.03+a),-ry*.86,-rx*(1.08-b),ry*.05,-rx*.82,ry*.58);
    shape.bezierCurveTo(-rx*.55,ry*(1.04+a),rx*.12,ry*(1.02-b),rx*.61,ry*.82);
    shape.bezierCurveTo(rx*(1.07-b),ry*.57,rx*(1.02+a),-ry*.15,rx*.82,-ry*.57);
    shape.bezierCurveTo(rx*.53,-ry*(1.04-b),-rx*.16,-ry*(1.02+a),-rx*.72,-ry*.96);
    shape.closePath();return shape;
  }
  const tileMeshes=[];
  tiles.forEach((tile,i)=>{
    if(!tile)return;
    const isGoal=i===30,w=isGoal?2.32:Math.max(1.5,tile.width),h=isGoal?2.32:Math.max(1.08,tile.height);
    const shape=pebbleShape(w,h,i,isGoal);
    const geometry=new THREE.ExtrudeGeometry(shape,{depth:.105,bevelEnabled:true,bevelSegments:3,steps:1,bevelSize:.045,bevelThickness:.035,curveSegments:12});
    geometry.computeVertexNormals();
    const color=stonePalette[tile.type]||stonePalette.cream;
    const top=new THREE.MeshStandardMaterial({color,roughness:tile.type==='god'||isGoal?.43:.62,metalness:tile.type==='god'||isGoal?.22:.08});
    const side=new THREE.MeshStandardMaterial({color:isGoal?0x725d35:tile.type==='trial'?0x111c2a:0x182a40,roughness:.68,metalness:.16});
    const stone=new THREE.Mesh(geometry,[top,side]);
    stone.rotation.x=-Math.PI/2;stone.rotation.y=-THREE.MathUtils.degToRad(tile.rot);
    stone.position.set(tile.world.x,-.05,tile.world.z);stone.castShadow=true;stone.receiveShadow=true;
    scene.add(stone);tileMeshes.push(stone);
    const labelMat=new THREE.MeshBasicMaterial({map:tileLabelTexture(tile),transparent:true,depthWrite:false,toneMapped:false,side:THREE.DoubleSide});
    const labelW=isGoal?1.98:1.64,labelH=isGoal?1.24:1.08;
    const label=new THREE.Mesh(new THREE.PlaneGeometry(labelW,labelH),labelMat);
    label.rotation.x=-Math.PI/2;label.position.set(tile.world.x,.092,tile.world.z);label.renderOrder=4;scene.add(label);
    if(isGoal||i===0){
      const ring=new THREE.Mesh(new THREE.RingGeometry(isGoal?1.02:.79,isGoal?1.085:.85,64),new THREE.MeshBasicMaterial({color:0xe3c47f,transparent:true,opacity:.78,side:THREE.DoubleSide,depthWrite:false}));
      ring.rotation.x=-Math.PI/2;ring.position.set(tile.world.x,.096,tile.world.z);ring.renderOrder=3;scene.add(ring);
    }
  });

  // Pawns rest at the top of the raised stone surface; movement still follows DOM coordinates.
  function groundHeightAt(){ return 0.085; }

  // ---- Low-poly couple pawns: reusable mesh characters on team-color bases ----
  // All group positions still mirror #pieceN; only the visual model is replaced.
  const PAWN_TEAM_COLORS = [0xe36f63, 0x48a6c8, 0x48ad88, 0xe0b24f, 0xa78bd0];
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xf0c5a4, roughness: 0.78 });
  const hairMats = [0x2b2730, 0x493343].map(color => new THREE.MeshStandardMaterial({ color, roughness: 0.84 }));
  const goldTrimMat = new THREE.MeshStandardMaterial({ color: 0xd6b66e, metalness: 0.58, roughness: 0.34 });
  function makeFigure(teamColor, partner){
    const root = new THREE.Group();
    const body = new THREE.Group(); root.add(body);
    const outfitColor = new THREE.Color(teamColor).lerp(new THREE.Color(partner ? 0xcab06d : 0x41668a), 0.24);
    const outfitMat = new THREE.MeshStandardMaterial({ color: outfitColor, roughness: 0.58, metalness: 0.04 });
    const torsoGeo = partner
      ? new THREE.CylinderGeometry(0.14, 0.2, 0.29, 8)
      : new THREE.CylinderGeometry(0.16, 0.19, 0.34, 8);
    const torso = new THREE.Mesh(torsoGeo, outfitMat);
    torso.position.y = partner ? 0.39 : 0.41; torso.castShadow = true; body.add(torso);
    if (partner){
      const skirt = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.22, 0.22, 8), outfitMat);
      skirt.position.y = 0.24; skirt.castShadow = true; body.add(skirt);
    }
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.15, 12, 8), skinMat);
    head.position.set(0, 0.67, 0.015); head.castShadow = true; body.add(head);
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.158, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), hairMats[partner ? 1 : 0]);
    hair.position.set(0, 0.70, 0.005); hair.castShadow = true; body.add(hair);
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0x25313a });
    [-0.046, 0.046].forEach(x => {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.014, 6, 5), eyeMat);
      eye.position.set(x, 0.665, 0.151); body.add(eye);
    });
    const armGeo = new THREE.CylinderGeometry(0.035, 0.04, 0.22, 6);
    const armL = new THREE.Mesh(armGeo, outfitMat), armR = new THREE.Mesh(armGeo, outfitMat);
    armL.position.set(-0.19, 0.39, 0); armR.position.set(0.19, 0.39, 0);
    armL.rotation.z = -0.55; armR.rotation.z = 0.55;
    [armL, armR].forEach(m => { m.castShadow = true; body.add(m); });
    const legMat = new THREE.MeshStandardMaterial({ color: 0x34424b, roughness: 0.8 });
    const legGeo = new THREE.CylinderGeometry(0.045, 0.052, 0.18, 6);
    const legL = new THREE.Mesh(legGeo, legMat), legR = new THREE.Mesh(legGeo, legMat);
    legL.position.set(-0.075, 0.14, 0); legR.position.set(0.075, 0.14, 0);
    [legL, legR].forEach(m => { m.castShadow = true; body.add(m); });
    root.position.set(partner ? 0.21 : -0.21, 0.15, 0);
    root.scale.setScalar(partner ? 1.14 : 1.18);
    return { root, body, armL, armR, legL, legR };
  }
  function shadowTexture(){
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(64, 64, 4, 64, 64, 62);
    grad.addColorStop(0, 'rgba(2,10,17,0.52)');
    grad.addColorStop(1, 'rgba(2,10,17,0)');
    g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
  }
  const pawnShadowTex = shadowTexture();
  function makeCouple(teamColor){
    const g = new THREE.Group();
    const baseMat = new THREE.MeshStandardMaterial({ color: teamColor, metalness: 0.36, roughness: 0.42 });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.51, 0.56, 0.14, 28), baseMat);
    base.position.y = 0.07; base.castShadow = true; base.receiveShadow = true; g.add(base);
    const trim = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.018, 6, 32), goldTrimMat);
    trim.rotation.x = -Math.PI / 2; trim.position.y = 0.145; g.add(trim);
    // Active-team halo retains the existing active-state class behavior.
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.62, 0.74, 40),
      new THREE.MeshBasicMaterial({ color: 0xf0c888, side: THREE.DoubleSide, transparent: true, opacity: 0.95 }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.045; g.add(ring);
    g.userData.ring = ring;
    const characters = [makeFigure(teamColor, false), makeFigure(teamColor, true)];
    characters.forEach(c => g.add(c.root));
    return { group: g, characters };
  }
  const pawns = [];
  for (let i = 0; i < 5; i++){
    const { group, characters } = makeCouple(PAWN_TEAM_COLORS[i]);
    group.position.set(-6.5, 0, -3.06);
    scene.add(group);
    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(1.5, 0.9),
      new THREE.MeshBasicMaterial({ map: pawnShadowTex, transparent: true, depthWrite: false, opacity: 0.85 }));
    shadow.rotation.x = -Math.PI / 2; shadow.position.set(-6.5, 0.02, -3.06);
    scene.add(shadow);
    pawns.push({ group, characters, shadow, frame: 0, frameT: 0,
      target: new THREE.Vector3(-6.5, 0, -3.06), hopPhase: 0, snapped: false });
  }

  // ---- Dice: true 3D cube, warm ivory faces and restrained dark pips ----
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
  // 試煉提示只重用一個短暫的平面環，不為每一格建立常駐物件。
  const trialFlashMaterial = new THREE.MeshBasicMaterial({ color: 0x74839b,
    transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false });
  const trialFlash = new THREE.Mesh(new THREE.RingGeometry(0.68, 0.78, 48), trialFlashMaterial);
  trialFlash.rotation.x = -Math.PI / 2; trialFlash.position.y = 0.105;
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
  const orbit = { theta: 0, phi: 0.75, radius: 22.5, tTheta: 0, tPhi: 0.75, tRadius: 22.5 };
  const orbitTarget = new THREE.Vector3(0, 0, 0.8);
  const followTarget = new THREE.Vector3(0, 0, 0.8);
  function homeRadius(){
    const a = viewport.clientWidth / Math.max(1, viewport.clientHeight);
    return a < 0.8 ? 43 : a < 1.1 ? 28 : 22.5;
  }
  function resetCamera(){
    orbit.tTheta = 0; orbit.tPhi = 0.75; orbit.tRadius = homeRadius();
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
  // 雙指捏合＝縮放（跟滾輪同一範圍 8–46）：兩指落下不觸發平移，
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
      if (d > 0) orbit.tRadius = THREE.MathUtils.clamp(pinch.startRadius * pinch.startDist / d, 8, 46);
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
    orbit.tRadius = THREE.MathUtils.clamp(orbit.tRadius * Math.exp(e.deltaY * 0.001), 8, 46);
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
          // Keep the established walk cadence while animating the 3D limbs.
          if (st.walking){
            p.frameT += dt;
            if (p.frameT >= 0.18){
              p.frameT = 0;
              p.frame = 1 - p.frame;
            }
          } else if (p.frame !== 0){
            p.frame = 0; p.frameT = 0;
          }
          p.characters.forEach((ch, j) => {
            const phase = t * 10 + j * Math.PI;
            const gait = st.walking ? Math.sin(phase) : 0;
            ch.body.rotation.z = st.dancing && !st.walking ? Math.sin(t * 6 + j) * 0.055 : gait * 0.045;
            ch.armL.rotation.z = -0.55 + gait * 0.38;
            ch.armR.rotation.z = 0.55 - gait * 0.38;
            ch.legL.rotation.x = gait * 0.3;
            ch.legR.rotation.x = -gait * 0.3;
            ch.root.rotation.y = st.dancing && !st.walking ? Math.sin(t * 6 + j) * 0.08 : 0;
          });
          // 人偶踩在棋盤插畫平面上，再疊加走路跳起／跳舞微動。
          const gh = groundHeightAt(p.group.position.x, p.group.position.z);
          let y = gh;
          if (dist > 0.005) y += Math.abs(Math.sin(p.hopPhase)) * 0.35;
          if (st.dancing && !st.walking) y += Math.sin(t * 6) * 0.06;
          p.group.position.y = y;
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
      trialFlash.position.set(tiles[best].world.x, 0.105, tiles[best].world.z);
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
    pawnFrame: (i) => (pawns[i] ? pawns[i].frame : -1),
    // Legacy diagnostic alias: a rendered 3D pawn model is still present.
    pawnHasSprite: (i) => !!(pawns[i] && pawns[i].characters && pawns[i].characters.length),
  };
  window.__cbgt3d = S;
  return S;
}
