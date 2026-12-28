import { initializeApp } from "./vendor/firebase-app.js";
import { getDatabase, ref, set, onValue, remove, runTransaction } from "./vendor/firebase-database.js"; // D14: remove 用於新遊戲／返回大廳清 Firebase 舊房間
const firebaseConfig = {
  apiKey: "AIzaSyBg-YvvfUNvJNDYlzyd2bA0MuWXotvz5sg",
  authDomain: "couple-board-game.firebaseapp.com",
  databaseURL: "https://couple-board-game-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "couple-board-game",
  storageBucket: "couple-board-game.firebasestorage.app",
  messagingSenderId: "133501507868",
  appId: "1:133501507868:web:17396fe377a37fe83302d9"
};

const app = initializeApp(firebaseConfig);
const db = getDatabase(app);

const applauseSound = new Audio("Applause.mp3");
applauseSound.volume = 0.8;

function playConfetti() {

    if (typeof confetti === "undefined") return;

    const myConfetti = confetti.create(null, {
        resize: true,
        useWorker: true
    });

    myConfetti({
        particleCount: 180,
        spread: 120,
        origin: { y: 0.6 },
        zIndex: 99999
    });

}
console.log("✅ Firebase Ready");
window.__cbgtReady = true; // D1：主程式模組（含本地 vendor Firebase SDK）已載入，index.html 看門狗據此判斷

// D7：連線狀態橫幅（與 D1 共用同一個 #connBanner 元素／樣式）
const connBanner = document.getElementById("connBanner");
function showConnBanner(msg) { if (!connBanner) return; connBanner.textContent = msg; connBanner.hidden = false; }
function hideConnBanner() { if (!connBanner) return; connBanner.hidden = true; }
hideConnBanner(); // 清掉看門狗可能已顯示的誤報；.info/connected 監聽隨即會依實際連線狀態再決定
onValue(ref(db, ".info/connected"), (snap) => {
    if (snap.val() === true) { hideConnBanner(); }
    else { showConnBanner("🔴 連線中斷：題目與遙控可能無法同步，請檢查網路；可先改口頭作答繼續遊戲"); }
}, (err) => { console.warn("連線狀態監聽失敗", err); showConnBanner("🔴 連線中斷：題目與遙控可能無法同步，請檢查網路；可先改口頭作答繼續遊戲"); });
window.addEventListener("offline", () => { showConnBanner("🔴 連線中斷：題目與遙控可能無法同步，請檢查網路；可先改口頭作答繼續遊戲"); });
window.addEventListener("online", () => { hideConnBanner(); });

// D2：Firebase 伺服器時間校正（.info/serverTimeOffset，毫秒；賓客手機時鐘不準也不影響 deadline）
// offset 未讀到前 serverTimeOffset 為 0，先用本地時間當備援，不擋流程。
let serverTimeOffset = 0;
onValue(ref(db, ".info/serverTimeOffset"), (snap) => {
    const v = snap.val();
    if (typeof v === "number") serverTimeOffset = v;
}, (err) => { console.warn("讀取伺服器時間差失敗，改用本地時間", err); });
function serverNow() { return Date.now() + serverTimeOffset; }
// 監聽手機是否要求擲骰
let lastRollTimestamp = 0;
let isFirstRollLoad = true;
onValue(ref(db, "remote/roll"), (snapshot) => {

    const val = snapshot.val();
    if (isFirstRollLoad) {
        // 忽略首次載入的現有值，避免自動觸發擲骰
        if (typeof val === "number") {
            lastRollTimestamp = val;
        }
        isFirstRollLoad = false;
        return;
    }
    if (typeof val === "number" && val > lastRollTimestamp) {
        lastRollTimestamp = val;
        console.log("📱 手機要求擲骰:", val);
        document.getElementById("rollBtn").click();
    }

});

// host/* 首次載入防護：onValue 訂閱時會立刻以現值觸發一次，
// 若該值殘留為 true 會誤觸發；比照 remote/roll 的 isFirstRollLoad，
// 每個 host 路徑第一次收到現值時忽略，之後的 true 才觸發。
const hostFirstLoad = new Set();

// D3：host/* 改時間戳防重放（學 remote/roll 的做法）：host.html 每次寫 Date.now()，
// 這裡只處理比已記錄更大的時間戳；斷線重連時舊值不再觸發。hostFirstLoad 首次載入防護保留。
const hostLastTs = {};
function onHostCommand(path, action) {
    onValue(ref(db, path), (snapshot) => {
        if (!hostFirstLoad.has(path)) {
            hostFirstLoad.add(path);
            const v = snapshot.val();
            if (typeof v === "number") hostLastTs[path] = v;
            return;
        }
        const v = snapshot.val();
        // 2026-12-18：改為「值有變就觸發」，避免手機與主畫面時鐘不一致時
        // 新時間戳比已記錄的小、指令被吞掉（遠端遙控失效）
        if (typeof v === "number" && v !== hostLastTs[path]) {
            hostLastTs[path] = v;
            action();
        }
    });
}

onHostCommand("host/start", () => {
    document.getElementById("startAnswerBtn").click();

});
onHostCommand("host/score", () => {
    // 2026-12-18 Peng：主控「加分」＝揭曉頁粉紅「計分」鈕，關揭曉頁回題目頁選 +1/+2
    const reveal = document.getElementById("revealOverlay");
    if(reveal && reveal.classList.contains("show")){
        document.getElementById("revealScoreBtn").click();
    }
});
onHostCommand("host/score1", () => {
    const reveal = document.getElementById("revealOverlay");
    if(reveal) reveal.classList.remove("show");
    document.getElementById("correctBtn").click();

});
onHostCommand("host/score2", () => {
    const reveal = document.getElementById("revealOverlay");
    if(reveal) reveal.classList.remove("show");
    document.getElementById("excellentBtn").click();

});
onHostCommand("host/close", () => {
    // 隨機事件彈窗開著時，「關閉題目」先關事件並執行前進／後退
    if(window.__pendingEventClose){ window.__pendingEventClose(); return; }
    // 2026-12-18 Peng 實測：揭曉頁按關閉題目不會消失——揭曉層也要一起關
    const reveal = document.getElementById("revealOverlay");
    if(reveal) reveal.classList.remove("show");
    document.getElementById("closeQuestionBtn").click();

});
onHostCommand("host/next", () => {
    document.getElementById("nextBtn").click();

});
onHostCommand("host/undo", () => {
    document.getElementById("undoBtn").click();

});
onHostCommand("host/winner", () => {
    document.getElementById("winnerBtn").click();

});
onHostCommand("host/cheer", () => {
    applauseSound.currentTime = 0;
    applauseSound.play();

    playConfetti();

});
onHostCommand("host/bgm", () => {
    document.getElementById("musicBtn").click();

});
onHostCommand("host/roll", () => {
    document.getElementById("rollBtn").click();

});
onHostCommand("host/rules", () => {
    document.getElementById("rulesBtn").click();

});
onHostCommand("host/blessing", () => {
    // 2026-12-18 Peng：主控「領受祝福」（原規則鈕位置）＝遇見神揭曉頁按鈕，
    // 關答案頁、直接 +2、自動下一隊
    receiveBlessing();
});
onHostCommand("host/showq", () => {
    // 原 qBtn 邏輯：把目前題目顯示在全螢幕題目層（qBtn 已隨底部列移除）
    // C6：同時設 pendingQuestion，否則之後按「開始作答」會被守衛擋下；
    // 並切回作答階段按鈕（開始作答＋關閉），避免停在上次的計分按鈕
    if(pendingKind()==="trial"){ presentTrialQuestion(); return; }
    if(!questionOverlay.classList.contains("show")){
        overlayQuestion.textContent=questionBox.textContent;
        pendingQuestion=questionBox.textContent;
        setQuestionButtonsForAnswer();
        questionOverlay.classList.add("show");
    }

});
onHostCommand("host/trialFail", () => {
    showRepairVerse();

});
onHostCommand("host/repair", () => {
    hideRepairVerse();

});
onHostCommand("host/globalStart", () => { globalEarlyStart(); });
onHostCommand("host/globalCancel", () => { cancelGlobalEvent(); });
onHostCommand("host/globalBonus", () => { globalBonusTime(); });
onHostCommand("host/trialSuccess", () => {
    // 2026-12-18 Peng：主控判定試煉成功——日出過場後換下一隊
    showTrialSuccess();

});
// ===============================
// 夫妻人生旅程
// script.js (Part 1)
// ===============================

// -------------------------------
// 地圖資料（大型 S 型蜿蜒地圖）
// -------------------------------

const BOARD_W = 2400;
const BOARD_H = 1650;

// ---------- CSS 3D 傾斜投影（與 style.css 的 rotateX(45deg) + perspective 對應） ----------
// 正交部分：傾斜後畫面上的 y = 825 + (y - 825) * cos45，x 不變。
// 透視（1800px）會再讓近處略大、遠處略小，cos45 仍是很好的近似值。
const TILT_DEG = 45;
const TILT_COS = Math.cos(TILT_DEG * Math.PI / 180); // ≈ 0.7071
const TILT_ORIGIN_Y = BOARD_H / 2;                   // 825
const BOARD_PH = BOARD_H * TILT_COS;                 // 傾斜後棋盤畫面高度 ≈ 1167
const BOARD_PT = (BOARD_H - BOARD_PH) / 2;           // 傾斜後棋盤頂部留白 ≈ 242
function projectY(y){ return TILT_ORIGIN_Y + (y - TILT_ORIGIN_Y) * TILT_COS; }
function unprojectY(y){ return TILT_ORIGIN_Y + (y - TILT_ORIGIN_Y) / TILT_COS; }

// ───────────────────────────────
// 自然彎曲的橢圓旅程（參考圖：石板沿橢圓弧線排列，不再是整齊蛇形）
// 0–29 沿橢圓一圈（START 在左上方，順時針），LOVE(30) 在橢圓中心。
// 背景的綠色底圖與樹木已拿掉，棋盤直接落在天空底色上。
// ───────────────────────────────
const OVAL_CX = 1200, OVAL_CY = 825;       // 橢圓中心（棋盤 2400×1650 的中心）
// 兩圈橢圓旅程（設計圖：外圈＋內圈，向內螺旋到 LOVE）
// 外圈 0–19（START 在左上方 225°，周長約 3974，間距約 199）
// 內圈 20–29（起點 207°，接在外圈 19 號格附近，周長約 2193，間距約 219）
const OUTER = {rx:760, ry:490, n:20, startDeg:225};
const INNER = {rx:420, ry:270, n:10, startDeg:207};

// 橢圓弧長取樣表（等弧長放格，間距才會平均）
function ovalTable(rx, ry, samples){
    const cum=[0];
    for(let k=1;k<=samples;k++){
        const a0=(k-1)/samples*2*Math.PI, a1=k/samples*2*Math.PI;
        const x0=rx*Math.cos(a0), y0=ry*Math.sin(a0);
        const x1=rx*Math.cos(a1), y1=ry*Math.sin(a1);
        cum.push(cum[k-1]+Math.hypot(x1-x0,y1-y0));
    }
    return {cum, perim:cum[samples], samples};
}
function ovalAngleAt(tab, len){
    const perim=tab.perim;
    len=((len%perim)+perim)%perim;
    let lo=0, hi=tab.samples;
    while(lo<hi){ const mid=(lo+hi)>>1; if(tab.cum[mid]<len) lo=mid+1; else hi=mid; }
    const i=Math.max(1,lo);
    const l0=tab.cum[i-1], l1=tab.cum[i];
    const f=l1>l0?(len-l0)/(l1-l0):0;
    return ((i-1+f)/tab.samples)*2*Math.PI;
}
function ovalStartLen(tab, deg){
    const frac=(deg*Math.PI/180)/(2*Math.PI);
    const idx=frac*tab.samples;
    const i0=Math.floor(idx), f=idx-i0;
    return tab.cum[i0]+(tab.cum[Math.min(i0+1,tab.samples)]-tab.cum[i0])*f;
}
function ovalLoopPoints(loop){
    const tab=ovalTable(loop.rx, loop.ry, 720);
    const startLen=ovalStartLen(tab, loop.startDeg);
    const step=tab.perim/loop.n;
    const pts=[];
    for(let i=0;i<loop.n;i++){
        const a=ovalAngleAt(tab, startLen+i*step);
        pts.push({
            x: Math.round(OVAL_CX+loop.rx*Math.cos(a)),
            y: Math.round(OVAL_CY+loop.ry*Math.sin(a)),
            _a: a, _rx: loop.rx, _ry: loop.ry
        });
    }
    return pts;
}
// 站點：改用圖片量測座標（2026-11-29，圖先行）
// 先做出一張空白棋盤圖（水彩風、無字無圖示），再用 visual grounding 量出 57 顆鵝卵石，
// 取外圈 20 顆＋內圈 10 顆（均勻取樣），對到棋盤圖 2400×1319 的位置；LOVE 在圖中心愛心。
// sPoints[i] 是第 i 格的中心（board 座標），rot 是路徑切線角。
const sPoints = BOARD_IMG_PTS.map(p=>({x:p.x, y:p.y, _a:0, _rx:0, _ry:0, _rot:p.rot}));

// 每格切線角（格子長軸順著路徑）與鵝卵石造型（依 index 固定，穩定不跳動）
function tileTangent(i){
    return sPoints[i]._rot||0;
}
function tileShape(i){
    // 圖先行版：圖上的鵝卵石比原本的格子扁小（約 172×126），格子盒要縮到石頭內，
    // 否則數字/圖示/名稱會溢出石頭上下緣
    if(i===0) return {cls:"shape-start", len:180, wid:130};
    if(i===30) return {cls:"shape-love", len:240, wid:240};
    return {cls:"shape-oval", len:180, wid:130};
}

// 格子資料：固定題目模式（index 0 = START, index 30 = GOAL）
const spaceDefs = [
    {index:0,  name:"START",     type:"start"},
    {index:1,  name:"甜蜜回憶",  type:"memory",  question:"第一次約會的地點是？"},
    {index:2,  name:"初次相遇",  type:"memory",  question:"你們第一次認識的時間或場合是什麼？"},
    {index:3,  name:"第一次約會", type:"memory",  question:"第一次約會做了什麼事情？"},
    {index:4,  name:"物資補給",  type:"supply"},
    {index:5,  name:"遇見神",    type:"god",     blessing:true},
    {index:6,  name:"隨機事件",  type:"event"},
    {index:7,  name:"驚喜時刻",  type:"gift",    question:"老公最想收到的生日禮物是什麼（除了耶穌）？"},
    {index:8,  name:"全領域",    type:"global"},
    {index:9,  name:"生活觀察",  type:"fun",     question:"老公的體重是多少？"},
    {index:10, name:"溝通練習",  type:"love",    question:"你覺得維持婚姻最重要的是什麼？"},
    {index:11, name:"婚姻試煉",  type:"trial",   trial:true},
    {index:12, name:"攜手同行",  type:"love",    question:"你最欣賞另一半的一個特質是什麼？"},
    {index:13, name:"物資補給",  type:"supply"},
    {index:14, name:"隨機事件",  type:"event"},
    {index:15, name:"遇見神",    type:"god",     blessing:true},
    {index:16, name:"珍惜彼此",  type:"gift",    question:"老婆最想收到的生日禮物是什麼（除了耶穌）？"},
    {index:17, name:"旅行冒險",  type:"memory",  question:"最想一起去完成的一趟旅行是哪裡？"},
    {index:18, name:"全領域",    type:"global"},
    {index:19, name:"婚姻試煉",  type:"trial",   trial:true},
    {index:20, name:"未來計畫",  type:"love",    question:"要在台灣的哪個城市退休？"},
    {index:21, name:"物資補給",  type:"supply"},
    {index:22, name:"隨機事件",  type:"event"},
    {index:23, name:"遇見神",    type:"god",     blessing:true},
    {index:24, name:"婚姻試煉",  type:"trial",   trial:true},
    {index:25, name:"永恆回憶",  type:"memory",  question:"一人用一句話形容另一半，另一半猜猜自己被形容的是什麼。"},
    {index:26, name:"婚姻試煉",  type:"trial",   trial:true},
    {index:27, name:"遇見神",    type:"god",     blessing:true},
    {index:28, name:"婚姻試煉",  type:"trial",   trial:true},
    {index:29, name:"遇見神",    type:"god",     blessing:true},
    {index:30, name:"LOVE 終點", type:"goal"}
];

const spaces = spaceDefs.map((def,i)=>({
    type: def.type,
    question: def.question,
    trial: def.trial,
    blessing: def.blessing,
    name: def.name,
    x: Math.round(sPoints[i].x - 41),
    y: Math.round(sPoints[i].y - 41),
    rot: Math.round(tileTangent(i)*10)/10,
    shape: tileShape(i)
}));


// -------------------------------
// 婚姻試煉共用題庫（踩到 trial 格時隨機抽一題）
// -------------------------------

const trialQuestions = [
    "請共同從兩邊一起吃巧克力棒，中途不能斷掉",
    "老公喝水說出提示詞，老婆必須猜出來",
    "兩人共同五連拍，姿勢不可重複",
    "老婆公主抱老公3秒",
    "兩人閉眼睛站在一起，一人出一隻手比一個大愛心，10秒內成功",
    "兩人背靠背手臂互勾，合作完成3次起立坐下，過程中不能放開手"
];

const godQuestions = [
    "分享一件你覺得神帶領你們相遇的事情",
    "分享另一半身上一個讓你感受到神愛的地方",
    "回想婚姻旅程中一件值得感恩的事情",
    "請為另一半祝福禱告一句話",
    "一起說出對未來家庭的祝福與盼望"
];

// -------------------------------
// 隨機事件池（夫妻小孩主題，踩到事件格時抽一題）
// effect: skip＝下一輪自動跳過 / move＝自動前進或後退 N 格 / reroll＝再擲一次
// -------------------------------
const randomEvents = [
    {kind:"bad",  title:"出門前小孩烙賽",     text:"出門前一秒，小孩突然烙賽，衣服褲子全換，約會直接泡湯。",                 effect:{type:"skip"},            effectText:"效果：本回合行動取消，下一輪自動跳過"},
    {kind:"bad",  title:"老公遲到大吵一架",   text:"老公說好要接小孩，卻遲到半小時，老婆氣到大吵一架。",                     effect:{type:"move", amount:-2},  effectText:"效果：退兩格"},
    {kind:"bad",  title:"小孩把口紅畫滿牆",   text:"老婆最愛的口紅被小孩拿來畫牆，夫妻哭笑不得，清了半天。",                 effect:{type:"move", amount:-1},  effectText:"效果：退一格"},
    {kind:"good", title:"小孩第一次叫爸爸媽媽", text:"小孩突然開口叫了一聲「爸爸」，夫妻感動到不行，覺得一切都值得了。",         effect:{type:"move", amount:2},   effectText:"效果：前進兩格"},
    {kind:"good", title:"難得兩人世界",       text:"小孩終於睡著了，夫妻難得可以好好約會、說說話。",                         effect:{type:"reroll"},          effectText:"效果：再擲一次"},
    {kind:"good", title:"全家出遊大成功",     text:"全家一起出遊，小孩玩得超開心，照片拍了一百張。",                         effect:{type:"move", amount:1},   effectText:"效果：前進一格"}
];
let lastEventIdx = -1; // 避免連續兩次抽到同一個事件
function drawRandomEvent(){
    // 好壞機率各半
    const kind = Math.random() < 0.5 ? "good" : "bad";
    let pool = randomEvents.map((e,i)=>i).filter(i=>randomEvents[i].kind===kind && i!==lastEventIdx);
    if(pool.length===0) pool = randomEvents.map((e,i)=>i).filter(i=>randomEvents[i].kind===kind);
    const idx = pool[Math.floor(Math.random()*pool.length)];
    lastEventIdx = idx;
    return randomEvents[idx];
}

// -------------------------------
// 婚姻修復經文庫
// -------------------------------

const repairVerses = [
    {text:"「兩個人總比一個人好……三股合成的繩子，不容易折斷。」",ref:"傳道書 4:9、12"},
    {text:"「若是跌倒，這人可以扶起他的同伴。」",ref:"傳道書 4:10"},
    {text:"「你們各人的重擔要互相擔當，如此，就完全了基督的律法。」",ref:"加拉太書 6:2"},
    {text:"「總要彼此包容，彼此饒恕。」",ref:"歌羅西書 3:13"},
    {text:"「用愛心互相寬容……竭力保守聖靈所賜合而為一的心。」",ref:"以弗所書 4:2–3"},
    {text:"「愛弟兄，要彼此親熱；恭敬人，要彼此推讓。」",ref:"羅馬書 12:10"}
];
let usedRepairVerses=[];
let repairVerseTimer=null;

function pickRepairVerse(){
    const available=repairVerses.filter(v=>!usedRepairVerses.includes(v));
    if(available.length===0){ usedRepairVerses=[]; return pickRepairVerse(); }
    const v=available[Math.floor(Math.random()*available.length)];
    usedRepairVerses.push(v);
    return v;
}

function showRepairVerse(){
    if(pendingKind() === "trial") trialRepairPending = true;
    // 關閉答題介面（含無讀秒等待／揭曉頁）
    stopAnswerWait();
    questionOverlay.classList.remove("show");

    // === 第一階段：烏雲動畫 ===
    const tfEl=document.getElementById("trialFailOverlay");
    const rvEl=document.getElementById("repairVerseOverlay");
    tfEl.classList.add("show");

    // 暫停 BGM，播放 trial-event 音效
    if(musicPlaying){ bgm.pause(); }
    playEventSound("trial");

    // 預載耶穌圖，避免切換時閃爍
    const ji=document.getElementById("rvJesus"); if(ji && window.REPAIR_JESUS_IMG && !ji.src) ji.src=window.REPAIR_JESUS_IMG;
    const rlEl=document.getElementById("repairLeadOverlay");
    rlEl.classList.remove("show","disperse");
    // 4 秒後進入第二階段：黑底引言
    repairVerseTimer=setTimeout(()=>{
        stopEventSound("trial");
        tfEl.classList.remove("show");
        rlEl.classList.add("show");
        // 引言第 3 秒：神聖音樂起、烏雲散開
        repairVerseTimer=setTimeout(()=>{
            playEventSound("god");
            rlEl.classList.add("disperse");
            // 1 秒後（引言滿 4 秒）接耶穌經文
            repairVerseTimer=setTimeout(()=>{
                repairVerseTimer=null;
                const v=pickRepairVerse();
                document.getElementById("rvVerse").textContent=v.text;
                document.getElementById("rvRef").textContent=v.ref;
                rvEl.classList.add("show");
                rlEl.classList.remove("show","disperse");
            },1000);
        },3000);
    },4000);
}

function hideRepairVerse(){
    if(repairVerseTimer){ clearTimeout(repairVerseTimer); repairVerseTimer=null; }
    // 關閉經文畫面
    const rvEl=document.getElementById("repairVerseOverlay");
    rvEl.classList.remove("show");

    // 關閉烏雲（以防第一階段還沒結束就被按）
    const tfEl=document.getElementById("trialFailOverlay");
    tfEl.classList.remove("show");
    const rlEl=document.getElementById("repairLeadOverlay");
    if(rlEl) rlEl.classList.remove("show","disperse");

    // 停止所有特殊音效
    stopEventSound("god");
    stopEventSound("trial");

    // 關閉答題視窗（確保不會殘留）
    questionOverlay.classList.remove("show");

    // 2026-12-18 Peng：修復關係結束＝試煉判定失敗流程結束，回到正常流程換下一隊
    if(trialRepairPending || pendingKind() === "trial"){
        trialRepairPending = false;
        pendingQuestion = null;
        currentDeadline = 0;
        releaseBgm();
        if(forcedResolve){ const r = forcedResolve; forcedResolve = null; r(); return; }
        questionBox.textContent = "🌧️ 試煉結束，自動換到下一隊…";
        rollBtn.disabled = true;
        if(autoAdvanceTimer) clearTimeout(autoAdvanceTimer);
        autoAdvanceTimer = setTimeout(()=>{ autoAdvanceTimer = null; advanceToNextTeam(); }, 800);
        return;
    }

    // 恢復 BGM
    if(musicPlaying){ bgm.play().catch(()=>{}); }
}

// 2026-12-18 Peng：試煉成功——太陽升起過場（全黑慢慢變亮、日出同步，約 5.5 秒），
// 播完換下一隊；期間 BGM hold，結束才恢復。不觸發修復關係流程。
let sunriseTimer = null;
function showTrialSuccess(){
    if(sunriseTimer) return;
    const wasTrial = pendingKind() === "trial"; // 判定當下鎖定，過場結束必換隊
    stopAnswerWait();
    holdBgm();
    try{ playEventSound("god"); }catch(_){}
    let ov = document.getElementById("sunriseOverlay");
    if(!ov){
        ov = document.createElement("div");
        ov.id = "sunriseOverlay";
        ov.innerHTML =
          '<div class="sunrise-sky"></div>' +
          '<div class="sunrise-sun"></div>' +
          '<div class="sunrise-hill"></div>' +
          '<div class="sunrise-text">☀️ 試煉成功</div>' +
          '<div class="sunrise-black"></div>';
        const st = document.createElement("style");
        st.textContent =
          '#sunriseOverlay{position:fixed;inset:0;z-index:99998;display:none;overflow:hidden;background:#000}' +
          '#sunriseOverlay.show{display:block}' +
          '.sunrise-sky{position:absolute;inset:0;background:linear-gradient(to top,#ff9a56 0%,#ffd194 35%,#aee3ff 75%,#e8f7ff 100%)}' +
          '.sunrise-sun{position:absolute;left:50%;bottom:-12vmin;width:24vmin;height:24vmin;margin-left:-12vmin;border-radius:50%;' +
            'background:radial-gradient(circle,#fffbe6 0%,#ffe082 45%,#ffb300 100%);' +
            'box-shadow:0 0 12vmin 6vmin rgba(255,193,7,.55);transition:bottom 5s ease-out}' +
          '.sunrise-hill{position:absolute;left:-10%;right:-10%;bottom:-14vmin;height:24vmin;border-radius:50% 50% 0 0;background:#2e4a3a}' +
          '.sunrise-text{position:absolute;left:0;right:0;top:16%;text-align:center;font-size:min(9vw,64px);font-weight:800;color:#5b3a1a;' +
            'text-shadow:0 2px 18px rgba(255,255,255,.9);opacity:0;transition:opacity 1.6s ease 2.6s}' +
          '.sunrise-black{position:absolute;inset:0;background:#000;opacity:1;transition:opacity 5s linear}' +
          '#sunriseOverlay.rise .sunrise-black{opacity:0}' +
          '#sunriseOverlay.rise .sunrise-sun{bottom:34vh}' +
          '#sunriseOverlay.rise .sunrise-text{opacity:1}';
        document.head.appendChild(st);
        document.body.appendChild(ov);
    }
    ov.classList.remove("rise");
    ov.classList.add("show");
    // 下一幀再加 rise，CSS transition 才會跑（黑→亮＋太陽上升同步）
    requestAnimationFrame(()=>requestAnimationFrame(()=>ov.classList.add("rise")));
    sunriseTimer = setTimeout(()=>{
        sunriseTimer = null;
        ov.classList.remove("show","rise");
        try{ stopEventSound("god"); }catch(_){}
        releaseBgm();
        if(wasTrial || pendingKind() === "trial"){
            pendingQuestion = null;
            currentDeadline = 0;
            if(forcedResolve){ const r = forcedResolve; forcedResolve = null; r(); return; }
            questionBox.textContent = "☀️ 試煉成功，自動換到下一隊…";
            rollBtn.disabled = true;
            if(autoAdvanceTimer) clearTimeout(autoAdvanceTimer);
            autoAdvanceTimer = setTimeout(()=>{ autoAdvanceTimer = null; advanceToNextTeam(); }, 800);
        }
    }, 5600);
}

// -------------------------------
// 特殊事件格已觸發追蹤（全域）
// -------------------------------


// -------------------------------
// 祝福前導動畫（終點前強制遇見神用）
// -------------------------------

function showBlessingLead(){
    return new Promise(resolve=>{
        const el=document.getElementById("blessingLeadOverlay");
        el.classList.add("show");
        if(musicPlaying){ bgm.pause(); }
        // D12a：前導結束恢復 BGM（只在 musicPlaying 時；之前只暫停不恢復，音樂就此靜默）
        setTimeout(()=>{ el.classList.remove("show"); if(musicPlaying){ bgm.play().catch(()=>{}); } resolve(); },4500);
    });
}

// -------------------------------
// 道路
// -------------------------------


// -------------------------------
// 遊戲資料
// -------------------------------

const teams = [

{
name:"第一隊",
position:0,
score:0,
stars:0,
backpack:{items:[]},
entered:false,
skipNext:false,
journey:{hasMetGod:false,hasTrial:false,usedGodQuestions:[],usedTrialQuestions:[]}
},

{
name:"第二隊",
position:0,
score:0,
stars:0,
backpack:{items:[]},
entered:false,
skipNext:false,
journey:{hasMetGod:false,hasTrial:false,usedGodQuestions:[],usedTrialQuestions:[]}
},

{
name:"第三隊",
position:0,
score:0,
stars:0,
backpack:{items:[]},
entered:false,
skipNext:false,
journey:{hasMetGod:false,hasTrial:false,usedGodQuestions:[],usedTrialQuestions:[]}
},

{
name:"第四隊",
position:0,
score:0,
stars:0,
backpack:{items:[]},
entered:false,
skipNext:false,
journey:{hasMetGod:false,hasTrial:false,usedGodQuestions:[],usedTrialQuestions:[]}
},

{
name:"第五隊",
position:0,
score:0,
stars:0,
backpack:{items:[]},
entered:false,
skipNext:false,
journey:{hasMetGod:false,hasTrial:false,usedGodQuestions:[],usedTrialQuestions:[]}
},

{
name:"第六隊",
position:0,
score:0,
stars:0,
backpack:{items:[]},
entered:false,
skipNext:false,
journey:{hasMetGod:false,hasTrial:false,usedGodQuestions:[],usedTrialQuestions:[]}
}

];

let currentTeam = 0;

let activeTeamCount = 2;

// D6：每隊啟用狀態（布林陣列，取代「前 N 隊連續啟用」的計數語意）。
// QR 加入只啟用該隊，不連帶啟用中間沒人的隊；手動 ＋／－ 仍用計數語意（設前 N 隊啟用）。
// activeTeamCount 保留為「已啟用隊數」（teamActive 為 true 的個數），供舊存檔相容與隊數顯示。
let teamActive = [true, true, false, false, false, false];

let gameOver=false;

let ROOM_CODE = "";

// 目前題目的 qid（作答同步用）與收到的答案快取
let currentQid = 0;
let questionPushedAt = 0; // D16：本題推送時間（主機時鐘），開獎寬鬆比對用
// D13：目前題目的 deadline（serverNow 毫秒；pushQuestionToFirebase 設定，開獎／計分／Undo 時清零），
// 存檔時一起存，重整後可判斷題目是否還在 20 秒內、恢復倒數
let currentDeadline = 0;
// A2：目前待回答的題目文字（showQuestion 設定，計分／Undo 時清除）；
// 沒有待答題目時「開始作答」不推題目、不跑倒數
let pendingQuestion = null;
let answersCache = {};
// 共鳴星（2026-12-19 Peng）：揭曉後其他隊伍送星給當回合夫妻；starsCache 為 Firebase 原始資料
let starsCache = {};
// 背包/全領域/終點收尾（2026-12-19 Peng 實裝）
let backpackCache = {};      // Firebase rooms/{room}/backpack 鏡像
let presenceCache = {};
let globalAnswersCache = {};
let globalState = null;      // {id,phase,qIndex,questions,deadline,triggerTeam,bonusUsed,results}
let globalTimer = null;
let globalCount = 0;         // 本場已觸發全領域次數（上限2）
let lastGlobalRound = -1;    // 上次觸發的完整輪次
let turnCounter = 0;         // 已完成的換隊次數（算完整輪次用）
let finishState = null;      // {phase:'closing'|'final'|'done',firstTeam,remaining:[],finalPending:[],awards:{}}
let currentQuestionSeconds = 20; // 一般題秒數（加時卡觸發時30）
let revealPublishedQid = 0; // 已廣播開啟送星窗的 qid，避免 showReveal 重畫時重複寫入
// 2026-12-18 Peng：遇見神／婚姻試煉不讀秒。遇見神無限作答到兩人都送出；
// 婚姻試煉等主控判定成功（日出）／失敗（修復關係）。一般題維持 20 秒。
let noTimerWaiting = false;
let trialRepairPending = false; // 試煉失敗判定當下鎖定，修復流程結束必換隊（pending 中途被清也不漏）
let forcedResolve = null; // 終點強制神／試煉的 Promise resolve（判定後接回結算流程，不換隊）
function pendingKind(){
    if(!pendingQuestion) return "";
    if(pendingQuestion.startsWith("✝️")) return "god";
    if(pendingQuestion.startsWith("🌑")) return "trial";
    return "normal";
}
// 停掉作答等待（倒數或無讀秒）並關閉相關浮層；判定／關閉／計分共用
function stopAnswerWait(){
    closeRevealStarWindow(); // 計分／關閉／跳過／領受祝福都結束本題送星窗
    noTimerWaiting = false;
    if(typeof countdownTimer !== "undefined" && countdownTimer){ clearInterval(countdownTimer); countdownTimer = null; }
    try{ heartSound.pause(); heartSound.currentTime = 0; }catch(_){}
    const co = document.getElementById("countdownOverlay"); if(co) co.classList.remove("show");
    const ro = document.getElementById("revealOverlay"); if(ro) ro.classList.remove("show");
    if(typeof questionOverlay !== "undefined" && questionOverlay) questionOverlay.classList.remove("show");
}

const board = document.getElementById("board");

const roadLayer = document.getElementById("roadLayer");
const starLayer = document.getElementById("starLayer");

// -------------------------------
// 建立格子
// -------------------------------

// 格子名稱（顯示在等角磚上，index 0 = START, index 30 = LOVE終點）
const SPACE_NAMES=[
"","甜蜜回憶","初次相遇","第一次約會","🎒 物資","遇見神","隨機事件",
"驚喜時刻","全領域","生活觀察","溝通練習","婚姻試煉","攜手同行","🎒 物資",
"隨機事件","遇見神","珍惜彼此","旅行冒險","全領域","婚姻試煉","未來計畫",
"🎒 物資","隨機事件","遇見神","婚姻試煉","永恆回憶","婚姻試煉","遇見神",
"婚姻試煉","遇見神",""
];

// -------------------------------
// 2.5D Icon System（純 SVG，無 Emoji）
// 共用漸層定義一次，全部 icon 以 url(#id) 引用
// -------------------------------

const ICON_HEART="M24 40 C12.5 30.5 8.5 23.5 8.5 17.5 C8.5 11.7 13 7.5 18.4 7.5 C21.2 7.5 23 8.9 24 11 C25 8.9 26.8 7.5 29.6 7.5 C35 7.5 39.5 11.7 39.5 17.5 C39.5 23.5 35.5 30.5 24 40 Z";

const ICON_DEFS=`<svg id="iconDefs" width="0" height="0" style="position:absolute" aria-hidden="true"><defs>
<linearGradient id="wgRose" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffdcec"/><stop offset="1" stop-color="#ff70a6"/></linearGradient>
<linearGradient id="wgCoral" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe3d4"/><stop offset="1" stop-color="#ff9878"/></linearGradient>
<linearGradient id="wgBlue" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#d9f2ff"/><stop offset="1" stop-color="#66b8ec"/></linearGradient>
<linearGradient id="wgGold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff4c9"/><stop offset="1" stop-color="#ffc44d"/></linearGradient>
<linearGradient id="wgPeach" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffeede"/><stop offset="1" stop-color="#ffb066"/></linearGradient>
<linearGradient id="wgLav" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#eee2ff"/><stop offset="1" stop-color="#b78af5"/></linearGradient>
<linearGradient id="wgCloud" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f2f5fa"/><stop offset="1" stop-color="#b3c0d4"/></linearGradient>
<linearGradient id="wgGod" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff8e8"/><stop offset="1" stop-color="#f5d78e"/></linearGradient>
<linearGradient id="wgStorm" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6b7280"/><stop offset="1" stop-color="#2d3748"/></linearGradient>
<radialGradient id="wgRoseR" cx="50%" cy="42%" r="65%"><stop offset="0" stop-color="#ffe3ee"/><stop offset="1" stop-color="#ff70a6"/></radialGradient>
<radialGradient id="wgCoralR" cx="50%" cy="42%" r="65%"><stop offset="0" stop-color="#ffe9dc"/><stop offset="1" stop-color="#ff9878"/></radialGradient>
<radialGradient id="wgGoldR" cx="50%" cy="42%" r="65%"><stop offset="0" stop-color="#fff6d8"/><stop offset="1" stop-color="#ffc44d"/></radialGradient>
<radialGradient id="washRose" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#ffdcec" stop-opacity=".55"/><stop offset="1" stop-color="#ffdcec" stop-opacity="0"/></radialGradient>
<radialGradient id="washCoral" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#ffe3d4" stop-opacity=".55"/><stop offset="1" stop-color="#ffe3d4" stop-opacity="0"/></radialGradient>
<radialGradient id="washGold" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#fff4c9" stop-opacity=".55"/><stop offset="1" stop-color="#fff4c9" stop-opacity="0"/></radialGradient>
<radialGradient id="washLav" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#eee2ff" stop-opacity=".6"/><stop offset="1" stop-color="#eee2ff" stop-opacity="0"/></radialGradient>
<radialGradient id="wgTealR" cx="50%" cy="42%" r="65%"><stop offset="0" stop-color="#d9f5ee"/><stop offset="1" stop-color="#4db8a4"/></radialGradient>
<radialGradient id="washTeal" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#d2f2e9" stop-opacity=".6"/><stop offset="1" stop-color="#d2f2e9" stop-opacity="0"/></radialGradient>
</defs></svg>`;

// -------------------------------
// 分類圖示（水彩風）：19 格一般題按主題共用一套，分類一眼看得出
// memory 回憶＝薄荷綠單心＋淡暈（D16：原粉紅單心與 love 雙心太像，改薄荷綠區隔）、
// love 愛＝粉紅雙心、gift 禮物＝禮物盒、fun 趣味＝星星
// 遇見神／婚姻試煉維持原有專屬圖示
// -------------------------------
const ICON_MEMORY=`<svg viewBox="0 0 48 48"><ellipse cx="24" cy="43" rx="12" ry="3" fill="rgba(120,60,90,.10)"/><circle cx="24" cy="24" r="19" fill="url(#washRose)"/><path d="${ICON_HEART}" fill="url(#wgRoseR)" stroke="rgba(216,78,134,.22)" stroke-width="1"/><path d="M15 14 C17.5 11.5 21 10.8 23.5 12.2" stroke="#fff" stroke-width="2.4" stroke-linecap="round" fill="none" opacity=".8"/></svg>`;
const ICON_MEMORY_TEAL=`<svg viewBox="0 0 48 48"><ellipse cx="24" cy="43" rx="12" ry="3" fill="rgba(60,120,110,.10)"/><circle cx="24" cy="24" r="19" fill="url(#washTeal)"/><path d="${ICON_HEART}" fill="url(#wgTealR)" stroke="rgba(60,150,135,.25)" stroke-width="1"/><path d="M15 14 C17.5 11.5 21 10.8 23.5 12.2" stroke="#fff" stroke-width="2.4" stroke-linecap="round" fill="none" opacity=".8"/></svg>`;
const ICON_LOVE=`<svg viewBox="0 0 48 48"><ellipse cx="24" cy="43" rx="12" ry="3" fill="rgba(120,60,90,.10)"/><circle cx="24" cy="24" r="19" fill="url(#washRose)"/><g transform="translate(1 3) scale(.6)"><path d="${ICON_HEART}" fill="#ff9878" opacity=".9"/></g><g transform="translate(15 12) scale(.6)"><path d="${ICON_HEART}" fill="url(#wgRoseR)"/></g></svg>`;
const ICON_GIFT=`<svg viewBox="0 0 48 48"><ellipse cx="24" cy="43" rx="12" ry="3" fill="rgba(120,60,90,.10)"/><circle cx="24" cy="24" r="19" fill="url(#washGold)"/><rect x="12" y="22" width="24" height="18" rx="3" fill="url(#wgGoldR)" stroke="rgba(180,130,40,.28)" stroke-width="1"/><rect x="10" y="17" width="28" height="7" rx="2.5" fill="#ffcf5e" stroke="rgba(180,130,40,.28)" stroke-width="1"/><rect x="21.5" y="17" width="5" height="23" fill="#f2568f" opacity=".9"/><ellipse cx="19" cy="14" rx="5" ry="3.5" fill="#f2568f" transform="rotate(-25 19 14)"/><ellipse cx="29" cy="14" rx="5" ry="3.5" fill="#f2568f" transform="rotate(25 29 14)"/><circle cx="24" cy="16" r="2.5" fill="#d84c8d"/></svg>`;
const ICON_FUN=`<svg viewBox="0 0 48 48"><ellipse cx="24" cy="43" rx="12" ry="3" fill="rgba(120,60,90,.10)"/><circle cx="24" cy="24" r="19" fill="url(#washCoral)"/><path d="M24 10 L27.5 19.1 L37.3 19.7 L29.7 24 L32.2 35.3 L24 30 L15.8 35.3 L18.3 24 L10.7 19.7 L20.5 19.1 Z" fill="url(#wgCoralR)" stroke="rgba(220,110,60,.28)" stroke-width="1"/><circle cx="38" cy="12" r="1.8" fill="#ffb066"/><circle cx="10" cy="16" r="1.5" fill="#ffb066"/></svg>`;
const ICON_EVENT=`<svg viewBox="0 0 48 48"><ellipse cx="24" cy="43" rx="12" ry="3" fill="rgba(90,60,120,.10)"/><circle cx="24" cy="24" r="19" fill="url(#washLav)"/><circle cx="24" cy="24" r="14.5" fill="#f4edff" stroke="rgba(150,110,220,.35)" stroke-width="1.2"/><text x="24" y="34" font-size="27" font-weight="900" text-anchor="middle" fill="url(#wgLav)" stroke="rgba(120,90,180,.25)" stroke-width="0.6">?</text><circle cx="37" cy="13" r="1.8" fill="#b78af5"/><circle cx="11" cy="15" r="1.5" fill="#b78af5"/></svg>`;

const SPACE_ICONS={

1:ICON_MEMORY,

2:ICON_MEMORY_TEAL,

3:ICON_MEMORY_TEAL,

4:'<span style="font-size:34px">🎒</span>',

5:`<svg viewBox="0 0 48 48"><ellipse cx="24" cy="43" rx="12" ry="3" fill="rgba(180,140,60,.15)"/>
<ellipse cx="24" cy="14" rx="6" ry="2.8" fill="#fff8e0" opacity=".6"/>
<circle cx="24" cy="23" r="14" fill="#fff8e0" opacity=".55"/><circle cx="24" cy="23" r="11" fill="url(#wgGod)" stroke="rgba(210,170,80,.45)" stroke-width="1.8"/>
<circle cx="24" cy="23" r="7.5" fill="#fff8e8"/>
<circle cx="21.2" cy="21.5" r="1.2" fill="#7a5a2a"/><circle cx="26.8" cy="21.5" r="1.2" fill="#7a5a2a"/>
<path d="M21.5 25.5 Q24 28 26.5 25.5" stroke="#c9963a" stroke-width="1.2" fill="none" stroke-linecap="round"/>
<path d="M15 17 C17 14 21 12.5 24 12 C27 12.5 31 14 33 17" stroke="#e8c86a" stroke-width="2.5" fill="none" stroke-linecap="round"/>
<path d="M17 34 L24 33 L31 34 L33 42 Q24 44.5 15 42 Z" fill="url(#wgGod)" stroke="rgba(210,170,80,.4)"/>
<rect x="22.5" y="31" width="3" height="5" rx="1" fill="#fff" opacity=".85"/>
<line x1="24" y1="28" x2="24" y2="31" stroke="#e8c86a" stroke-width="1.4" stroke-linecap="round"/>
<ellipse cx="24" cy="6" rx="5.5" ry="1.6" fill="none" stroke="#f0c95c" stroke-width="1.6" opacity=".95"/><path d="M9 10 l1 2.4 2.4 1 -2.4 1 -1 2.4 -1 -2.4 -2.4 -1 2.4 -1 Z" fill="#ffe9a8" opacity=".95"/><path d="M38 12 l0.8 1.9 1.9 0.8 -1.9 0.8 -0.8 1.9 -0.8 -1.9 -1.9 -0.8 1.9 -0.8 Z" fill="#fff3c4" opacity=".9"/>
<ellipse cx="18.5" cy="18" rx="3" ry="1.6" fill="#fff" opacity=".5" transform="rotate(-25 18.5 18)"/></svg>`,

6:ICON_EVENT,

7:ICON_GIFT,

8:ICON_LOVE,

9:ICON_FUN,

10:ICON_LOVE,

11:`<svg viewBox="0 0 48 48"><ellipse cx="24" cy="43.5" rx="13" ry="3" fill="rgba(50,55,65,.18)"/>
<circle cx="17" cy="24" r="7.5" fill="#6b7280" stroke="rgba(75,85,99,.5)" stroke-width="1.5"/>
<circle cx="27" cy="19.5" r="9.5" fill="url(#wgStorm)" stroke="rgba(75,85,99,.5)" stroke-width="1.5"/><circle cx="30.5" cy="17" r="5" fill="#4b5563" opacity=".45"/>
<circle cx="34" cy="25" r="6.5" fill="#6b7280" stroke="rgba(75,85,99,.5)" stroke-width="1.5"/>
<ellipse cx="25" cy="25" rx="16" ry="6" fill="#4b5563" stroke="rgba(75,85,99,.45)" stroke-width="1.2"/>
<ellipse cx="20" cy="20" rx="4" ry="2" fill="#9ca3af" opacity=".45"/>
<path d="M19 28 L21 33 L18 33 L20 38" stroke="#a0aec0" stroke-width="1.2" stroke-linecap="round" fill="none" opacity=".7"/>
<path d="M28 27 L30 32 L27 32 L29 37" stroke="#a0aec0" stroke-width="1.2" stroke-linecap="round" fill="none" opacity=".7"/>
<path d="M22 31 L25 28 L23 34 L27 31" stroke="#fbbf24" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" fill="none" opacity=".85"/><path d="M32 32 L34 35.5 L31.5 35.5 L33.5 39.5" stroke="#fcd34d" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" fill="none" opacity=".8"/><path d="M14 30 L15.5 34 L13 34 L14.5 38" stroke="#a0aec0" stroke-width="1.1" stroke-linecap="round" fill="none" opacity=".6"/>
<path d="M12 18 Q14 15 16 18" stroke="#9ca3af" stroke-width="1" fill="none" opacity=".4"/>
<path d="M30 14 Q32 11 34 14" stroke="#9ca3af" stroke-width="1" fill="none" opacity=".4"/></svg>`,

12:ICON_LOVE,

13:ICON_LOVE,

14:ICON_EVENT,

15:`<svg viewBox="0 0 48 48"><ellipse cx="24" cy="43" rx="12" ry="3" fill="rgba(180,140,60,.15)"/>
<ellipse cx="24" cy="14" rx="6" ry="2.8" fill="#fff8e0" opacity=".6"/>
<circle cx="24" cy="23" r="14" fill="#fff8e0" opacity=".55"/><circle cx="24" cy="23" r="11" fill="url(#wgGod)" stroke="rgba(210,170,80,.45)" stroke-width="1.8"/>
<circle cx="24" cy="23" r="7.5" fill="#fff8e8"/>
<circle cx="21.2" cy="21.5" r="1.2" fill="#7a5a2a"/><circle cx="26.8" cy="21.5" r="1.2" fill="#7a5a2a"/>
<path d="M21.5 25.5 Q24 28 26.5 25.5" stroke="#c9963a" stroke-width="1.2" fill="none" stroke-linecap="round"/>
<path d="M15 17 C17 14 21 12.5 24 12 C27 12.5 31 14 33 17" stroke="#e8c86a" stroke-width="2.5" fill="none" stroke-linecap="round"/>
<path d="M17 34 L24 33 L31 34 L33 42 Q24 44.5 15 42 Z" fill="url(#wgGod)" stroke="rgba(210,170,80,.4)"/>
<rect x="22.5" y="31" width="3" height="5" rx="1" fill="#fff" opacity=".85"/>
<line x1="24" y1="28" x2="24" y2="31" stroke="#e8c86a" stroke-width="1.4" stroke-linecap="round"/>
<ellipse cx="24" cy="6" rx="5.5" ry="1.6" fill="none" stroke="#f0c95c" stroke-width="1.6" opacity=".95"/><path d="M9 10 l1 2.4 2.4 1 -2.4 1 -1 2.4 -1 -2.4 -2.4 -1 2.4 -1 Z" fill="#ffe9a8" opacity=".95"/><path d="M38 12 l0.8 1.9 1.9 0.8 -1.9 0.8 -0.8 1.9 -0.8 -1.9 -1.9 -0.8 1.9 -0.8 Z" fill="#fff3c4" opacity=".9"/>
<ellipse cx="18.5" cy="18" rx="3" ry="1.6" fill="#fff" opacity=".5" transform="rotate(-25 18.5 18)"/></svg>`,

16:ICON_GIFT,

17:ICON_MEMORY_TEAL,

18:ICON_LOVE,

19:`<svg viewBox="0 0 48 48"><ellipse cx="24" cy="43.5" rx="13" ry="3" fill="rgba(50,55,65,.18)"/>
<circle cx="17" cy="24" r="7.5" fill="#6b7280" stroke="rgba(75,85,99,.5)" stroke-width="1.5"/>
<circle cx="27" cy="19.5" r="9.5" fill="url(#wgStorm)" stroke="rgba(75,85,99,.5)" stroke-width="1.5"/><circle cx="30.5" cy="17" r="5" fill="#4b5563" opacity=".45"/>
<circle cx="34" cy="25" r="6.5" fill="#6b7280" stroke="rgba(75,85,99,.5)" stroke-width="1.5"/>
<ellipse cx="25" cy="25" rx="16" ry="6" fill="#4b5563" stroke="rgba(75,85,99,.45)" stroke-width="1.2"/>
<ellipse cx="20" cy="20" rx="4" ry="2" fill="#9ca3af" opacity=".45"/>
<path d="M19 28 L21 33 L18 33 L20 38" stroke="#a0aec0" stroke-width="1.2" stroke-linecap="round" fill="none" opacity=".7"/>
<path d="M28 27 L30 32 L27 32 L29 37" stroke="#a0aec0" stroke-width="1.2" stroke-linecap="round" fill="none" opacity=".7"/>
<path d="M22 31 L25 28 L23 34 L27 31" stroke="#fbbf24" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" fill="none" opacity=".85"/><path d="M32 32 L34 35.5 L31.5 35.5 L33.5 39.5" stroke="#fcd34d" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" fill="none" opacity=".8"/><path d="M14 30 L15.5 34 L13 34 L14.5 38" stroke="#a0aec0" stroke-width="1.1" stroke-linecap="round" fill="none" opacity=".6"/>
<path d="M12 18 Q14 15 16 18" stroke="#9ca3af" stroke-width="1" fill="none" opacity=".4"/>
<path d="M30 14 Q32 11 34 14" stroke="#9ca3af" stroke-width="1" fill="none" opacity=".4"/></svg>`,

20:ICON_LOVE,

21:ICON_LOVE,

22:ICON_EVENT,

23:`<svg viewBox="0 0 48 48"><ellipse cx="24" cy="43" rx="12" ry="3" fill="rgba(180,140,60,.15)"/>
<ellipse cx="24" cy="14" rx="6" ry="2.8" fill="#fff8e0" opacity=".6"/>
<circle cx="24" cy="23" r="14" fill="#fff8e0" opacity=".55"/><circle cx="24" cy="23" r="11" fill="url(#wgGod)" stroke="rgba(210,170,80,.45)" stroke-width="1.8"/>
<circle cx="24" cy="23" r="7.5" fill="#fff8e8"/>
<circle cx="21.2" cy="21.5" r="1.2" fill="#7a5a2a"/><circle cx="26.8" cy="21.5" r="1.2" fill="#7a5a2a"/>
<path d="M21.5 25.5 Q24 28 26.5 25.5" stroke="#c9963a" stroke-width="1.2" fill="none" stroke-linecap="round"/>
<path d="M15 17 C17 14 21 12.5 24 12 C27 12.5 31 14 33 17" stroke="#e8c86a" stroke-width="2.5" fill="none" stroke-linecap="round"/>
<path d="M17 34 L24 33 L31 34 L33 42 Q24 44.5 15 42 Z" fill="url(#wgGod)" stroke="rgba(210,170,80,.4)"/>
<rect x="22.5" y="31" width="3" height="5" rx="1" fill="#fff" opacity=".85"/>
<line x1="24" y1="28" x2="24" y2="31" stroke="#e8c86a" stroke-width="1.4" stroke-linecap="round"/>
<ellipse cx="24" cy="6" rx="5.5" ry="1.6" fill="none" stroke="#f0c95c" stroke-width="1.6" opacity=".95"/><path d="M9 10 l1 2.4 2.4 1 -2.4 1 -1 2.4 -1 -2.4 -2.4 -1 2.4 -1 Z" fill="#ffe9a8" opacity=".95"/><path d="M38 12 l0.8 1.9 1.9 0.8 -1.9 0.8 -0.8 1.9 -0.8 -1.9 -1.9 -0.8 1.9 -0.8 Z" fill="#fff3c4" opacity=".9"/>
<ellipse cx="18.5" cy="18" rx="3" ry="1.6" fill="#fff" opacity=".5" transform="rotate(-25 18.5 18)"/></svg>`,

24:`<svg viewBox="0 0 48 48"><ellipse cx="24" cy="43.5" rx="13" ry="3" fill="rgba(50,55,65,.18)"/>
<circle cx="17" cy="24" r="7.5" fill="#6b7280" stroke="rgba(75,85,99,.5)" stroke-width="1.5"/>
<circle cx="27" cy="19.5" r="9.5" fill="url(#wgStorm)" stroke="rgba(75,85,99,.5)" stroke-width="1.5"/><circle cx="30.5" cy="17" r="5" fill="#4b5563" opacity=".45"/>
<circle cx="34" cy="25" r="6.5" fill="#6b7280" stroke="rgba(75,85,99,.5)" stroke-width="1.5"/>
<ellipse cx="25" cy="25" rx="16" ry="6" fill="#4b5563" stroke="rgba(75,85,99,.45)" stroke-width="1.2"/>
<ellipse cx="20" cy="20" rx="4" ry="2" fill="#9ca3af" opacity=".45"/>
<path d="M19 28 L21 33 L18 33 L20 38" stroke="#a0aec0" stroke-width="1.2" stroke-linecap="round" fill="none" opacity=".7"/>
<path d="M28 27 L30 32 L27 32 L29 37" stroke="#a0aec0" stroke-width="1.2" stroke-linecap="round" fill="none" opacity=".7"/>
<path d="M22 31 L25 28 L23 34 L27 31" stroke="#fbbf24" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" fill="none" opacity=".85"/><path d="M32 32 L34 35.5 L31.5 35.5 L33.5 39.5" stroke="#fcd34d" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" fill="none" opacity=".8"/><path d="M14 30 L15.5 34 L13 34 L14.5 38" stroke="#a0aec0" stroke-width="1.1" stroke-linecap="round" fill="none" opacity=".6"/>
<path d="M12 18 Q14 15 16 18" stroke="#9ca3af" stroke-width="1" fill="none" opacity=".4"/>
<path d="M30 14 Q32 11 34 14" stroke="#9ca3af" stroke-width="1" fill="none" opacity=".4"/></svg>`,

25:ICON_MEMORY_TEAL,

26:`<svg viewBox="0 0 48 48"><ellipse cx="24" cy="43.5" rx="13" ry="3" fill="rgba(50,55,65,.18)"/>
<circle cx="17" cy="24" r="7.5" fill="#6b7280" stroke="rgba(75,85,99,.5)" stroke-width="1.5"/>
<circle cx="27" cy="19.5" r="9.5" fill="url(#wgStorm)" stroke="rgba(75,85,99,.5)" stroke-width="1.5"/><circle cx="30.5" cy="17" r="5" fill="#4b5563" opacity=".45"/>
<circle cx="34" cy="25" r="6.5" fill="#6b7280" stroke="rgba(75,85,99,.5)" stroke-width="1.5"/>
<ellipse cx="25" cy="25" rx="16" ry="6" fill="#4b5563" stroke="rgba(75,85,99,.45)" stroke-width="1.2"/>
<ellipse cx="20" cy="20" rx="4" ry="2" fill="#9ca3af" opacity=".45"/>
<path d="M19 28 L21 33 L18 33 L20 38" stroke="#a0aec0" stroke-width="1.2" stroke-linecap="round" fill="none" opacity=".7"/>
<path d="M28 27 L30 32 L27 32 L29 37" stroke="#a0aec0" stroke-width="1.2" stroke-linecap="round" fill="none" opacity=".7"/>
<path d="M22 31 L25 28 L23 34 L27 31" stroke="#fbbf24" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" fill="none" opacity=".85"/><path d="M32 32 L34 35.5 L31.5 35.5 L33.5 39.5" stroke="#fcd34d" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" fill="none" opacity=".8"/><path d="M14 30 L15.5 34 L13 34 L14.5 38" stroke="#a0aec0" stroke-width="1.1" stroke-linecap="round" fill="none" opacity=".6"/>
<path d="M12 18 Q14 15 16 18" stroke="#9ca3af" stroke-width="1" fill="none" opacity=".4"/>
<path d="M30 14 Q32 11 34 14" stroke="#9ca3af" stroke-width="1" fill="none" opacity=".4"/></svg>`,

27:`<svg viewBox="0 0 48 48"><ellipse cx="24" cy="43" rx="12" ry="3" fill="rgba(180,140,60,.15)"/>
<ellipse cx="24" cy="14" rx="6" ry="2.8" fill="#fff8e0" opacity=".6"/>
<circle cx="24" cy="23" r="14" fill="#fff8e0" opacity=".55"/><circle cx="24" cy="23" r="11" fill="url(#wgGod)" stroke="rgba(210,170,80,.45)" stroke-width="1.8"/>
<circle cx="24" cy="23" r="7.5" fill="#fff8e8"/>
<circle cx="21.2" cy="21.5" r="1.2" fill="#7a5a2a"/><circle cx="26.8" cy="21.5" r="1.2" fill="#7a5a2a"/>
<path d="M21.5 25.5 Q24 28 26.5 25.5" stroke="#c9963a" stroke-width="1.2" fill="none" stroke-linecap="round"/>
<path d="M15 17 C17 14 21 12.5 24 12 C27 12.5 31 14 33 17" stroke="#e8c86a" stroke-width="2.5" fill="none" stroke-linecap="round"/>
<path d="M17 34 L24 33 L31 34 L33 42 Q24 44.5 15 42 Z" fill="url(#wgGod)" stroke="rgba(210,170,80,.4)"/>
<rect x="22.5" y="31" width="3" height="5" rx="1" fill="#fff" opacity=".85"/>
<line x1="24" y1="28" x2="24" y2="31" stroke="#e8c86a" stroke-width="1.4" stroke-linecap="round"/>
<ellipse cx="24" cy="6" rx="5.5" ry="1.6" fill="none" stroke="#f0c95c" stroke-width="1.6" opacity=".95"/><path d="M9 10 l1 2.4 2.4 1 -2.4 1 -1 2.4 -1 -2.4 -2.4 -1 2.4 -1 Z" fill="#ffe9a8" opacity=".95"/><path d="M38 12 l0.8 1.9 1.9 0.8 -1.9 0.8 -0.8 1.9 -0.8 -1.9 -1.9 -0.8 1.9 -0.8 Z" fill="#fff3c4" opacity=".9"/>
<ellipse cx="18.5" cy="18" rx="3" ry="1.6" fill="#fff" opacity=".5" transform="rotate(-25 18.5 18)"/></svg>`,

28:`<svg viewBox="0 0 48 48"><ellipse cx="24" cy="43.5" rx="13" ry="3" fill="rgba(50,55,65,.18)"/>
<circle cx="17" cy="24" r="7.5" fill="#6b7280" stroke="rgba(75,85,99,.5)" stroke-width="1.5"/>
<circle cx="27" cy="19.5" r="9.5" fill="url(#wgStorm)" stroke="rgba(75,85,99,.5)" stroke-width="1.5"/><circle cx="30.5" cy="17" r="5" fill="#4b5563" opacity=".45"/>
<circle cx="34" cy="25" r="6.5" fill="#6b7280" stroke="rgba(75,85,99,.5)" stroke-width="1.5"/>
<ellipse cx="25" cy="25" rx="16" ry="6" fill="#4b5563" stroke="rgba(75,85,99,.45)" stroke-width="1.2"/>
<ellipse cx="20" cy="20" rx="4" ry="2" fill="#9ca3af" opacity=".45"/>
<path d="M19 28 L21 33 L18 33 L20 38" stroke="#a0aec0" stroke-width="1.2" stroke-linecap="round" fill="none" opacity=".7"/>
<path d="M28 27 L30 32 L27 32 L29 37" stroke="#a0aec0" stroke-width="1.2" stroke-linecap="round" fill="none" opacity=".7"/>
<path d="M22 31 L25 28 L23 34 L27 31" stroke="#fbbf24" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" fill="none" opacity=".85"/><path d="M32 32 L34 35.5 L31.5 35.5 L33.5 39.5" stroke="#fcd34d" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" fill="none" opacity=".8"/><path d="M14 30 L15.5 34 L13 34 L14.5 38" stroke="#a0aec0" stroke-width="1.1" stroke-linecap="round" fill="none" opacity=".6"/>
<path d="M12 18 Q14 15 16 18" stroke="#9ca3af" stroke-width="1" fill="none" opacity=".4"/>
<path d="M30 14 Q32 11 34 14" stroke="#9ca3af" stroke-width="1" fill="none" opacity=".4"/></svg>`,

29:`<svg viewBox="0 0 48 48"><ellipse cx="24" cy="43" rx="12" ry="3" fill="rgba(180,140,60,.15)"/>
<ellipse cx="24" cy="14" rx="6" ry="2.8" fill="#fff8e0" opacity=".6"/>
<circle cx="24" cy="23" r="14" fill="#fff8e0" opacity=".55"/><circle cx="24" cy="23" r="11" fill="url(#wgGod)" stroke="rgba(210,170,80,.45)" stroke-width="1.8"/>
<circle cx="24" cy="23" r="7.5" fill="#fff8e8"/>
<circle cx="21.2" cy="21.5" r="1.2" fill="#7a5a2a"/><circle cx="26.8" cy="21.5" r="1.2" fill="#7a5a2a"/>
<path d="M21.5 25.5 Q24 28 26.5 25.5" stroke="#c9963a" stroke-width="1.2" fill="none" stroke-linecap="round"/>
<path d="M15 17 C17 14 21 12.5 24 12 C27 12.5 31 14 33 17" stroke="#e8c86a" stroke-width="2.5" fill="none" stroke-linecap="round"/>
<path d="M17 34 L24 33 L31 34 L33 42 Q24 44.5 15 42 Z" fill="url(#wgGod)" stroke="rgba(210,170,80,.4)"/>
<rect x="22.5" y="31" width="3" height="5" rx="1" fill="#fff" opacity=".85"/>
<line x1="24" y1="28" x2="24" y2="31" stroke="#e8c86a" stroke-width="1.4" stroke-linecap="round"/>
<ellipse cx="24" cy="6" rx="5.5" ry="1.6" fill="none" stroke="#f0c95c" stroke-width="1.6" opacity=".95"/><path d="M9 10 l1 2.4 2.4 1 -2.4 1 -1 2.4 -1 -2.4 -2.4 -1 2.4 -1 Z" fill="#ffe9a8" opacity=".95"/><path d="M38 12 l0.8 1.9 1.9 0.8 -1.9 0.8 -0.8 1.9 -0.8 -1.9 -1.9 -0.8 1.9 -0.8 Z" fill="#fff3c4" opacity=".9"/>
<ellipse cx="18.5" cy="18" rx="3" ry="1.6" fill="#fff" opacity=".5" transform="rotate(-25 18.5 18)"/></svg>`

};

SPACE_ICONS[8]='<span style="font-size:34px">🌐</span>';
SPACE_ICONS[13]='<span style="font-size:34px">🎒</span>';
SPACE_ICONS[18]='<span style="font-size:34px">🌐</span>';
SPACE_ICONS[21]='<span style="font-size:34px">🎒</span>';
const ICON_START=`<svg viewBox="0 0 48 48">
<ellipse cx="24" cy="44" rx="14" ry="3.2" fill="rgba(120,30,70,.25)"/>
<path d="${ICON_HEART}" fill="url(#wgRose)" stroke="rgba(190,40,105,.5)" stroke-width="2"/>
<path d="M15 14 C17.5 11.5 21 10.8 23.5 12.2" stroke="#fff" stroke-width="3.2" stroke-linecap="round" fill="none" opacity=".85"/>
<circle cx="34.5" cy="12.5" r="1.6" fill="#fff" opacity=".9"/>
<circle cx="38" cy="17" r="1.1" fill="#fff" opacity=".7"/>
<path d="M5 6 l1.1 2.6 2.6 1.1 -2.6 1.1 -1.1 2.6 -1.1 -2.6 -2.6 -1.1 2.6 -1.1 Z" fill="#fff" opacity=".95"/>
<path d="M41 38 l0.9 2.1 2.1 0.9 -2.1 0.9 -0.9 2.1 -0.9 -2.1 -2.1 -0.9 2.1 -0.9 Z" fill="#ffd0e4" opacity=".9"/>
</svg>`;

const ICON_GOAL=`<svg viewBox="0 0 48 48">
<ellipse cx="24" cy="44" rx="14" ry="3.2" fill="rgba(120,30,70,.25)"/>
<g transform="translate(20.5 -1.5) scale(.46)"><path d="${ICON_HEART}" fill="#ffc3dc" stroke="rgba(216,78,134,.4)" stroke-width="2"/></g>
<path d="${ICON_HEART}" fill="url(#wgRose)" stroke="rgba(190,40,105,.5)" stroke-width="2"/>
<path d="M15 14 C17.5 11.5 21 10.8 23.5 12.2" stroke="#fff" stroke-width="3" stroke-linecap="round" fill="none" opacity=".85"/>
<path d="M8 6 l1.2 2.8 2.8 1.2 -2.8 1.2 -1.2 2.8 -1.2 -2.8 -2.8 -1.2 2.8 -1.2 Z" fill="#fff" opacity=".95"/>
<path d="M6 14 l1 2.4 2.4 1 -2.4 1 -1 2.4 -1 -2.4 -2.4 -1 2.4 -1 Z" fill="#ffe9a8" opacity=".95"/>
<circle cx="40" cy="30" r="1.3" fill="#fff" opacity=".8"/>
</svg>`;

function buildBoard(){

if(!document.getElementById("iconDefs")) board.insertAdjacentHTML("beforeend",ICON_DEFS);

spaces.forEach((space,index)=>{

const div=document.createElement("div");

div.className="space "+space.type;

if(index===0) div.classList.add("start");

if(index===spaces.length-1) div.classList.add("goal");

div.dataset.index=index;

const isStart=index===0;
const isGoal=index===spaces.length-1;

// 以站點中心為基準絕對定位；格子長軸順著路徑（--tile-rot），內容反轉回正
const sh = space.shape;
div.classList.add(sh.cls);
div.style.left = (space.x + 41 - sh.len/2) + "px";
div.style.top  = (space.y + 41 - sh.wid/2) + "px";
div.style.width  = sh.len + "px";
div.style.height = sh.wid + "px";
div.style.setProperty("--tile-rot", space.rot + "deg");
div.style.setProperty("--tile-rot-neg", (-space.rot) + "deg");

if(isStart){

div.innerHTML='<div class="space-inner"><span class="space-big">'+ICON_START+'</span><span class="space-name">START</span></div>';

}else if(isGoal){

div.innerHTML='<div class="space-inner"><span class="space-name">LOVE<br>終點</span></div>';

}else{

const iconName=SPACE_NAMES[index]?`<span class="space-name">${SPACE_NAMES[index]}</span>`:"";
div.innerHTML=`<div class="space-inner"><span class="space-num">${index}</span><span class="space-icon">${SPACE_ICONS[index]||""}</span>${iconName}</div>`;

}

board.appendChild(div);

});

addLoveFlowers();

drawBoardArt();

// 圖先行版：把棋盤圖放到 #boardImg（2400×1319，置中於 2400×1650 的棋盤世界）
const boardImg=document.getElementById("boardImg");
if(boardImg && typeof BOARD_IMG_DATA_URI!=="undefined") boardImg.src=BOARD_IMG_DATA_URI;
// 全屏雲霧背景（2026-12-28）：同圖 cover＋強模糊鋪滿版面，縮到最小無白雲邊界
const boardBackdrop=document.getElementById("boardBackdrop");
if(boardBackdrop && typeof BOARD_IMG_DATA_URI!=="undefined") boardBackdrop.style.backgroundImage='url("'+BOARD_IMG_DATA_URI+'")';

}

// -------------------------------
// 棋盤圖（分層第一層）：照真格子的位置與形狀，用 SVG 畫出一張漂亮的棋盤圖
// 真格子（HTML）在上面一層是透明的，只留數字/圖示/名稱與發光，
// 所以表面看起來就是一張棋盤圖，但遊戲邏輯仍走真格子，娃娃一定站在正確格上。
// -------------------------------
const ART_HEART_D="M120,210 C60,160 20,120 20,80 C20,45 45,20 80,20 C100,20 115,30 120,45 C125,30 140,20 160,20 C195,20 220,45 220,80 C220,120 180,160 120,210 Z";
function drawBoardArt(){
    // 圖先行版：棋盤圖本身就是背景圖，不再用 SVG 畫石頭（會跟圖上的石頭重疊）
    return;
    const art=document.getElementById("boardArt");
    if(!art) return;
    const NS="http://www.w3.org/2000/svg";
    const mk=(tag,attrs,parent)=>{
        const el=document.createElementNS(NS,tag);
        for(const k in attrs) el.setAttribute(k,attrs[k]);
        (parent||art).appendChild(el);
        return el;
    };
    // 漸層（水彩感：中心亮、邊緣略深）
    const defs=mk("defs",{});
    const grads={
        cream:[["0%","#fdf8ec"],["55%","#f5e6c8"],["100%","#e3cf9f"]],
        gold:[["0%","#fffbe0"],["45%","#ffe89a"],["75%","#ffd24d"],["100%","#f5b81e"]],
        dark:[["0%","#7a8494"],["55%","#4b5563"],["100%","#333d4f"]],
        pink:[["0%","#ffd6ea"],["55%","#ff9ecf"],["100%","#ff5fa8"]]
    };
    for(const name in grads){
        const g=mk("radialGradient",{id:"art"+name,cx:"50%",cy:"35%",r:"68%"},defs);
        grads[name].forEach(([o,c])=>mk("stop",{offset:o,"stop-color":c},g));
    }
    const side={cream:"#a08a6a",gold:"#b8892a",dark:"#2e3748",pink:"#c4487a"};
    const stroke={cream:"rgba(120,100,70,.35)",gold:"rgba(180,130,20,.55)",dark:"rgba(40,50,65,.5)",pink:"rgba(255,255,255,.55)"};
    const kindOf=t=>t==="god"?"gold":t==="trial"?"dark":(t==="start"||t==="goal")?"pink":"cream";
    spaces.forEach((space,index)=>{
        const cx=sPoints[index].x, cy=sPoints[index].y;
        const sh=space.shape, kind=kindOf(space.type);
        const rot=space.rot||0;
        // 遇見神格加一圈淡淡金光暈
        if(space.type==="god"){
            mk("ellipse",{cx,cy,rx:sh.len/2+14,ry:sh.wid/2+14,fill:"rgba(255,200,60,.28)"});
        }
        const drawShape=(dy,fill,sw)=>{
            const g=mk("g",{transform:`translate(${cx} ${cy+dy}) rotate(${rot})`});
            if(space.shape.cls==="shape-love"){
                mk("path",{d:ART_HEART_D,transform:"translate(-120 -120)",fill,stroke:sw,"stroke-width":2},g);
            }else if(space.shape.cls==="shape-start"){
                mk("rect",{x:-sh.len/2,y:-sh.wid/2,width:sh.len,height:sh.wid,rx:sh.wid/2,fill,stroke:sw,"stroke-width":2},g);
            }else{
                mk("ellipse",{cx:0,cy:0,rx:sh.len/2,ry:sh.wid/2,fill,stroke:sw,"stroke-width":2},g);
            }
        };
        drawShape(12,side[kind],side[kind]);   // 石頭厚度（往下 12px 的深色底）
        drawShape(0,`url(#art${kind})`,stroke[kind]);
    });
}

// -------------------------------
// 畫道路（平滑 S 型曲線）
// -------------------------------


// -------------------------------

function drawRoads(){

const pts = spaces.map(s=>({x:s.x+41, y:s.y+41}));

let d = `M ${pts[0].x} ${pts[0].y}`;

for(let i=0;i<pts.length-1;i++){

    const p0=pts[Math.max(i-1,0)];

    const p1=pts[i];

    const p2=pts[i+1];

    const p3=pts[Math.min(i+2,pts.length-1)];

    const c1x=p1.x+(p2.x-p0.x)/6, c1y=p1.y+(p2.y-p0.y)/6;

    const c2x=p2.x-(p3.x-p1.x)/6, c2y=p2.y-(p3.y-p1.y)/6;

    d += ` C ${c1x} ${c1y}, ${c2x} ${c2y}, ${p2.x} ${p2.y}`;

    // 銜接路不畫任何 SVG 標記（2026-11-30：石橋已烘焙進棋盤圖本身，不再用物件拼裝）

}

const wall=document.createElementNS("http://www.w3.org/2000/svg","path");

wall.setAttribute("d", d);

wall.classList.add("road-wall");

roadLayer.appendChild(wall);

const surface=document.createElementNS("http://www.w3.org/2000/svg","path");

surface.setAttribute("d", d);

surface.classList.add("road-surface");

roadLayer.appendChild(surface);

}

// -------------------------------
// 隊伍數量控制
// -------------------------------

function setActiveTeamCount(n) {

    const newCount = Math.max(2, Math.min(6, n));

    if (newCount === activeTeamCount) return;

    // D6：手動 ＋／－ 用計數語意——設前 newCount 隊啟用、其餘關閉，與布林陣列同步
    teamActive = [false, false, false, false, false, false];
    for (let i = 0; i < newCount; i++) teamActive[i] = true;
    activeTeamCount = newCount;

    // 目前隊伍被關掉時拉回最後一隊啟用的隊伍
    if (!teamActive[currentTeam]) {

        currentTeam = newCount - 1;

        updateTurn();

    }

    updateTeamVisibility();

    placePieces();

    saveGame();

}

// 掃碼加入：某隊有人加入就啟用該隊（玩偶出現在 START 等待區）
// 隊伍一旦啟用就保留，斷線也不會消失，可重新登入
function activateTeamFromQR(teamIdx){
    // D6：QR 加入只啟用該隊（不連帶啟用中間沒人的隊，例如只加第 5 隊時第 3、4 隊保持未啟用）
    if(teamIdx<0||teamIdx>5) return;
    if(teamActive[teamIdx]) return;
    teamActive[teamIdx]=true;
    activeTeamCount=teamActive.filter(Boolean).length;
    updateTeamVisibility();
    placePieces();
    saveGame();
}

function updateTeamVisibility() {

    // 右側隊伍設定列
    for (let i = 0; i < 6; i++) {

        const row = document.getElementById("teamRow" + i);

        if (row) row.classList.toggle("hidden", !teamActive[i]); // D6：認布林陣列，不認連續計數

    }

    // 計分板列
    for (let i = 0; i < 6; i++) {

        const row = document.getElementById("scoreRow" + i);

        if (row) row.classList.toggle("hidden", !teamActive[i]); // D6

    }

    // 棋子顯示
    for (let i = 0; i < 6; i++) {

        const piece = document.getElementById("piece" + i);

        if (piece) piece.style.display = teamActive[i] ? "" : "none"; // D6

    }

    // 按鈕 disabled 狀態
    document.getElementById("teamCountMinus").disabled = activeTeamCount <= 2;

    document.getElementById("teamCountPlus").disabled = activeTeamCount >= 6;

    document.getElementById("teamCountNum").textContent = activeTeamCount;
    renderScoreBar();

}


// -------------------------------
// 放置棋子
// -------------------------------

function placePieces() {
    // 未入場(等待區)與已入場分開處理（只處理啟用中的隊伍）
    const waiting = [];
    const posGroups = {};
    teams.forEach((team, index) => {
        if (!teamActive[index]) return; // D6：只處理已啟用的隊伍
        if (!team.entered) {
            waiting.push(index);
            return;
        }
        const pos = team.position;
        if (!posGroups[pos]) posGroups[pos] = [];
        posGroups[pos].push(index);
    });

    // 等待區：五位小朋友以扇形排列在 START 的左下側（不遮住 START）
    // START 位於棋盤左上角落，開闊方向為左側與下方
    const startC = spaces[0];
    const n = waiting.length;
    const cx = startC.x + 41;
    const cy = startC.y + 41;
    const WAIT_R = 110;
    waiting.forEach((idx, i) => {
        const piece = document.getElementById("piece" + idx);
        const t = (n === 1) ? 0.5 : (i / (n - 1));
        const angle = (200 + t * 75) * Math.PI / 180;   // 200°~275°，扇形佈於 START 左上開放側（避開相鄰的 29、1 號格）
        const wx = cx + Math.cos(angle) * WAIT_R;
        const wy = cy + Math.sin(angle) * WAIT_R;
        piece.style.left = (wx - 55) + "px";
        piece.style.top = (wy - 58) + "px";
        piece.style.scale = "1";
    });

    // 已入場：為每個位置的棋子計算偏移並定位
    Object.values(posGroups).forEach(indices => {
        const count = indices.length;
        const baseIdx = indices[0];
        const p = spaces[teams[baseIdx].position];

        // 計算每個棋子的視覺偏移（同格多隊時縮小＋拉開，避免重疊）
        indices.forEach((idx, i) => {
            const piece = document.getElementById("piece" + idx);
            const { dx, dy } = getPieceOffset(count, i);
            piece.style.left = (p.x - 14 + dx) + "px";
            piece.style.top = (p.y - 31 + dy) + "px";
            piece.style.scale = String(getPieceScale(count));
        });
    });

    markActiveTile();
}

// 同格多隊：人偶縮小＋拉開，避免 110px 大人偶互相重疊
// （格子約 180x130，人偶 110 寬；不縮小只拉開會擠出格子外）
function getPieceScale(count){
    if(count<=1) return 1;
    if(count===2) return 0.7;
    if(count===3) return 0.6;
    if(count===4) return 0.55;
    return 0.5;
}
function getPieceOffset(count, i) {
    if (count === 1) {
        return { dx: 0, dy: 0 };
    }
    if (count === 2) {
        // 左右排列，間距 96（縮小後人偶寬約 77，不重疊）
        return { dx: (i === 0 ? -48 : 48), dy: 0 };
    }
    if (count === 3) {
        // 橫排三人，間距 72（縮小後人偶寬約 66，不重疊）
        return { dx: (i - 1) * 72, dy: 0 };
    }
    if (count === 4) {
        // 2x2 方陣，橫間距 80、縱間距 96（縱向以 45° 壓縮計，腳底間距約 68，略大於人偶高 64）
        const row = Math.floor(i / 2);
        const col = i % 2;
        return {
            dx: (col - 0.5) * 80,
            dy: (row - 0.5) * 96
        };
    }
    // 5人：五邊形均勻分佈，半徑 55
    const angle = (i / count) * 2 * Math.PI - Math.PI/2;
    return { dx: Math.cos(angle) * 55, dy: Math.sin(angle) * 55 };
}

// -------------------------------
// 更新隊名
// -------------------------------

function updateNames(){

for(let i=0;i<6;i++){

const _v=document.getElementById("team"+i).value;
if(_v.trim()!==""){ teams[i].name=_v; }

document.getElementById("scoreName"+i).textContent=teams[i].name;

}

document.getElementById("currentTeam").textContent=
teams[currentTeam].name;

}

// -------------------------------
// 更新目前隊伍
// -------------------------------

function updateTurn(){

document.getElementById("currentTeam").textContent=
teams[currentTeam].name;

renderScoreBar();
markActiveTile();

updatePawnDance();

}

// 輪到的隊伍人偶跳舞，待命隊伍不動；走路時不跳（走路動畫優先）
function updatePawnDance(){
for(var i=0;i<teams.length;i++){
var el=document.getElementById("piece"+i);
if(!el) continue;
var shouldDance=(i===currentTeam)&&!el.classList.contains("walking");
el.classList.toggle("dancing",shouldDance);
}
}

// -------------------------------
// 題庫（之後會改成 questions.json）
// -------------------------------


// -------------------------------
// 骰子
// -------------------------------

const dice=document.getElementById("dice");
const diceCube=document.getElementById("diceCube");

// 3D 骰子（2026-12-02）：立方體六面，對面點數和為 7（1-6、2-5、3-4）。
// 顯示某面 = 把立方體轉到該面的 base 角度；擲骰時多轉 2–3 圈再落到該面。
// data-face 仍是目前點數的紀錄（存檔用），與立方體角度同步。
const FACE_ROT = {
    1: [0, 0],
    2: [0, -90],
    3: [-90, 0],
    4: [90, 0],
    5: [0, 90],
    6: [0, 180]
};
let cubeRX = 0, cubeRY = 0;
function setDiceFace(value, tumble){
    const v=parseInt(value,10);
    const f=(v>=1 && v<=6) ? v : 1;
    const base=FACE_ROT[f];
    if(tumble){
        // 往前多轉 2–3 圈，再補到該面的角度（只加不減，轉向不回頭）
        cubeRX += 360*(2 + Math.floor(Math.random()*2));
        cubeRY += 360*(2 + Math.floor(Math.random()*2));
        cubeRX += ((base[0] - cubeRX) % 360 + 360) % 360;
        cubeRY += ((base[1] - cubeRY) % 360 + 360) % 360;
    } else {
        cubeRX = base[0];
        cubeRY = base[1];
    }
    if(diceCube) diceCube.style.transform = "rotateX(" + cubeRX + "deg) rotateY(" + cubeRY + "deg)";
    if(dice) dice.dataset.face = String(f);
}

// 2026-12-17 電視實機：電視瀏覽器不支援 3D transform，側欄立方體六面全被
// backface-visibility 隱藏。擲骰時在主畫面中央顯示 2D 大骰子（點數+數字），不靠 3D。
const PIP_POS={1:["c"],2:["tl","br"],3:["tl","c","br"],4:["tl","tr","bl","br"],5:["tl","tr","c","bl","br"],6:["tl","ml","bl","tr","mr","br"]};
let _diceOverlayTimer=null,_diceCycleTimer=null,_diceSettleTimer=null;
function _drawBigDice(v){
    const face=document.getElementById("diceBigFace"); if(!face) return;
    face.innerHTML=PIP_POS[v].map(p=>'<span class="pip '+p+(v===1?' pip-one':'')+'"></span>').join("");
    const num=document.getElementById("diceBigNum"); if(num) num.textContent=v+" 點";
}
function showBigDice(finalValue){
    const ov=document.getElementById("diceOverlay"); if(!ov) return;
    clearInterval(_diceCycleTimer); clearTimeout(_diceOverlayTimer); clearTimeout(_diceSettleTimer);
    ov.classList.remove("rolling");
    ov.classList.add("show");
    void ov.offsetWidth; // 重啟滾動動畫（連續擲骰也要從頭滾）
    ov.classList.add("rolling");
    _drawBigDice(1+Math.floor(Math.random()*6));
    _diceCycleTimer=setInterval(()=>_drawBigDice(1+Math.floor(Math.random()*6)),70);
    _diceSettleTimer=setTimeout(()=>{ clearInterval(_diceCycleTimer); _drawBigDice(finalValue); },880);
    _diceOverlayTimer=setTimeout(()=>ov.classList.remove("show","rolling"),1800);
}
const rollBtn=document.getElementById("rollBtn");
const bgm=document.getElementById("bgm");
let resumeBgm = false;
const heartSound = new Audio("heart.mp3");
const endSound = new Audio("end.mp3");

endSound.volume = 0.7;

endSound.onended = () => {
    if (resumeBgm && !window.__bgmHold) {
        bgm.play().catch(() => {});
    }
};

heartSound.loop = true;
heartSound.volume = 0.5;

const diceSound = new Audio("dice.mp3");

diceSound.volume = 0.7;
// 預載骰子音效：頁面一開就開始載，否則第一次擲骰要等音檔下載，骰子先轉、聲音才出。
diceSound.preload = "auto";
diceSound.load();

const winnerSound = new Audio("winner.mp3");

winnerSound.volume = 0.8;

// 遇見神音效：神聖鐘聲琶音（god-sound-data.js，base64 data URI 內嵌；
// 原始 MP3 母檔在 ~/workspace/god-event.mp3）
const godEventSound = new Audio(GOD_EVENT_SOUND_DATA_URI);
godEventSound.volume = 0.6;

// 婚姻試煉音效：風雨欲來（trial-sound-data.js，base64 data URI 內嵌；
// 原始 MP3 母檔在 ~/workspace/trial-event.mp3）
const trialEventSound = new Audio(TRIAL_EVENT_SOUND_DATA_URI);
trialEventSound.volume = 0.6;

function playEventSound(type){
    if(type==="god"){
        godEventSound.currentTime=0;
        godEventSound.play().catch(()=>{});
    }else if(type==="trial"){
        trialEventSound.currentTime=0;
        trialEventSound.play().catch(()=>{});
    }
}

// 音訊解鎖（2026-12-18）：主畫面第一次點擊／按鍵後，瀏覽器才允許程式觸發的播放
// （主持人遙控擲骰）。只記錄互動並預載，不靜音試播——試播的非同步暫停會跟擲骰啟動 BGM 打架。
(function unlockAudioOnce(){
    const unlock=()=>{
        window.__audioUnlocked=true;
        try{ bgm.load(); }catch(_){}
        window.removeEventListener("pointerdown",unlock);
        window.removeEventListener("keydown",unlock);
    };
    window.addEventListener("pointerdown",unlock);
    window.addEventListener("keydown",unlock);
})();

function stopEventSound(type){
    if(type==="god"){ godEventSound.pause(); godEventSound.currentTime=0; }
    else if(type==="trial"){ trialEventSound.pause(); trialEventSound.currentTime=0; }
}

// -------------------------------
// 質感提升（2026-12-01）：輕量合成音效（走路／落地）＋櫻花瓣＋得分飄字
// 不新增音檔（push 只能推文字檔），用 Web Audio API 即時合成。
// -------------------------------
let _audioCtx = null;
function _getAudioCtx(){
    if(!_audioCtx){
        try{ _audioCtx = new (window.AudioContext || window.webkitAudioContext)(); }catch(e){ _audioCtx = null; }
    }
    if(_audioCtx && _audioCtx.state === "suspended") _audioCtx.resume().catch(()=>{});
    return _audioCtx;
}
// 走路：輕柔的短促敲擊（每一步）
function playStepSound(){
    const ctx = _getAudioCtx();
    if(!ctx) return;
    try{
        const t = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(190, t);
        osc.frequency.exponentialRampToValueAtTime(140, t + 0.07);
        gain.gain.setValueAtTime(0.22, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
        osc.connect(gain); gain.connect(ctx.destination);
        osc.start(t); osc.stop(t + 0.1);
    }catch(e){}
}
// 落地：低沉柔軟的頓點（抵達終點格時）
function playLandSound(){
    const ctx = _getAudioCtx();
    if(!ctx) return;
    try{
        const t = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(120, t);
        osc.frequency.exponentialRampToValueAtTime(70, t + 0.16);
        gain.gain.setValueAtTime(0.3, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
        osc.connect(gain); gain.connect(ctx.destination);
        osc.start(t); osc.stop(t + 0.22);
    }catch(e){}
}

// D12c：操作音效（沿用走路／落地音的 _getAudioCtx 合成做法，不新增音檔；音量小，不蓋過 BGM）
// 按鈕 tick：極短高音；得分：上揚兩音；換隊：輕柔提示音
function _playTone(freq, startAt, dur, gainVal, type){
    const ctx = _getAudioCtx();
    if(!ctx) return;
    try{
        const t = ctx.currentTime + startAt;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = type || "sine";
        osc.frequency.setValueAtTime(freq, t);
        gain.gain.setValueAtTime(gainVal, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
        osc.connect(gain); gain.connect(ctx.destination);
        osc.start(t); osc.stop(t + dur + 0.02);
    }catch(e){}
}
function playClickSound(){ _playTone(660, 0, 0.06, 0.15); } // D12c：按鈕 tick
function playScoreSound(){ _playTone(523, 0, 0.12, 0.18); _playTone(784, 0.09, 0.16, 0.18); } // D12c：得分上揚兩音
function playTurnSound(){ _playTone(440, 0, 0.1, 0.15); _playTone(587, 0.08, 0.14, 0.15); } // D12c：換隊輕柔提示音

// 櫻花瓣：12 片，位置／大小／速度／延遲隨機，CSS 動畫驅動
(function createPetals(){
    const layer = document.getElementById("petalLayer");
    if(!layer) return;
    for(let i = 0; i < 12; i++){
        const p = document.createElement("div");
        p.className = "petal";
        const size = 9 + Math.random() * 7;
        p.style.width = size + "px";
        p.style.height = size + "px";
        p.style.left = (Math.random() * 96) + "%";
        p.style.animationDuration = (11 + Math.random() * 9) + "s";
        p.style.animationDelay = (-Math.random() * 18) + "s";
        layer.appendChild(p);
    }
})();

// 得分飄字：從該隊人偶頭頂飄起 +1 / +2
function floatScore(index, point, label){
    const piece = document.getElementById("piece" + index);
    if(!piece) return;
    const r = piece.getBoundingClientRect();
    const el = document.createElement("div");
    el.className = "score-float";
    el.textContent = label || ("+" + point);
    el.style.left = (r.left + r.width / 2) + "px";
    el.style.top = (r.top - 6) + "px";
    document.body.appendChild(el);
    setTimeout(()=>{ el.remove(); }, 1200);
}

const musicBtn=document.getElementById("musicBtn");

const questionBox=document.getElementById("questionBox");
const questionOverlay=document.getElementById("questionOverlay");

const overlayQuestion=document.getElementById("overlayQuestion");

const startAnswerBtn=document.getElementById("startAnswerBtn");

const closeQuestionBtn=document.getElementById("closeQuestionBtn");

const correctBtn=document.getElementById("correctBtn");

const excellentBtn=document.getElementById("excellentBtn");

// 題目按鈕在頂層綁定一次（第一次出題前主持人遙控也能生效；
// showQuestion 內不再重複綁定，forceGod/forceTrial 流程內仍會暫時覆寫）
// D15：一般題按「關閉」也算回合結束（0 分），自動換到下一隊——
// 否則關閉後還停在同一隊、擲骰又恢復，等於同一隊可以免費再骰一次。
function closeQuestionWithoutScore(){
    stopAnswerWait(); // 防呆：無讀秒等待中按關閉題目也要能強制結束
    releaseBgm();
    if(!pendingQuestion) return; // 沒有待答題目時只是關掉浮層，不換隊
    currentDeadline=0;
    pendingQuestion=null;
    questionBox.textContent="未計分，自動換到下一隊…";
    rollBtn.disabled=true;
    if(autoAdvanceTimer) clearTimeout(autoAdvanceTimer);
    autoAdvanceTimer=setTimeout(()=>{ autoAdvanceTimer=null; advanceToNextTeam(); },1200);
}
closeQuestionBtn.onclick=()=>{ questionOverlay.classList.remove("show"); closeQuestionWithoutScore(); };
// D12c：關閉鈕 tick（用 addEventListener，forceGod／forceTrial 覆寫 onclick 時仍保留）
closeQuestionBtn.addEventListener("click", ()=>{ playClickSound(); });
// 把目前題目推到 Firebase，讓手機端同步作答（20 秒倒數以 deadline 為準）
function pushQuestionToFirebase(){
    if(!ROOM_CODE) return;
    const text=(overlayQuestion.textContent||"").trim();
    if(!text) return;
    closeRevealStarWindow(); // 新題開始，上一題送星窗關閉
    const qid=Date.now();
    currentQid=qid;
    questionPushedAt=Date.now(); // D16：記下推送時間，供開獎寬鬆比對
    const kind=pendingKind();
    const noTimer=(kind==="god"||kind==="trial"); // 2026-12-18 Peng：遇見神／婚姻試煉不讀秒
    // 加時卡：一般題觸發，30秒起算（只套啟用後開始的下一題一般題）
    currentQuestionSeconds=20;
    if(!noTimer && kind==="normal" && consumeArmedItem(currentTeam,"time")){
        currentQuestionSeconds=30;
        questionBox.textContent="⏰ 多聊一會啟用：本題 30 秒";
        glowScoreCard(currentTeam);
    }
    const deadline=noTimer?0:serverNow()+currentQuestionSeconds*1000; // D2：用伺服器校正時間，不用本地 Date.now()（qid 仍用 Date.now()，只是唯一識別）
    currentDeadline=deadline; // D13：存下 deadline，重整後可恢復倒數（無讀秒題為 0）
    set(ref(db,"rooms/"+ROOM_CODE+"/question"),{
        text:text,
        teamIdx:currentTeam,
        deadline:deadline,
        noTimer:noTimer,
        kind:kind,
        qid:qid
    }).catch((e)=>{ console.warn("題目推送失敗",e); });
    set(ref(db,"rooms/"+ROOM_CODE+"/gameState"),{phase:"answering",roundId:qid,currentTeamId:currentTeam,startedAt:serverNow(),deadlineAt:deadline,kind:kind}).catch(()=>{});
    saveGame(); // D13：出題當下就存（含 currentQid／currentDeadline／pendingQuestion），重整才有得恢復
}

// A2：共用開始作答流程（題目層「開始作答」與側欄「開始作答」同一條路）
// A5：計分兩階段——題目層剛出現時只留「開始作答」＋關閉，開獎回來計分時才顯示 ＋1／＋2
function beginAnswering(){
    if(!pendingQuestion) return;
    // 2026-12-18 Peng：婚姻試煉只需要呈現題目，不推手機作答、不進等待畫面；
    // 主控／側欄再按開始作答也不動作，題目就留在全螢幕等主控判定
    if(pendingKind()==="trial"){ presentTrialQuestion(); return; }
    questionOverlay.classList.remove("show");
    pushQuestionToFirebase();
    startCountdown();
}
// 2026-12-18 Peng：婚姻試煉簡化——只在主畫面全螢幕呈現題目，
// 不讀秒、不推手機、不等答案；主控按試煉成功（日出）／修復關係判定，結束自動下一隊。
// （v76 進試煉直接 beginAnswering 會關掉題目層只剩🌑等待畫面，看起來像壞掉）
function presentTrialQuestion(tq){
    if(typeof tq==="string" && tq) pendingQuestion="🌑 婚姻試煉\n"+tq;
    if(pendingKind()!=="trial") return;
    noTimerWaiting=false;
    currentQid=0;
    currentDeadline=0;
    if(countdownTimer){ clearInterval(countdownTimer); countdownTimer=null; }
    const co=document.getElementById("countdownOverlay"); if(co) co.classList.remove("show");
    const ro=document.getElementById("revealOverlay"); if(ro) ro.classList.remove("show");
    questionBox.textContent=pendingQuestion;
    overlayQuestion.textContent=pendingQuestion;
    setQuestionButtonsForAnswer(); // 試煉時開始作答鈕隱藏，只留關閉（防呆）
    // 還原預設按鈕行為（forceTrial 之後會再覆寫成接回結算的版本）
    closeQuestionBtn.onclick=()=>{ questionOverlay.classList.remove("show"); closeQuestionWithoutScore(); };
    correctBtn.onclick=()=>{ scoreCurrentTeam(1); questionOverlay.classList.remove("show"); };
    excellentBtn.onclick=()=>{ scoreCurrentTeam(2); questionOverlay.classList.remove("show"); };
    questionOverlay.classList.add("show");
    holdBgm(); // 試煉期間 BGM 停播，判定結束（日出／修復）才恢復
    saveGame();
}
// 自動換隊計時器（計分後延遲換隊；Undo 時取消，避免還原後還自動跳隊）
let autoAdvanceTimer=null;
function scoreCurrentTeam(point, opts){
    stopAnswerWait();
    releaseBgm();
    // 得分加一卡：只有主持人實際判給+1/+2才觸發自動再+1；系統自動給分（領受祝福等 opts.auto）不觸發不消耗；
    // 給0分/取消題不走這裡，卡片繼續 armed。每隊每場最多觸發1次（bpConsumeArmed 把關）。
    const hostPoint=point;
    let capBonus=false;
    if(point>0 && !(opts&&opts.auto) && consumeArmedItem(currentTeam,"cap")){
        point+=1; capBonus=true; glowScoreCard(currentTeam); floatScore(currentTeam,1,"道具+1");
    }
    addScore(currentTeam, point);
    if(ROOM_CODE){
        set(ref(db,"rooms/"+ROOM_CODE+"/lastScore"),
            {teamIdx:currentTeam,host:hostPoint,bonus:capBonus?1:0,total:point,at:serverNow()}).catch(()=>{});
    }
    playScoreSound(); // D12c：計分上揚兩音（放這裡可覆蓋主按鈕與 forceGod／forceTrial 的覆寫 handler）
    currentDeadline=0; // D13：已計分，題目結束，重整不再恢復倒數
    pendingQuestion=null;
    questionBox.textContent="主持+"+hostPoint+(capBonus?"・道具+1":"")+"・合計+"+point+" 分，自動換到下一隊…";
    rollBtn.disabled=true;
    // 自動換隊：讓主持人看一下計分結果，再自動跳到下一隊（不再需要手動按下一隊）
    if(autoAdvanceTimer) clearTimeout(autoAdvanceTimer);
    autoAdvanceTimer=setTimeout(()=>{ autoAdvanceTimer=null; advanceToNextTeam(); },1200);
}
function setQuestionButtonsForAnswer(){
    correctBtn.style.display="none";
    excellentBtn.style.display="none";
    // 2026-12-18 Peng：婚姻試煉不需要開始作答按鈕
    startAnswerBtn.style.display = pendingKind()==="trial" ? "none" : "";
}
function setQuestionButtonsForScore(){
    correctBtn.style.display="";
    excellentBtn.style.display="";
    startAnswerBtn.style.display="none";
}

startAnswerBtn.onclick=()=>{ beginAnswering(); };

// C6：側欄「顯示題目」——把目前待答題目重新推上全螢幕題目層（作答階段按鈕）；
// 無待答題目時不動作，題目框顯示提示
document.getElementById("showQuestionBtn").addEventListener("click",()=>{
    if(moving) return;
    if(!pendingQuestion){ questionBox.textContent="目前沒有待回答的題目"; return; }
    overlayQuestion.textContent=pendingQuestion;
    questionOverlay.classList.add("show");
    setQuestionButtonsForAnswer();
});

correctBtn.onclick=()=>{ scoreCurrentTeam(1); questionOverlay.classList.remove("show"); };
excellentBtn.onclick=()=>{ scoreCurrentTeam(2); questionOverlay.classList.remove("show"); };

// D16（2026-12-05）：開獎取答案——題號對上就用；對不上時，只要是本題推送後才寫入的
// 也顯示，不直接判未作答（主持人重推題目後，先送出的答案不再被過濾掉）。
// 手機時鐘與主機可能差幾秒，留 15 秒寬容。
function _pickAnswer(entry){
    if(!entry||typeof entry!=="object") return "";
    const text=(entry.text||"").trim();
    if(!text) return "";
    if(entry.qid===currentQid) return text;
    if(questionPushedAt&&entry.at&&entry.at>=questionPushedAt-15000) return text;
    return "";
}
// 2026-12-17 電視實機：答案有進 Firebase 但開獎空白。作答身分切換/隊伍索引
// 對不上時，本隊欄位是空的；改以 qid 為準跨隊找回本題答案（qid 全域唯一，不會串題）。
function _answersForCurrent(){
    const teamAns=(answersCache&&answersCache[currentTeam])||{};
    let hus=_pickAnswer(teamAns.husband), wife=_pickAnswer(teamAns.wife);
    if((!hus||!wife)&&answersCache){
        for(const k of Object.keys(answersCache)){
            const a=answersCache[k]||{};
            if(!hus&&a.husband&&a.husband.qid===currentQid) hus=_pickAnswer(a.husband);
            if(!wife&&a.wife&&a.wife.qid===currentQid) wife=_pickAnswer(a.wife);
        }
    }
    return {hus,wife};
}

// -------------------------------
// 共鳴星（2026-12-19 Peng 定義）：不是快選投票。
// 主夫妻答案揭曉後，其他等待隊伍看了答案，在手機點 ⭐ 送星給當回合夫妻。
// 每隊每題最多 1 顆（stars/{qid}/{fromTeam} 去重）、不送不扣分、不顯示誰沒送、
// 星星累積在收到隊伍名下、不換主比分；結算另頒「最有共鳴夫妻」。
// -------------------------------
function renderStars(){
    teams.forEach((team,index)=>{
        const el=document.getElementById("teamStars"+index);
        if(el) el.textContent="⭐"+(team.stars||0);
    });
    renderScoreBar();
}
function currentRevealStarCount(){
    const byFrom=(starsCache&&currentQid)?starsCache[currentQid]:null;
    if(!byFrom||typeof byFrom!=="object") return 0;
    let n=0;
    for(const from of Object.keys(byFrom)){
        const e=byFrom[from];
        if(e&&e.toTeam===currentTeam&&Number(from)!==currentTeam) n++;
    }
    return n;
}
function updateRevealStars(){
    const el=document.getElementById("revealStars");
    if(!el) return;
    const n=currentRevealStarCount();
    el.textContent=n>0?("⭐".repeat(Math.min(n,5))+" "+n+" 顆共鳴星"):"等待其他夫妻送上共鳴星…";
}
function publishRevealStarWindow(){
    if(!ROOM_CODE||!currentQid||revealPublishedQid===currentQid) return;
    revealPublishedQid=currentQid;
    set(ref(db,"rooms/"+ROOM_CODE+"/reveal"),{qid:currentQid,teamIdx:currentTeam,open:true,at:serverNow()}).catch((e)=>{ console.warn("送星窗廣播失敗",e); });
    set(ref(db,"rooms/"+ROOM_CODE+"/gameState"),{phase:"reveal",roundId:currentQid,currentTeamId:currentTeam,startedAt:serverNow(),deadlineAt:0,kind:pendingKind()}).catch(()=>{});
}
function closeRevealStarWindow(){
    if(!ROOM_CODE||!revealPublishedQid) return;
    const qid=revealPublishedQid;
    revealPublishedQid=0;
    set(ref(db,"rooms/"+ROOM_CODE+"/reveal"),{qid:qid,teamIdx:currentTeam,open:false,at:serverNow()}).catch(()=>{});
}
// Firebase stars 為星星總數的唯一真相來源：重整／重連後由此重算，不靠本地累加
function recomputeStarsFromCache(){
    const totals=[0,0,0,0,0,0];
    if(starsCache&&typeof starsCache==="object"){
        for(const qid of Object.keys(starsCache)){
            const byFrom=starsCache[qid];
            if(!byFrom||typeof byFrom!=="object") continue;
            for(const from of Object.keys(byFrom)){
                const e=byFrom[from];
                if(e&&Number.isInteger(e.toTeam)&&e.toTeam>=0&&e.toTeam<6&&Number(from)!==e.toTeam) totals[e.toTeam]++;
            }
        }
    }
    let changed=false;
    teams.forEach((team,i)=>{ if(team.stars!==totals[i]){ team.stars=totals[i]; changed=true; } });
    renderStars();
    updateRevealStars();
    if(changed) saveGame();
}

// 開獎：把雙方答案顯示在開獎畫面（未作答顯示空白）
function showReveal(){
    noTimerWaiting=false;
    currentDeadline=0; // D13：已開獎，題目結束，重整不再恢復倒數
    const title=document.getElementById("revealTitle");
    const husEl=document.getElementById("revealHusband");
    const wifeEl=document.getElementById("revealWife");
    const overlay=document.getElementById("revealOverlay");
    if(!title||!husEl||!wifeEl||!overlay) return;
    title.textContent=(overlayQuestion.textContent||"").trim();
    const {hus,wife}=_answersForCurrent();
    // 電視瀏覽器可能吃掉部分 CSS，答案文字樣式直接寫 inline 保證看得見
    [husEl,wifeEl].forEach(el=>{ el.style.color="#5b3a44"; el.style.fontSize="clamp(18px,1.25vw,24px)"; el.style.lineHeight="1.55"; el.style.fontWeight="700"; el.style.minHeight="0"; el.style.display="block"; el.style.overflow="hidden"; });
    if(hus){ husEl.textContent=hus; husEl.classList.remove("empty"); }
    else { husEl.textContent="（未作答）"; husEl.classList.add("empty"); }
    if(wife){ wifeEl.textContent=wife; wifeEl.classList.remove("empty"); }
    else { wifeEl.textContent="（未作答）"; wifeEl.classList.add("empty"); }
    // 2026-12-18 Peng：遇見神揭曉頁的計分鈕改「領受祝福」（直接 +2 換隊）；
    // 一般題維持「計分」回題目頁選 +1/+2
    const _rsBtn=document.getElementById("revealScoreBtn");
    if(_rsBtn) _rsBtn.textContent = pendingKind()==="god" ? "✝️ 領受祝福" : "💕 計分";
    publishRevealStarWindow(); // 揭曉＝開啟送星窗（一般題與遇見神；試煉不走 showReveal）
    updateRevealStars();
    overlay.classList.add("show");
    // 長答案自動縮字，確保完整顯示在框內、不裁切不出捲軸
    [husEl,wifeEl].forEach(el=>{
        let size=parseFloat(getComputedStyle(el).fontSize)||24;
        while(el.scrollHeight>el.clientHeight+2 && size>13){
            size-=1; el.style.fontSize=size+"px";
        }
    });
}

// 2026-12-18 Peng：領受祝福——遇見神專用，關掉答案頁、直接 +2、自動下一隊，
// 不回題目頁點 +1/+2。主畫面揭曉鈕與主控 host/blessing 同一條路。
// 防呆：不是遇見神題目時不動作（pending 清掉後重複按也不會重複 +2）。
function receiveBlessing(){
    if(pendingKind()!=="god") return;
    stopAnswerWait(); // 關揭曉／等待／題目層
    questionOverlay.classList.remove("show");
    const r=forcedResolve;
    scoreCurrentTeam(2,{auto:true}); // 系統自動給分：不觸發得分加一卡
    questionBox.textContent="✝️ 領受祝福，＋2 分，自動換到下一隊…";
    if(r){ forcedResolve=null; r(); } // 終點強制遇見神：接回結算流程
}

// 開獎畫面的計分鈕：一般題回題目畫面讓主持人點 +1 / +2；遇見神＝領受祝福
document.getElementById("revealScoreBtn").addEventListener("click",()=>{
    if(pendingKind()==="god"){ receiveBlessing(); return; }
    document.getElementById("revealOverlay").classList.remove("show");
    questionOverlay.classList.add("show");
    setQuestionButtonsForScore();
});

// C6：開獎「跳過計分／直接下一隊」——關開獎層、清掉本題待答狀態，直接走下一隊流程
document.getElementById("revealSkipBtn").addEventListener("click",()=>{
    stopAnswerWait();
    document.getElementById("revealOverlay").classList.remove("show");
    pendingQuestion=null;
    document.getElementById("nextBtn").click();
});

let moving=false;
let history = [];

// -------------------------------
// 自動存檔（2026-11-30：重新整理 / 瀏覽器當掉後可接著玩）
// 每次狀態變動就存一份到 localStorage；載入時若有存檔就還原，
// 連房間碼一起存，手機不用重掃。回大廳時清除存檔。
// D4：loadSave 逐欄位驗證＋損壞欄位以預設值取代；嚴重損壞丟棄整份並改讀備份 key。
// D5：history 上限 100 筆；QuotaExceededError 警告一次，改存不含 history 的精簡版。
// D13：加存 currentQid／currentDeadline／pendingQuestion，重整後可恢復倒數。
// -------------------------------
const SAVE_KEY = "coupleBoardGameSave";
const SAVE_BAK_KEY = "coupleBoardGameSaveBak"; // D4：備份 key，每次 saveGame 成功時同步寫
let saveQuotaWarned = false; // D5：存檔空間警告每頁只顯示一次
let loadSaveDiscarded = false; // D4：主檔＋備份都嚴重損壞時為 true，restoreGame 顯示一次提示

function _clampInt(v, lo, hi, dflt){
    const n = (typeof v === "number" && Number.isFinite(v)) ? Math.trunc(v) : dflt;
    return Math.max(lo, Math.min(hi, n));
}
function _defaultJourney(){
    return { hasMetGod: false, hasTrial: false, usedGodQuestions: [], usedTrialQuestions: [] };
}
function _sanitizeTeam(t, idx){
    // D4：單隊損壞只修該隊，不丟整份存檔
    const dflt = { name: ["第一隊","第二隊","第三隊","第四隊","第五隊","第六隊"][idx],
        position: 0, score: 0, stars: 0, entered: false, skipNext: false, journey: _defaultJourney() };
    if(!t || typeof t !== "object") return dflt;
    const j = (t.journey && typeof t.journey === "object") ? t.journey : {};
    return {
        name: (typeof t.name === "string" && t.name) ? t.name : dflt.name,
        position: _clampInt(t.position, 0, 30, 0), // D4：position 夾到 0–30，99 這類壞值不再讓 placePieces 拋錯
        score: (typeof t.score === "number" && Number.isFinite(t.score)) ? Math.trunc(t.score) : 0,
        stars: _clampInt(t.stars, 0, 999, 0), // 共鳴星（舊存檔無此欄位→0）
        backpack: _bpNorm(t.backpack||{items:[]}),
        entered: !!t.entered,
        skipNext: !!t.skipNext, // 隨機事件跳過旗標（存檔要保存）
        journey: {
            hasMetGod: !!j.hasMetGod,
            hasTrial: !!j.hasTrial,
            usedGodQuestions: Array.isArray(j.usedGodQuestions) ? j.usedGodQuestions.filter(q => typeof q === "string") : [],
            usedTrialQuestions: Array.isArray(j.usedTrialQuestions) ? j.usedTrialQuestions.filter(q => typeof q === "string") : []
        }
    };
}
function _sanitizeHistoryEntry(e){
    // D4：history 每筆須結構完整（currentTeam、dice、各隊 position／score 皆為數值），否則整筆丟棄
    // 六隊版：接受舊存檔的 5 隊 history，補第六隊預設值
    if(!e || typeof e !== "object") return null;
    if(!Array.isArray(e.teams) || (e.teams.length !== 5 && e.teams.length !== 6)) return null;
    for(const t of e.teams){
        if(!t || typeof t !== "object") return null;
        if(typeof t.position !== "number" || !Number.isFinite(t.position)) return null;
        if(typeof t.score !== "number" || !Number.isFinite(t.score)) return null;
    }
    const histTeams = e.teams.map((t, i) => _sanitizeTeam(t, i));
    while(histTeams.length < 6) histTeams.push(_sanitizeTeam(null, histTeams.length));
    return {
        currentTeam: _clampInt(e.currentTeam, 0, 5, 0),
        dice: (typeof e.dice === "string" && /^[1-6]$/.test(e.dice)) ? e.dice : "1",
        teams: histTeams
    };
}
function _sanitizeSave(data){
    // 頂層嚴重損壞（非物件、版本不對、隊伍不是陣列）→ 整份無效，回傳 null 由呼叫端改讀備份
    // 六隊版：接受舊存檔的 5 隊，補第六隊預設值（未啟用）
    if(!data || typeof data !== "object" || data.v !== 1) return null;
    if(!Array.isArray(data.teams) || (data.teams.length !== 5 && data.teams.length !== 6)) return null;
    const out = {};
    out.v = 1;
    out.teams = data.teams.map((t, i) => _sanitizeTeam(t, i));
    while(out.teams.length < 6) out.teams.push(_sanitizeTeam(null, out.teams.length));
    out.currentTeam = _clampInt(data.currentTeam, 0, 5, 0);
    const savedCount = _clampInt(data.activeTeamCount, 0, 6, 2);
    // D6：teamActive 還原；舊存檔沒有該欄位時用 activeTeamCount 推導（前 N 隊為 true）
    if(Array.isArray(data.teamActive) && (data.teamActive.length === 5 || data.teamActive.length === 6) && data.teamActive.every(v => typeof v === "boolean")){
        out.teamActive = data.teamActive.slice();
        while(out.teamActive.length < 6) out.teamActive.push(false);
    } else if(data.teams.every(t => t && typeof t.active === "boolean")){
        out.teamActive = data.teams.map(t => !!t.active);
        while(out.teamActive.length < 6) out.teamActive.push(false);
    } else {
        out.teamActive = [false, false, false, false, false, false];
        for(let i = 0; i < savedCount; i++) out.teamActive[i] = true;
    }
    out.activeTeamCount = out.teamActive.filter(Boolean).length;
    out.gameOver = !!data.gameOver;
    out.dice = (typeof data.dice === "string" && /^[1-6]$/.test(data.dice)) ? data.dice : "1";
    out.roomCode = (typeof data.roomCode === "string" && /^[A-HJ-NP-Z2-9]{4}$/.test(data.roomCode)) ? data.roomCode : "";
    out.history = Array.isArray(data.history)
        ? data.history.map(_sanitizeHistoryEntry).filter(Boolean).slice(-100) // D5：讀檔時也只留最近 100 筆
        : [];
    // D13：倒數恢復用欄位
    out.currentQid = (typeof data.currentQid === "number" && Number.isFinite(data.currentQid)) ? Math.trunc(data.currentQid) : 0;
    out.currentDeadline = (typeof data.currentDeadline === "number" && Number.isFinite(data.currentDeadline)) ? data.currentDeadline : 0;
    out.pendingQuestion = (typeof data.pendingQuestion === "string" && data.pendingQuestion) ? data.pendingQuestion : null;
    out.globalCount = _clampInt(data.globalCount, 0, 2, 0);
    out.lastGlobalRound = _clampInt(data.lastGlobalRound, -1, 999, -1);
    out.turnCounter = _clampInt(data.turnCounter, 0, 9999, 0);
    out.finishState = (data.finishState && typeof data.finishState==="object" && ["closing","final","done"].includes(data.finishState.phase))
        ? {phase:data.finishState.phase,
           firstTeam:_clampInt(data.finishState.firstTeam,0,5,0),
           remaining:Array.isArray(data.finishState.remaining)?data.finishState.remaining.filter(i=>Number.isInteger(i)&&i>=0&&i<6):[],
           finalPending:Array.isArray(data.finishState.finalPending)?data.finishState.finalPending.filter(i=>Number.isInteger(i)&&i>=0&&i<6):[],
           awards:(data.finishState.awards&&typeof data.finishState.awards==="object")?data.finishState.awards:{}}
        : null;
    return out;
}
function _loadSaveFromKey(key){
    try{
        const raw = localStorage.getItem(key);
        if(!raw) return null;
        return _sanitizeSave(JSON.parse(raw));
    }catch(e){ return null; }
}
function _buildSavePayload(includeHistory){
    return {
        v: 1,
        teams: JSON.parse(JSON.stringify(teams)),
        currentTeam,
        activeTeamCount,
        teamActive: teamActive.slice(), // D6
        gameOver,
        dice: dice.dataset.face || "1",
        roomCode: ROOM_CODE,
        history: includeHistory ? history : [], // D5：精簡版不含 history
        currentQid, // D13
        currentDeadline, // D13
        pendingQuestion, // D13
        globalCount, lastGlobalRound, turnCounter, finishState
    };
}
function saveGame(){
    // D5：history 上限 100 筆（超過時丟最舊的），寫入量不再隨局數無限成長
    if(history.length > 100) history.splice(0, history.length - 100);
    let json;
    try{
        json = JSON.stringify(_buildSavePayload(true));
        localStorage.setItem(SAVE_KEY, json);
    }catch(e){
        const quota = e && (e.name === "QuotaExceededError" || e.code === 22 || e.name === "NS_ERROR_DOM_QUOTA_REACHED");
        if(quota && !saveQuotaWarned){
            // D5：滿了只警告一次（題目框文字＋console，不用 alert 擋流程）
            saveQuotaWarned = true;
            console.warn("⚠️ localStorage 已滿，存檔可能無法保留，請盡快結束本局", e);
            try{ questionBox.textContent = "⚠️ 存檔空間已滿，舊紀錄可能無法保留，請盡快結束本局"; }catch(_){}
        }
        if(quota){
            // D5：改存不含 history 的精簡版，至少保住隊伍／位置／分數／輪次
            try{ localStorage.setItem(SAVE_KEY, JSON.stringify(_buildSavePayload(false))); }catch(_){}
        }
        return;
    }
    // D4：主檔寫成功才同步寫備份（備份失敗不影響遊戲、不警告）
    try{ localStorage.setItem(SAVE_BAK_KEY, json); }catch(_){}
}
function clearSave(){
    try{ localStorage.removeItem(SAVE_KEY); }catch(e){}
    try{ localStorage.removeItem(SAVE_BAK_KEY); }catch(e){} // D4：清存檔時備份一起清，否則舊備份會在下次載入時復活
}
function loadSave(){
    const main = _loadSaveFromKey(SAVE_KEY);
    if(main) return main;
    const bak = _loadSaveFromKey(SAVE_BAK_KEY);
    if(bak){
        console.warn("主存檔損壞，已改讀備份存檔");
        return bak;
    }
    // 主檔＋備份都無效（且確實有存過檔）→ 標記已丟棄，restoreGame 顯示一次提示
    try{
        if(localStorage.getItem(SAVE_KEY) || localStorage.getItem(SAVE_BAK_KEY)) loadSaveDiscarded = true;
    }catch(e){}
    return null;
}
function restoreGame(){
    const data = loadSave();
    if(!data){
        // D4：整份存檔嚴重損壞已丟棄，顯示一次提示（題目框文字，不用 alert 擋流程）
        if(loadSaveDiscarded){
            console.warn("存檔已損壞無法還原，已重新開始新遊戲");
            try{ questionBox.textContent = "⚠️ 先前的存檔已損壞，已重新開始新遊戲"; }catch(e){}
        }
        return false;
    }
    data.teams.forEach((t, i) => {
        if(!teams[i] || !t) return;
        teams[i].position = t.position|0;
        teams[i].score = t.score|0;
        teams[i].stars = t.stars|0;
        teams[i].backpack = _bpNorm(t.backpack||{items:[]});
        if(typeof t.name === "string" && t.name) {
            teams[i].name = t.name;
            // 隊名輸入框也要同步寫回，否則下次擲骰 updateNames() 會用輸入框的舊名字蓋掉
            const input = document.getElementById("team" + i);
            if(input) input.value = t.name;
        }
        teams[i].entered = !!t.entered;
        if(t.journey) teams[i].journey = JSON.parse(JSON.stringify(t.journey));
    });
    currentTeam = data.currentTeam|0;
    if(currentTeam < 0) currentTeam = 0;
    if(currentTeam > 5) currentTeam = 5;
    // D6：還原 teamActive（loadSave 已驗證／由舊 activeTeamCount 推導）；計數與布林陣列同步
    if(Array.isArray(data.teamActive) && data.teamActive.length === 6){
        teamActive = data.teamActive.map(Boolean);
    } else {
        teamActive = [false, false, false, false, false, false];
        for(let i = 0; i < Math.min(6, data.activeTeamCount|0); i++) teamActive[i] = true;
    }
    activeTeamCount = teamActive.filter(Boolean).length;
    // 目前隊伍未啟用時，移到第一隊已啟用的隊伍
    if(activeTeamCount > 0 && !teamActive[currentTeam]) currentTeam = teamActive.findIndex(Boolean);
    gameOver = !!data.gameOver;
    globalCount = data.globalCount|0;
    lastGlobalRound = (typeof data.lastGlobalRound==="number")?data.lastGlobalRound:-1;
    turnCounter = data.turnCounter|0;
    finishState = data.finishState || null;
    // 背包鏡像先用存檔，Firebase 監聽回來後以 Firebase 為準
    teams.forEach((t,i)=>{ backpackCache[i]=JSON.parse(JSON.stringify(t.backpack||{items:[]})); });
    if(Array.isArray(data.history)) history = data.history;
    if(typeof data.dice === "string") setDiceFace(data.dice);
    // 隊名已寫回輸入框，這裡再同步計分板上的隊名
    updateNames();
    updateTeamVisibility();
    placePieces();
    updateTurn();
    teams.forEach((team, index) => {
        const s1 = document.getElementById("score" + index);
        if(s1) s1.textContent = team.score;
        const s2 = document.getElementById("teamScore" + index);
        if(s2) s2.textContent = team.score;
    });
    renderStars();
    // D13：答題中途重整——若 deadline 未過期，從剩餘秒數恢復倒數；已過期則提示中斷
    if(!gameOver && data.pendingQuestion && (data.pendingQuestion.startsWith("🌑") || (data.currentQid && (data.currentDeadline || data.pendingQuestion.startsWith("✝️"))))){
        const remainMs = data.currentDeadline - serverNow();
        if(data.pendingQuestion.startsWith("🌑")){
            // 婚姻試煉重整後直接重新呈現題目，等主控判定
            pendingQuestion = data.pendingQuestion;
            presentTrialQuestion();
        } else if(!data.currentDeadline){
            // 無讀秒題（遇見神）重整後恢復等待，不判中斷
            currentQid = data.currentQid;
            currentDeadline = 0;
            pendingQuestion = data.pendingQuestion;
            overlayQuestion.textContent = pendingQuestion;
            questionBox.textContent = pendingQuestion;
            setQuestionButtonsForAnswer();
            startNoTimerWait();
        } else if(remainMs > 0){
            currentQid = data.currentQid;
            currentDeadline = data.currentDeadline;
            pendingQuestion = data.pendingQuestion;
            overlayQuestion.textContent = pendingQuestion;
            questionBox.textContent = pendingQuestion;
            setQuestionButtonsForAnswer();
            startCountdown(Math.ceil(remainMs / 1000));
        } else {
            currentQid = 0;
            currentDeadline = 0;
            pendingQuestion = null;
            questionBox.textContent = "上一題已中斷，請重新出題";
        }
    }
    if(gameOver){
        rollBtn.disabled = true;
        showWinner();
    }
    return true;
}

// -------------------------------
// 終點前補完：強制完成缺失旅程
// -------------------------------

function pickRandomFrom(arr, used){
    const available=arr.filter(q=>!used.includes(q));
    return available.length>0
        ? available[Math.floor(Math.random()*available.length)]
        : arr[Math.floor(Math.random()*arr.length)];
}

// 全場去重（2026-12-01）：所有隊伍已抽過的神題 / 試煉題合併成一份清單，
// 抽題時排除全場已用過的，跨隊也不重複。清單是從隊伍資料算出來的，
// 所以 Undo 與自動存檔不用另外處理（隊伍資料還原，清單就跟著還原）。
function allUsedGodQuestions(){
    const used=[];
    teams.forEach(t=>{ if(t.journey&&t.journey.usedGodQuestions) used.push(...t.journey.usedGodQuestions); });
    return used;
}
function allUsedTrialQuestions(){
    const used=[];
    teams.forEach(t=>{ if(t.journey&&t.journey.usedTrialQuestions) used.push(...t.journey.usedTrialQuestions); });
    return used;
}


function forceGod(team){
    return new Promise(async resolve=>{
        await showGodAnimation();
        const gq=pickRandomFrom(godQuestions, allUsedGodQuestions());
        team.journey.usedGodQuestions.push(gq);
        team.journey.hasMetGod=true;
        questionBox.textContent="✝️ 遇見神\n"+gq;
        overlayQuestion.textContent="✝️ 遇見神\n"+gq;
        pendingQuestion="✝️ 遇見神\n"+gq;
        setQuestionButtonsForAnswer();
        questionOverlay.classList.add("show");
        const handler=()=>{ forcedResolve=null; resolve(); };
        forcedResolve=handler;
        closeQuestionBtn.onclick=()=>{ stopAnswerWait(); releaseBgm(); pendingQuestion=null; currentDeadline=0; questionOverlay.classList.remove("show"); handler(); };
        correctBtn.onclick=()=>{ scoreCurrentTeam(1); questionOverlay.classList.remove("show"); handler(); };
        excellentBtn.onclick=()=>{ scoreCurrentTeam(2); questionOverlay.classList.remove("show"); handler(); };
    });
}

// 終點補完用：強制婚姻試煉（類比 forceGod，終點直接出題、不送回）
function forceTrial(team){
    return new Promise(async resolve=>{
        await showTrialAnimation();
        const tq=pickRandomFrom(trialQuestions, allUsedTrialQuestions());
        team.journey.usedTrialQuestions.push(tq);
        team.journey.hasTrial=true;
        presentTrialQuestion(tq); // 2026-12-18 Peng：婚姻試煉只呈現題目，等主控判定
        const handler=()=>{ forcedResolve=null; resolve(); };
        forcedResolve=handler;
        closeQuestionBtn.onclick=()=>{ stopAnswerWait(); releaseBgm(); pendingQuestion=null; currentDeadline=0; questionOverlay.classList.remove("show"); handler(); };
        correctBtn.onclick=()=>{ scoreCurrentTeam(1); questionOverlay.classList.remove("show"); handler(); };
        excellentBtn.onclick=()=>{ scoreCurrentTeam(2); questionOverlay.classList.remove("show"); handler(); };
    });
}

// -------------------------------
// 擲骰（含軟性路徑分散）
// -------------------------------

function pickDiceValue(team){
    const pos=team.position;
    const maxStep=spaces.length-1-pos;
    if(maxStep<=0) return 1;
    // 橡皮筋骰子（2026-12-16 Peng 規格）：依已啟用隊伍目前位置排名決定範圍——
    // 領先隊（位置最前）只骰 1-3，落後隊（位置最後）必骰 5-6，中間隊正常 1-6。
    // 全員同位置（開局）不分名次，一律正常 1-6；並列領先／落後者同等適用。
    // 遠端骰子 remote.html 只送時間戳觸發 rollBtn，點數一律由這裡決定，自動同步。
    const activePos=teams.filter((t,i)=>teamActive[i]).map(t=>t.position);
    const leadPos=Math.max(...activePos), tailPos=Math.min(...activePos);
    let lo=1, hi=Math.min(6,maxStep);
    if(leadPos>tailPos && pos===leadPos) hi=Math.min(3,maxStep);
    else if(leadPos>tailPos && pos===tailPos) lo=Math.min(5,maxStep);
    let v=lo+Math.floor(Math.random()*(hi-lo+1));
    // 保底強制骰：只有在隨機點數會跳過某一種「剩下所有的」神格／試煉格時，
    // 才強制改成落在最近的那一格，保證每隊在終點前各經歷一次。
    // 保底優先於橡皮筋範圍：落後隊若骰 5-6 會跳過最後一格神／試煉，
    // 強制改小落在該格（蒙地卡羅：保底優先五隊全員雙觸發 39.9%，橡皮筋優先僅 29.9%）。
    // 領先隊上限 3 不會被保底放大（保底值 ≤ 原骰值 ≤ 3）。
    // 兩種同時要保底時選最近的那一格，另一種仍在前方，不會漏掉。
    const targets=[];
    if(!team.journey.hasMetGod){
        const rem=spaces.map((sp,i)=>sp.blessing?i:-1).filter(i=>i>pos);
        if(rem.length && pos+v>rem[rem.length-1]) targets.push(rem[0]);
    }
    if(!team.journey.hasTrial){
        const rem=spaces.map((sp,i)=>sp.trial?i:-1).filter(i=>i>pos);
        if(rem.length && pos+v>rem[rem.length-1]) targets.push(rem[0]);
    }
    if(targets.length){
        v=Math.min(...targets)-pos;
    }
    return v;
}

rollBtn.addEventListener("click",()=>{

// 第一次擲骰自動播放 BGM（2026-12-18 Peng；主頁音樂按鈕已移除，主持人控制台暫停 BGM 仍可用）
if(!musicPlaying){ musicPlaying=true; bgm.play().catch(()=>{}); }

if(gameOver) return;

if(activeTeamCount===0){ questionBox.textContent="請先加入至少 2 隊"; return; }

if(moving) return;

if(questionOverlay.classList.contains("show")) return;

updateNames();
history.push({

    currentTeam,

    dice: dice.dataset.face || "1",

    teams: JSON.parse(JSON.stringify(teams))

});
// 擲骰前先存一次：中途重新整理就回到這一步，移動直接作廢、狀態一致
saveGame();
moving=true;
diceSound.pause();
diceSound.currentTime = 0;
diceSound.play();
dice.classList.add("rolling");

const finalValue=pickDiceValue(teams[currentTeam]);

// 3D 翻滾：立方體多轉 2–3 圈落到該面（transition 0.7s），不用再每 70ms 換面
setDiceFace(finalValue, true);
showBigDice(finalValue);

setTimeout(()=>{

dice.classList.remove("rolling");

movePiece(finalValue);

},700);

});


// 神韻版：新人頭像背景（base64 放在 couple-data.js，沿用神聖音效的 data URI 做法）
const _coupleAvatar=document.querySelector(".couple-avatar");
if(_coupleAvatar && typeof COUPLE_AVATAR_DATA_URI!=="undefined") _coupleAvatar.style.backgroundImage='url("'+COUPLE_AVATAR_DATA_URI+'")';

// 設計圖天空背景（浮空城堡＋雲，bg-data.js）
// 圖先行版：天空由棋盤圖本身提供，body 只留淡藍底色（補棋盤圖上下 165px 的空隙）
document.body.style.background='linear-gradient(180deg,#bcd8f0,#dcebf8 60%,#cfe0f2)';

// 隊伍娃娃：全身動漫風格圖片，兩格走路姿勢（pawn-data.js，六隊紅藍綠黃紫橘）
const PAWN_COLORS=["red","blue","green","yellow","purple","orange"];
if(typeof PAWN_FRAMES!=="undefined"){
PAWN_COLORS.forEach((c,i)=>{
const fa=document.querySelector("#piece"+i+" .piece-img.frame-a");
const fb=document.querySelector("#piece"+i+" .piece-img.frame-b");
if(fa && PAWN_FRAMES[c]) fa.src=PAWN_FRAMES[c].a;
if(fb && PAWN_FRAMES[c]) fb.src=PAWN_FRAMES[c].b;
});
}

// -------------------------------
// 一格一格移動
// -------------------------------

function moveStep(now,target,finish){

const piece=document.getElementById("piece"+currentTeam);

if(now>=target){

piece.classList.remove("walking");

piece.classList.remove("jump");

// 落地回饋（2026-12-01 質感提升）：壓縮彈回＋落地音
piece.classList.add("land");
playLandSound();
setTimeout(()=>{ piece.classList.remove("land"); }, 420);

updatePawnDance();

finish();

return;

}

piece.classList.add("walking");

// 走路音效（2026-12-01 質感提升）：每一步輕敲一下
playStepSound();

updatePawnDance();

const next=spaces[now+1];

piece.style.left=(next.x-14+(currentTeam%2)*24)+"px";

piece.style.top=(next.y-31+Math.floor(currentTeam/2)*24)+"px";

// 金圈跟著小人走：等小人滑到格子才亮，不要預先亮在下一個格子
// （小人 left/top 是 900ms 的 transition，這裡 860ms 時已幾乎走到底）

spotlightTeam(currentTeam);

piece.classList.remove("jump");

void piece.offsetWidth;

piece.classList.add("jump");

setTimeout(()=>{

highlightCell(now + 1);

moveStep(now+1,target,finish);

},860);

}

// 往後走一格一格退回（隨機事件壞事用；moveStep 只會往前，往後要另外走）
// 結構對照 moveStep，方向相反；到達目標後同樣落地回饋並呼叫 finish
function moveStepBackward(now,target,finish){

const piece=document.getElementById("piece"+currentTeam);

if(now<=target){

piece.classList.remove("walking");

piece.classList.remove("jump");

piece.classList.add("land");
playLandSound();
setTimeout(()=>{ piece.classList.remove("land"); }, 420);

updatePawnDance();

finish();

return;

}

piece.classList.add("walking");

playStepSound();

updatePawnDance();

const prev=spaces[now-1];

piece.style.left=(prev.x-14+(currentTeam%2)*24)+"px";

piece.style.top=(prev.y-31+Math.floor(currentTeam/2)*24)+"px";

spotlightTeam(currentTeam);

piece.classList.remove("jump");

void piece.offsetWidth;

piece.classList.add("jump");

setTimeout(()=>{

highlightCell(now - 1);

moveStepBackward(now-1,target,finish);

},860);

}

// -------------------------------
// 特殊事件動畫（5 秒 3 階段）
// 0~1s 進場 → 1~4s 展示 → 4~5s 離場
// -------------------------------

// 2026-12-18 Peng：遇見神／婚姻試煉踩到時停 BGM，直到整個流程結束（計分／關閉／換隊）才恢復，音效才聽得見。
function holdBgm(){ window.__bgmHold=true; try{ bgm.pause(); }catch(_){} }
function releaseBgm(){ if(!window.__bgmHold) return; window.__bgmHold=false; if(musicPlaying){ bgm.play().catch(()=>{}); } }
function showGodAnimation(){
    return new Promise(resolve=>{
        const el=document.getElementById("godOverlay");
        const p1=el.querySelector(".god-phase1");
        const p2=el.querySelector(".god-phase2");
        p1.style.opacity="0"; p2.style.opacity="0";
        el.classList.add("show");
        holdBgm();
        playEventSound("god");
        // Phase 1: 進場 (0~1s)
        setTimeout(()=>{ p1.style.opacity="1"; },300);
        // Phase 2: 展示 (1~4s)
        setTimeout(()=>{ p1.style.opacity="0"; p2.style.opacity="1"; },1200);
        // Phase 3: 離場 (4~5s)
        setTimeout(()=>{ p1.style.opacity="0"; p2.style.opacity="0"; },4000);
        setTimeout(()=>{ el.classList.remove("show"); stopEventSound("god"); resolve(); },5000);
    });
}

function showTrialAnimation(){
    return new Promise(resolve=>{
        const el=document.getElementById("trialOverlay");
        const p1=el.querySelector(".trial-phase1");
        const p2=el.querySelector(".trial-phase2");
        p1.style.opacity="0"; p2.style.opacity="0";
        el.classList.add("show");
        holdBgm();
        playEventSound("trial");
        // Phase 1: 進場 (0~1s)
        setTimeout(()=>{ p1.style.opacity="1"; },300);
        // Phase 2: 展示 (1~4s)
        setTimeout(()=>{ p1.style.opacity="0"; p2.style.opacity="1"; },1200);
        // Phase 3: 離場 (4~5s)
        setTimeout(()=>{ p1.style.opacity="0"; p2.style.opacity="0"; },4000);
        setTimeout(()=>{ el.classList.remove("show"); stopEventSound("trial"); resolve(); },5000);
    });
}

// -------------------------------
// 題目
// -------------------------------

// -------------------------------
// 隨機事件：彈窗＋自動執行
// -------------------------------
// 踩到事件格時抽一個事件，彈窗顯示標題＋內容＋效果；按「知道了」後效果自動執行，
// 不需要主持人手動操作。showQuestion 會 await 它，所以 moving 在效果跑完前保持鎖住。
let currentEvent = null;
function showRandomEvent(){
    return new Promise(resolve=>{
        const ev = drawRandomEvent();
        currentEvent = ev;
        document.getElementById("eventTitle").textContent = (ev.kind==="good" ? "🌟 " : "🌧️ ") + ev.title;
        document.getElementById("eventText").textContent = ev.text;
        document.getElementById("eventEffect").textContent = ev.effectText;
        const ov = document.getElementById("eventOverlay");
        ov.classList.add("show");
        // 好事用神的音效、壞事用試煉的音效（重用現有音效）
        try{ playEventSound(ev.kind==="good" ? "god" : "trial"); }catch(_){}
        const closeBtn = document.getElementById("eventCloseBtn");
        const doClose = ()=>{
            closeBtn.onclick = null; // 防連點重複執行
            window.__pendingEventClose = null;
            ov.classList.remove("show");
            try{ playClickSound(); }catch(_){}
            executeEventEffect(ev).then(resolve);
        };
        closeBtn.onclick = doClose;
        window.__pendingEventClose = doClose; // 主持人「關閉題目」整合觸發
    });
}

// 執行事件效果（自動，不需主持人操作）；完成後 resolve，讓 showQuestion 收尾
function executeEventEffect(ev){
    const team = teams[currentTeam];
    const eff = ev.effect;
    if(eff.type === "skip"){
        // 壞事暫停：標記下一輪跳過，存檔保存旗標，本回合直接結束換隊
        team.skipNext = true;
        questionBox.textContent = "🌧️ " + ev.title + "：下一輪自動跳過";
        saveGame();
        advanceToNextTeam();
        return Promise.resolve();
    }
    if(eff.type === "reroll"){
        // 好事再擲：不換隊，同一隊再擲一次（rollBtn 保持啟用）
        questionBox.textContent = "🌟 " + ev.title + "：再擲一次！";
        rollBtn.disabled = false;
        saveGame();
        return Promise.resolve();
    }
    // move：人偶自動往前／往後走 N 格（用現有走路動畫，走完才換隊）
    const target = Math.max(0, Math.min(spaces.length - 1, team.position + eff.amount));
    questionBox.textContent = (eff.amount > 0 ? "🌟 " : "🌧️ ") + ev.title + (eff.amount > 0 ? "：前進" + eff.amount + "格" : "：退" + (-eff.amount) + "格");
    if(target === team.position){
        // 已在起點退無可退（或已在終點），直接換隊
        saveGame();
        advanceToNextTeam();
        return Promise.resolve();
    }
    return new Promise(resolve=>{
        viewport.classList.add("follow-cam");
        const finishMove = async ()=>{
            team.position = target;
            placePieces();
            // 終點補完（對照 movePiece）：事件移動走到 LOVE 時也要補神／試煉，否則保底保證會被事件移動繞過
            if(target>=spaces.length-1){
                if(!team.journey.hasMetGod){
                    await showBlessingLead();
                    await forceGod(team);
                    placePieces();
                }
                if(!team.journey.hasTrial){
                    await forceTrial(team);
                    placePieces();
                }
            }
            checkWinner();
            saveGame();
            setTimeout(()=>{ viewport.classList.remove("follow-cam"); }, 850);
            if(!gameOver) advanceToNextTeam();
            resolve();
        };
        if(eff.amount > 0){
            moveStep(team.position, target, finishMove);
        }else{
            moveStepBackward(team.position, target, finishMove);
        }
    });
}


// -------------------------------
// 背包道具＋全領域事件＋終點收尾（2026-12-19 Peng 拍板實裝）
// 道具只做兩種：cap＝分數上限+1（下一次得分自動再+1，發光動畫，所有題型適用）
//              time＝一般題+10秒（下一題一般題30秒起算）
// 防呆：夫妻同時點（一支發起、另一支10秒內確認）才啟用 armed；任何時間可啟用，
//       輪到觸發時機自動觸發；每隊最多一張 armed；觸發前可雙人確認取消退回。
// Firebase：rooms/{room}/backpack/{team} = {items:[{id,type,status}],pendingArm,pendingCancel,pendingGain,lastGain}
// -------------------------------
const ITEM_DEFS = {
    cap:  {icon:"✨", name:"得分加一", desc:"主持人判給 +1/+2 時自動再 +1（每隊每場最多觸發1次）"},
    time: {icon:"⏰", name:"多聊一會",   desc:"下一題一般題 +10 秒（30 秒作答）"}
};
function _bpNorm(bp){
    if(!bp || typeof bp!=="object") bp={};
    if(!Array.isArray(bp.items)) bp.items=[];
    bp.items=bp.items.filter(it=>it && ITEM_DEFS[it.type]).slice(0,3)
        .map(it=>({id:String(it.id||""), type:it.type, status:it.status==="armed"?"armed":"available"}));
    return bp;
}
function _bpArmed(bp){ return _bpNorm(bp).items.find(it=>it.status==="armed")||null; }
// 純邏輯（transaction update 函式共用，手機端 answer.html 有同一套）：
// 回傳新 bp；回傳 undefined＝中止 transaction（不變更）
function bpGain(bp, item, now){
    bp=_bpNorm(bp);
    if(bp.pendingGain && now>bp.pendingGain.expiresAt) delete bp.pendingGain;
    if(bp.pendingGain) return undefined; // 已有待選新道具，不疊加
    if(bp.items.length<3){
        bp.items.push({id:item.id,type:item.type,status:"available"});
        bp.lastGain={id:item.id,type:item.type,at:now};
    }else{
        bp.pendingGain={id:item.id,type:item.type,expiresAt:now+15000,at:now};
    }
    return bp;
}
function bpFullChoice(bp, discardId, now){
    bp=_bpNorm(bp);
    if(!bp.pendingGain) return undefined;
    const pg=bp.pendingGain;
    if(discardId){
        const idx=bp.items.findIndex(it=>it.id===discardId && it.status!=="armed");
        if(idx<0) return undefined;
        bp.items.splice(idx,1);
        bp.items.push({id:pg.id,type:pg.type,status:"available"});
        bp.lastGain={id:pg.id,type:pg.type,at:now};
    }
    delete bp.pendingGain;
    return bp;
}
function bpInitiateArm(bp, itemId, role, now){
    bp=_bpNorm(bp);
    if(bp.pendingArm || bp.pendingCancel || _bpArmed(bp)) return undefined;
    const it=bp.items.find(x=>x.id===itemId && x.status==="available");
    if(!it) return undefined;
    if(it.type==="cap" && (bp.capTriggers||0)>=1) return undefined; // 得分加一每隊每場最多觸發1次，達上限停用啟用
    bp.pendingArm={itemId:itemId,type:it.type,by:role,approvals:{[role]:true},expiresAt:now+10000,at:now};
    return bp;
}
function bpApproveArm(bp, role, now){
    bp=_bpNorm(bp);
    const pa=bp.pendingArm;
    if(!pa || pa.by===role || now>pa.expiresAt) return undefined;
    pa.approvals=pa.approvals||{};
    pa.approvals[role]=true;
    if(pa.approvals.husband && pa.approvals.wife){
        const it=bp.items.find(x=>x.id===pa.itemId);
        if(!it){ delete bp.pendingArm; return bp; }
        it.status="armed";
        delete bp.pendingArm;
    }
    return bp;
}
function bpDeclineArm(bp, role, now){
    bp=_bpNorm(bp);
    if(!bp.pendingArm) return undefined;
    delete bp.pendingArm;
    return bp;
}
function bpInitiateCancel(bp, role, now){
    bp=_bpNorm(bp);
    const armed=_bpArmed(bp);
    if(!armed || bp.pendingArm || bp.pendingCancel) return undefined;
    bp.pendingCancel={itemId:armed.id,type:armed.type,by:role,approvals:{[role]:true},expiresAt:now+10000,at:now};
    return bp;
}
function bpApproveCancel(bp, role, now){
    bp=_bpNorm(bp);
    const pc=bp.pendingCancel;
    if(!pc || pc.by===role || now>pc.expiresAt) return undefined;
    pc.approvals=pc.approvals||{};
    pc.approvals[role]=true;
    if(pc.approvals.husband && pc.approvals.wife){
        const it=bp.items.find(x=>x.id===pc.itemId);
        if(it) it.status="available";
        delete bp.pendingCancel;
    }
    return bp;
}
function bpDeclineCancel(bp){
    bp=_bpNorm(bp);
    if(!bp.pendingCancel) return undefined;
    delete bp.pendingCancel;
    return bp;
}
// 主畫面觸發消耗：armed 且型別符合才消耗（去重：消耗後 items 移除，重複呼叫回 undefined）
function bpConsumeArmed(bp, type){
    bp=_bpNorm(bp);
    if(type==="cap" && (bp.capTriggers||0)>=1) return undefined;
    const idx=bp.items.findIndex(it=>it.status==="armed" && it.type===type);
    if(idx<0) return undefined;
    bp.items.splice(idx,1);
    if(type==="cap") bp.capTriggers=(bp.capTriggers||0)+1;
    if(bp.pendingCancel) delete bp.pendingCancel;
    return bp;
}
function bpExpirePending(bp, now){
    bp=_bpNorm(bp);
    let changed=false;
    if(bp.pendingArm && now>bp.pendingArm.expiresAt){ delete bp.pendingArm; changed=true; }
    if(bp.pendingCancel && now>bp.pendingCancel.expiresAt){ delete bp.pendingCancel; changed=true; }
    if(bp.pendingGain && now>bp.pendingGain.expiresAt){ delete bp.pendingGain; changed=true; }
    return changed?bp:undefined;
}
function backpackOf(teamIdx){
    return _bpNorm(JSON.parse(JSON.stringify((backpackCache&&backpackCache[teamIdx])||teams[teamIdx].backpack||{items:[]})));
}
function publishBackpack(teamIdx, updateFn){
    if(!ROOM_CODE) return Promise.resolve(false);
    return runTransaction(ref(db,"rooms/"+ROOM_CODE+"/backpack/"+teamIdx), cur=>{
        const next=updateFn(_bpNorm(cur||{items:[]}));
        return next===undefined?undefined:next;
    }).then(res=>!!res.committed).catch(e=>{ console.warn("背包同步失敗",e); return false; });
}
// 觸發已啟用道具（主畫面權威）：先看鏡像，符合才送 transaction 消耗
function consumeArmedItem(teamIdx, type){
    const armed=_bpArmed(backpackOf(teamIdx));
    if(!armed || armed.type!==type) return false;
    // 本地鏡像先移除，避免同一回合重複觸發；Firebase transaction 同步消耗
    const local=_bpNorm(JSON.parse(JSON.stringify(backpackCache[teamIdx]||{items:[]})));
    const after=bpConsumeArmed(local,type);
    if(after){ backpackCache[teamIdx]=after; teams[teamIdx].backpack=JSON.parse(JSON.stringify(after)); }
    publishBackpack(teamIdx, bp=>bpConsumeArmed(bp,type));
    renderScoreBar();
    return true;
}
function glowScoreCard(teamIdx){
    const card=document.getElementById("scoreCard"+teamIdx);
    if(!card) return;
    card.classList.remove("cap-glow");
    void card.offsetWidth;
    card.classList.add("cap-glow");
    setTimeout(()=>card.classList.remove("cap-glow"),700);
}
// 踩物資格：隨機給一張卡；滿包由手機15秒內選替換（逾時放棄）
async function handleSupplyTile(){
    rollBtn.disabled=true;
    const teamIdx=currentTeam;
    const type=Math.random()<0.5?"cap":"time";
    const item={id:"i"+Date.now().toString(36)+Math.random().toString(36).slice(2,7), type:type};
    const before=backpackOf(teamIdx);
    const full=before.items.length>=3;
    if(ROOM_CODE){
        await publishBackpack(teamIdx, bp=>bpGain(bp,item,serverNow()));
    }else{
        const after=bpGain(before,item,serverNow());
        if(after){ backpackCache[teamIdx]=after; teams[teamIdx].backpack=JSON.parse(JSON.stringify(after)); renderScoreBar(); }
    }
    const def=ITEM_DEFS[type];
    showSupplyToast("🎒 物資補給", teams[teamIdx].name+" 拿到「"+def.icon+" "+def.name+"」"+(full?"\n背包滿了，請在手機15秒內選擇替換":"\n"+def.desc));
    questionBox.textContent="🎒 "+teams[teamIdx].name+" 拿到道具「"+def.name+"」";
    playScoreSound();
    saveGame();
    setTimeout(()=>{ hideSupplyToast(); if(!gameOver) advanceToNextTeam(); }, 2800);
}
function showSupplyToast(title, text){
    const el=document.getElementById("supplyToast");
    if(!el) return;
    document.getElementById("supplyTitle").textContent=title;
    document.getElementById("supplyText").textContent=text;
    el.classList.add("show");
}
function hideSupplyToast(){
    const el=document.getElementById("supplyToast");
    if(el) el.classList.remove("show");
}

// -------------------------------
// 全領域事件：5題三選一、每題10秒、夫妻各自答、比默契
// 唯一最高+2、並列第一各+1；每完整輪次最多1次、每場最多2次
// -------------------------------
const GLOBAL_QUESTIONS=[
 // 生活習慣
 {q:"週末早上，你們通常先做什麼？",o:["睡到自然醒","出門吃早餐","去運動散步"]},
 {q:"家裡冷氣通常開幾度？",o:["24度以下","25–26度","27度以上或不開"]},
 {q:"買東西時你們比較像？",o:["先列清單照著買","看到喜歡就買","先比價再決定"]},
 {q:"晚上睡前最後一件事？",o:["滑手機","聊天說今天的事","看書或禱告"]},
 {q:"家事分工你們最像？",o:["固定分工","誰有空誰做","一起做比較快"]},
 // 飲食娛樂
 {q:"今晚約會先選哪個？",o:["散步聊天","找點心吃","看電影"]},
 {q:"夜市你們必吃的是？",o:["鹹酥雞類","甜點飲料","滷味小菜"]},
 {q:"喝咖啡你們的習慣是？",o:["每天都要","偶爾喝","幾乎不喝"]},
 {q:"假日娛樂首選？",o:["在家追劇","出門走走","找朋友聚會"]},
 {q:"慶祝紀念日你們會？",o:["吃一頓好的","小旅行","在家簡單過"]},
 // 旅遊偏好
 {q:"旅行你們比較喜歡？",o:["山上自然","海邊放空","城市逛街"]},
 {q:"出國行程你們是？",o:["排好排滿","只排重點","完全隨興"]},
 {q:"住宿你們最在意？",o:["乾淨安靜","交通方便","有特色好拍"]},
 {q:"長途開車你們會？",o:["輪流開","一人開到底","中途多休息"]},
 {q:"紀念品你們通常買？",o:["吃的","實用的","幾乎不買"]},
 // 個性情緒與未來
 {q:"吵架後你們通常？",o:["當天就和好","冷靜一晚再談","先道歉再說"]},
 {q:"安慰對方時你們先？",o:["陪在身邊","一起想辦法","買好吃的"]},
 {q:"存錢目標你們先想？",o:["買房或換房","旅行基金","退休生活"]},
 {q:"老了以後你們想住？",o:["留在熟悉的城市","鄉下慢活","到處旅行住"]},
 {q:"小組聚會你們最喜歡？",o:["唱詩敬拜","分享近況","一起吃飯聊天"]}
];
function computeGlobalAwards(matches, activeIdx){
    // matches: {teamIdx:默契點}；唯一最高+2、並列第一各+1；全0不頒
    const awards={};
    let max=0;
    activeIdx.forEach(i=>{ if((matches[i]||0)>max) max=matches[i]||0; });
    if(max<=0) return {awards:awards,max:max,winners:[]};
    const winners=activeIdx.filter(i=>(matches[i]||0)===max);
    winners.forEach(i=>{ awards[i]=winners.length===1?2:1; });
    return {awards:awards,max:max,winners:winners};
}
function currentRoundIndex(){
    const n=Math.max(1,activeTeamCount);
    return Math.floor(turnCounter/n);
}
function globalEligible(){
    if(globalCount>=2) return {ok:false,reason:"本場全領域事件已達2次上限"};
    if(lastGlobalRound===currentRoundIndex()) return {ok:false,reason:"本輪全領域事件已發生"};
    return {ok:true};
}
function publishGlobalState(){
    if(!ROOM_CODE||!globalState) return;
    set(ref(db,"rooms/"+ROOM_CODE+"/globalEvent"), globalState).catch(()=>{});
}
function activeTeamIdxList(){
    const list=[];
    teamActive.forEach((a,i)=>{ if(a) list.push(i); });
    return list;
}
function allActiveOnline(){
    // 八人在線（一般化：所有啟用隊伍夫妻都有 presence）
    return activeTeamIdxList().every(i=>{
        const p=(presenceCache&&presenceCache[i])||{};
        return p.husband && Object.keys(p.husband).length>0 && p.wife && Object.keys(p.wife).length>0;
    });
}
async function handleGlobalTile(){
    const elig=globalEligible();
    if(!elig.ok){
        showSupplyToast("🌐 全領域事件", elig.reason+"，本回合跳過事件");
        questionBox.textContent="🌐 "+elig.reason;
        setTimeout(()=>{ hideSupplyToast(); if(!gameOver) advanceToNextTeam(); },2200);
        return;
    }
    startGlobalEvent(currentTeam);
}
function startGlobalEvent(triggerTeam){
    rollBtn.disabled=true;
    // 抽一組5題（4組輪替不重複用過的組）
    const usedGroups=globalState&&globalState.usedGroups?globalState.usedGroups:[];
    let group=Math.floor(Math.random()*4);
    if(usedGroups.includes(group) && usedGroups.length<4){
        group=[0,1,2,3].find(g=>!usedGroups.includes(g));
    }
    const questions=GLOBAL_QUESTIONS.slice(group*5,group*5+5);
    globalState={
        id:"g"+Date.now().toString(36),
        phase:"prep", qIndex:-1, questions:questions, group:group,
        usedGroups:usedGroups.concat([group]),
        triggerTeam:triggerTeam, bonusUsed:false,
        deadline:serverNow()+15000, startedAt:serverNow(), results:null
    };
    globalCount++;
    lastGlobalRound=currentRoundIndex();
    globalAnswersCache={};
    publishGlobalState();
    renderGlobalOverlay();
    if(globalTimer) clearInterval(globalTimer);
    globalTimer=setInterval(globalTick,250);
    saveGame();
}
function globalTick(){
    if(!globalState || globalState.phase==="done" || globalState.phase==="cancelled"){
        if(globalTimer){ clearInterval(globalTimer); globalTimer=null; }
        return;
    }
    const remain=globalState.deadline-serverNow();
    renderGlobalOverlay(remain);
    if(remain>0) return;
    if(globalState.phase==="prep"){
        globalState.phase="question"; globalState.qIndex=0;
        globalState.deadline=serverNow()+10000;
        publishGlobalState(); renderGlobalOverlay();
    }else if(globalState.phase==="question"){
        if(globalState.qIndex<4){
            globalState.qIndex++;
            globalState.deadline=serverNow()+10000;
            publishGlobalState(); renderGlobalOverlay();
        }else{
            finishGlobalEvent();
        }
    }
}
function globalSubmittedCount(qIndex, teamIdx){
    const a=globalAnswersCache&&globalAnswersCache[globalState.id]&&globalAnswersCache[globalState.id][qIndex]&&globalAnswersCache[globalState.id][qIndex][teamIdx];
    if(!a) return 0;
    return (a.husband!==undefined?1:0)+(a.wife!==undefined?1:0);
}
function finishGlobalEvent(){
    if(!globalState || globalState.phase==="result") return;
    globalState.phase="result";
    const active=activeTeamIdxList();
    const matches={};
    active.forEach(i=>{
        let m=0;
        for(let q=0;q<5;q++){
            const a=globalAnswersCache&&globalAnswersCache[globalState.id]&&globalAnswersCache[globalState.id][q]&&globalAnswersCache[globalState.id][q][i];
            if(a && a.husband!==undefined && a.husband===a.wife) m++;
        }
        matches[i]=m;
    });
    const {awards,max,winners}=computeGlobalAwards(matches,active);
    globalState.results={matches:matches,awards:awards,max:max,winners:winners};
    // 發獎（含上限卡：下一次得分自動再+1）
    Object.keys(awards).forEach(k=>{
        const i=Number(k);
        const pts=awards[i]; // 系統自動給分，不觸發得分加一卡
        addScore(i,pts);
    });
    publishGlobalState();
    renderGlobalOverlay();
    playScoreSound();
    saveGame();
    setTimeout(()=>{
        if(globalState) globalState.phase="done";
        publishGlobalState();
        hideGlobalOverlay();
        if(globalTimer){ clearInterval(globalTimer); globalTimer=null; }
        if(!gameOver) advanceToNextTeam();
    },8000);
}
function cancelGlobalEvent(){
    if(!globalState || globalState.phase==="done" || globalState.phase==="cancelled") return;
    globalState.phase="cancelled";
    publishGlobalState();
    hideGlobalOverlay();
    if(globalTimer){ clearInterval(globalTimer); globalTimer=null; }
    questionBox.textContent="🌐 全領域事件已取消，不加不扣，自動換到下一隊…";
    saveGame();
    setTimeout(()=>{ if(!gameOver) advanceToNextTeam(); },1000);
}
function globalEarlyStart(){
    if(!globalState || globalState.phase!=="prep") return;
    if(!allActiveOnline()){ questionBox.textContent="🌐 尚有隊伍未在線，無法提前開始"; return; }
    globalState.deadline=serverNow();
    globalTick();
}
function globalBonusTime(){
    if(!globalState || globalState.bonusUsed) return;
    if(globalState.phase!=="question" && globalState.phase!=="prep") return;
    globalState.bonusUsed=true;
    globalState.deadline+=15000;
    publishGlobalState();
    renderGlobalOverlay();
}
let _globalOverlayKey=null; // P0-2：body 只在階段/題號改變時重建，250ms tick 只更新倒數
function renderGlobalOverlay(remainMs){
    const ov=document.getElementById("globalOverlay");
    if(!ov||!globalState) return;
    ov.classList.add("show");
    document.body.classList.add("global-open");
    const title=document.getElementById("globalTitle");
    const body=document.getElementById("globalBody");
    const foot=document.getElementById("globalFoot");
    const remain=Math.max(0,Math.ceil(((remainMs!==undefined?remainMs:globalState.deadline-serverNow()))/1000));
    const overlayKey=globalState.id+":"+globalState.phase+":"+globalState.qIndex;
    if(globalState.phase==="prep"){
        title.textContent="🌐 全領域事件";
        if(_globalOverlayKey!==overlayKey){
            _globalOverlayKey=overlayKey;
            body.innerHTML='<div class="global-prep">五題三選一，夫妻各自選答案<br>答案暫不公開，比默契！<div class="global-count">'+remain+'</div>準備中…請拿好手機</div>';
        }else{
            const c=body.querySelector(".global-count"); if(c) c.textContent=remain;
        }
    }else if(globalState.phase==="question"){
        const q=globalState.questions[globalState.qIndex];
        title.textContent="🌐 全領域事件　第 "+(globalState.qIndex+1)+" / 5 題　"+remain+" 秒";
        if(_globalOverlayKey!==overlayKey){
            _globalOverlayKey=overlayKey;
            body.innerHTML='<div class="global-q">'+q.q+'</div><div class="global-opts">'
                +q.o.map((o,i)=>'<div class="global-opt"><b>'+"ABC"[i]+'</b> '+o+'</div>').join("")+"</div>"
                +'<div class="global-bar"><div style="width:'+Math.max(0,Math.min(100,remain/10*100))+'%"></div></div>';
        }else{
            const bar=body.querySelector(".global-bar > div");
            if(bar) bar.style.width=Math.max(0,Math.min(100,remain/10*100))+'%';
        }
    }else if(globalState.phase==="result" && globalState.results && _globalOverlayKey!==overlayKey){
        _globalOverlayKey=overlayKey;
        const r=globalState.results;
        title.textContent="🌐 默契結算";
        body.innerHTML=activeTeamIdxList().map(i=>{
            const win=r.winners.includes(i);
            return '<div class="global-result'+(win?" win":"")+'"><span>'+teams[i].name+'</span>'
                +'<span class="global-matchbar"><i style="width:'+((r.matches[i]||0)/5*100)+'%"></i></span>'
                +'<b>'+(r.matches[i]||0)+' / 5</b>'
                +(r.awards[i]?'<em>'+(r.winners.length===1?"最高默契 +2":"並列第一 +1")+'</em>':"")
                +'</div>';
        }).join("");
    }
    if(foot){
        if(globalState.phase==="question"){
            foot.textContent=activeTeamIdxList().map(i=>teams[i].name+" "+globalSubmittedCount(globalState.qIndex,i)+"/2 已送出").join("　");
        }else if(globalState.phase==="prep"){
            foot.textContent=teams[globalState.triggerTeam].name+" 踩到全領域格觸發";
        }else foot.textContent="";
    }
    renderScoreBar();
}
function hideGlobalOverlay(){
    _globalOverlayKey=null;
    const ov=document.getElementById("globalOverlay");
    if(ov) ov.classList.remove("show");
    document.body.classList.remove("global-open");
    renderScoreBar();
}

// -------------------------------
// 終點收尾（Manus版）：首達+2→完成當前移動輪（期間到達各+1）→全隊各答一道最終題→結算
// -------------------------------
const FINAL_QUESTIONS=[
    "這趟旅程裡，你最想謝謝另一半的一件事是什麼？",
    "如果可以重來一次，你最想和另一半再經歷哪個時刻？",
    "用一句話對另一半說出你心裡的承諾。",
    "這段旅程讓你更認識另一半的哪一面？",
    "未來一年，你最想和另一半一起完成什麼？"
];
let usedFinalQuestions=[];
function handleFinishArrival(teamIdx){
    // 回傳 true＝已進入收尾流程（不立即結算）
    if(finishState && finishState.phase==="done") return false;
    if(!finishState){
        const remaining=[];
        // 完成當前移動輪：首達之後依序的其他啟用隊伍各走一回合
        for(let k=1;k<6;k++){
            const i=(teamIdx+k)%6;
            if(teamActive[i] && i!==teamIdx) remaining.push(i);
        }
        finishState={phase:"closing",firstTeam:teamIdx,remaining:remaining,finalPending:[],awards:{[teamIdx]:2}};
        addScore(teamIdx,2);
        questionBox.textContent="🏁 "+teams[teamIdx].name+" 首達終點 +2！完成本輪移動後全隊各答一道最終題";
        showSupplyToast("🏁 首達終點", teams[teamIdx].name+" +2 分\n完成當前移動輪後，全隊各答一道最終題再結算");
        setTimeout(hideSupplyToast,3200);
        saveGame();
        return true;
    }
    if(finishState.phase==="closing" && !finishState.awards[teamIdx]){
        finishState.awards[teamIdx]=1;
        addScore(teamIdx,1);
        questionBox.textContent="🏁 "+teams[teamIdx].name+" 到達終點 +1";
        saveGame();
    }
    return true;
}
function startFinalQuestionRound(){
    finishState.phase="final";
    finishState.finalPending=activeTeamIdxList();
    saveGame();
    nextFinalQuestion();
}
function nextFinalQuestion(){
    if(!finishState || finishState.phase!=="final") return;
    if(finishState.finalPending.length===0){
        finishState.phase="done";
        gameOver=true;
        rollBtn.disabled=true; nextBtn.disabled=true; countdownBtn.disabled=true;
        questionBox.textContent="遊戲結束";
        saveGame();
        winnerTimeout=setTimeout(()=>{ showWinner(); },600);
        return;
    }
    currentTeam=finishState.finalPending[0];
    updateTurn();
    const q=pickRandomFrom(FINAL_QUESTIONS, usedFinalQuestions);
    usedFinalQuestions.push(q);
    pendingQuestion="🏁 最終題（"+teams[currentTeam].name+"）\n"+q;
    questionBox.textContent=pendingQuestion;
    overlayQuestion.textContent=pendingQuestion;
    setQuestionButtonsForAnswer();
    questionOverlay.classList.add("show");
    rollBtn.disabled=true;
    saveGame();
}

// -------------------------------
// 頂部半透明計分長條＋隱藏式備援操作列
// -------------------------------
const TEAM_COLORS=["#e5484d","#3e7cb1","#3d9970","#e6a817","#8e5bb5","#ef7d31"];
function renderScoreBar(){
    const bar=document.getElementById("scoreBar");
    if(!bar) return;
    const active=activeTeamIdxList();
    bar.classList.toggle("six", active.length>4);
    const _html=active.map(i=>{
        const bp=backpackOf(i);
        const armed=_bpArmed(bp);
        return '<div class="score-card'+(i===currentTeam?" current":"")+'" id="scoreCard'+i+'" style="--tc:'+TEAM_COLORS[i]+'">'
            +'<span class="sc-name">'+teams[i].name+(i===currentTeam?' <em>本回合</em>':"")+'</span>'
            +'<span class="sc-score">'+teams[i].score+'</span>'
            +'<span class="sc-meta">⭐'+(teams[i].stars||0)+'　🎒'+bp.items.length+'/3'
            +(armed?'　<span class="sc-armed">'+ITEM_DEFS[armed.type].icon+' 待觸發</span>':"")
            +'</span></div>';
    }).join("");
    if(bar._lastHtml!==_html){ bar._lastHtml=_html; bar.innerHTML=_html; }
}
let backupHideTimer=null;
function setBackupOpen(open){
    document.body.classList.toggle("backup-open", !!open);
    if(backupHideTimer){ clearTimeout(backupHideTimer); backupHideTimer=null; }
    if(open){
        backupHideTimer=setTimeout(()=>{ document.body.classList.remove("backup-open"); },20000);
    }
}
function pokeBackupTimer(){
    if(!document.body.classList.contains("backup-open")) return;
    if(backupHideTimer) clearTimeout(backupHideTimer);
    backupHideTimer=setTimeout(()=>{ document.body.classList.remove("backup-open"); },20000);
}

// 測試鉤子（不影響遊戲流程）：把事件／換隊函式掛到 window，方便自動化驗證
window.__cbgtTest = {
    drawRandomEvent, showRandomEvent, executeEventEffect, advanceToNextTeam,
    pickDiceValue,
    getTeams: ()=>teams,
    getTeamActive: ()=>teamActive,
    setTeamActive: (arr)=>{ teamActive=arr.slice(); activeTeamCount=teamActive.filter(Boolean).length; },
    getCurrentTeam: ()=>currentTeam,
    setCurrentTeam: (i)=>{ currentTeam=i; updateTurn(); },
    showReveal, showBigDice, showConfirm,
    setAnswersCache:(v)=>{answersCache=v;}, setQid:(q,at)=>{currentQid=q;questionPushedAt=at||Date.now();},
    showRepairVerse, hideRepairVerse, showTrialSuccess, startNoTimerWait, receiveBlessing,
    setPendingQuestion:(q)=>{pendingQuestion=q;}, getPendingQuestion:()=>pendingQuestion,
    getBgmHold:()=>!!window.__bgmHold, holdBgm, releaseBgm,
    getMusicPlaying:()=>musicPlaying,
    bpGain,bpFullChoice,bpInitiateArm,bpApproveArm,bpDeclineArm,bpInitiateCancel,bpApproveCancel,bpConsumeArmed,bpExpirePending,
    computeGlobalAwards,globalEligible,handleFinishArrival,
    getFinishState:()=>finishState,setFinishState:(v)=>{finishState=v;},
    getGlobalState:()=>globalState,setGlobalCounts:(c,r,t)=>{globalCount=c;lastGlobalRound=r;turnCounter=t;},
    consumeArmedItem,setBackpackCache:(v)=>{backpackCache=v;}, setMusicPlaying:(v)=>{musicPlaying=!!v;}, isBgmPaused:()=>bgm.paused
};

async function showQuestion(){
const team = teams[currentTeam];

const currentSpace = spaces[team.position];

if(currentSpace.blessing){
    if(!team.journey.hasMetGod){
        await showGodAnimation();
        const available=godQuestions.filter(q=>!allUsedGodQuestions().includes(q));
        const gq=available.length>0
            ? available[Math.floor(Math.random()*available.length)]
            : godQuestions[Math.floor(Math.random()*godQuestions.length)];
        team.journey.usedGodQuestions.push(gq);
        team.journey.hasMetGod=true;
        questionBox.textContent="✝️ 遇見神\n"+gq;
        overlayQuestion.textContent="✝️ 遇見神\n"+gq;
        pendingQuestion="✝️ 遇見神\n"+gq;
        setQuestionButtonsForAnswer();
        questionOverlay.classList.add("show");
        return;
    }
}

if(currentSpace.trial){
    if(!team.journey.hasTrial){
        await showTrialAnimation();
        const available=trialQuestions.filter(q=>!allUsedTrialQuestions().includes(q));
        const tq=available.length>0
            ? available[Math.floor(Math.random()*available.length)]
            : trialQuestions[Math.floor(Math.random()*trialQuestions.length)];
        team.journey.usedTrialQuestions.push(tq);
        team.journey.hasTrial=true;
        presentTrialQuestion(tq); // 2026-12-18 Peng：婚姻試煉只呈現題目，等主控判定
        return;
    }
}

if(currentSpace.type==="supply"){
    await handleSupplyTile();
    return;
}
if(currentSpace.type==="global"){
    await handleGlobalTile();
    return;
}
if(currentSpace.type==="event"){
    // 隨機事件格：抽一個事件、彈窗顯示，按關閉後自動執行效果
    await showRandomEvent();
    return;
}

if(currentSpace.question){
    questionBox.textContent=currentSpace.question;
    overlayQuestion.textContent=currentSpace.question;
    pendingQuestion=currentSpace.question;
    setQuestionButtonsForAnswer();
    questionOverlay.classList.add("show");
    return;
}
// 終點格/無題目格：收尾流程中自動換隊（移動輪下一隊或最終題輪）
if(finishState && (finishState.phase==="closing") && team.position>=spaces.length-1){
    const finisher=currentTeam;
    setTimeout(()=>{ if(!gameOver && currentTeam===finisher) advanceToNextTeam(); },1600);
}

}

// -------------------------------
// 下一隊（自動換隊共用函式）
// -------------------------------
// 計分完成、事件效果執行完都會自動呼叫；nextBtn 手動按也是同一條路。
// 跳過機制：輪到某隊時若 skipNext 為 true，清除旗標並自動再往下一隊跳
// （不留在該隊、不讓該隊擲骰），最多繞兩圈避免無限迴圈。
function advanceToNextTeam(){
    releaseBgm();
    if(gameOver) return;
    if(activeTeamCount===0) return;
    turnCounter++;
    // 終點收尾：最終題輪——計分/關閉後換下一隊答最終題
    if(finishState && finishState.phase==="final"){
        finishState.finalPending=finishState.finalPending.filter(i=>i!==currentTeam);
        saveGame();
        nextFinalQuestion();
        return;
    }
    // 終點收尾：移動輪——依序讓 remaining 隊伍各走一回合，走完進最終題輪
    if(finishState && finishState.phase==="closing"){
        finishState.remaining=finishState.remaining.filter(i=>i!==currentTeam && teams[i].position<spaces.length-1);
        if(finishState.remaining.length===0){
            saveGame();
            startFinalQuestionRound();
            return;
        }
        currentTeam=finishState.remaining[0];
        playTurnSound();
        updateTurn();
        spotlightTeam(currentTeam);
        if(!gameOver) rollBtn.disabled=false;
        saveGame();
        return;
    }
    let _guard = 0;
    while(_guard < 12){
        currentTeam = (currentTeam + 1) % 6;
        _guard++;
        if(!teamActive[currentTeam]) continue;
        if(teams[currentTeam].skipNext){
            teams[currentTeam].skipNext = false;
            continue;
        }
        break;
    }
    playTurnSound(); // D12c：換隊輕柔提示音
    updateTurn();
    viewport.classList.add("follow-cam");
    spotlightTeam(currentTeam);
    setTimeout(()=>{
        viewport.classList.remove("follow-cam");
    },900);
    // A5：計分後鎖住的擲骰，下一隊才恢復（遊戲結束時保持鎖住）
    if(!gameOver) rollBtn.disabled=false;
    saveGame();
}

const nextBtn=document.getElementById("nextBtn");

nextBtn

.addEventListener("click",()=>{

if(moving) return;

advanceToNextTeam();

});

// -------------------------------
// 加分
// -------------------------------

function addScore(index,point=1){

    teams[index].score += point;

    // 原本計分板
    document.getElementById("score"+index).textContent =
        teams[index].score;

    // 隊伍設定右側分數
    document.getElementById("teamScore"+index).textContent =
        teams[index].score;

    // 得分飄字（2026-12-01 質感提升）：從該隊人偶頭頂飄起
    floatScore(index, point);
    renderScoreBar();

    saveGame();

}
// -------------------------------
// 20 秒倒數
// -------------------------------

const overlay=document.getElementById("countdownOverlay");
const countdownNumber=document.getElementById("countdownNumber");
// C7：倒數進度條內層（寬度 = 剩餘秒數 / 20）
const countdownProgressFill=document.getElementById("countdownProgressFill");
function setCountdownProgress(time){
    if(countdownProgressFill) countdownProgressFill.style.width=Math.max(0,Math.min(100,time/(currentQuestionSeconds||20)*100))+"%";
}

const countdownBtn=document.getElementById("countdownBtn");

countdownBtn.addEventListener("click",()=>{
    if(moving) return;
    if(!pendingQuestion){ questionBox.textContent="目前沒有待回答的題目"; return; }
    beginAnswering();
});

// C11：倒數取消鈕——只做 Undo 的倒數重置部分（停倒數／停心跳聲／關 overlay／
// 清 pendingQuestion 與 currentQid），不觸發開獎、不動棋子與分數
document.getElementById("cancelCountdownBtn").addEventListener("click",()=>{
    noTimerWaiting=false;
    clearInterval(countdownTimer); countdownTimer=null;
    heartSound.pause(); heartSound.currentTime=0;
    endSound.pause(); endSound.currentTime=0;
    currentQid=0;
    currentDeadline=0; // D13
    pendingQuestion=null;
    setCountdownProgress(0);
    overlay.classList.remove("show");
});

let countdownTimer=null;

// D16：倒數時顯示本隊收件狀態（老公／老婆誰已送出），主機一眼看得到
function updateCountdownRecv(){
    const el=document.getElementById("countdownRecv");
    if(!el) return;
    const _a=_answersForCurrent();
    el.textContent="已收到：老公 "+(_a.hus?"✓":"✗")+"　老婆 "+(_a.wife?"✓":"✗");
}

// 2026-12-18 Peng：遇見神／婚姻試煉無讀秒等待畫面——不倒數、不逾時，
// 遇見神等兩人都送出才揭曉；婚姻試煉等主控判定成功／失敗。關閉題目可強制結束。
function startNoTimerWait(){
    if(!pendingQuestion) return;
    if(countdownTimer){ clearInterval(countdownTimer); countdownTimer=null; }
    noTimerWaiting=true;
    const kind=pendingKind();
    // 2026-12-18 Peng：遇見神作答期間恢復 BGM（動畫階段仍停，作答才播）；
    // 婚姻試煉維持 hold 停播，等主控判定。
    if(kind==="god"){
        window.__bgmHold=false;
        if(musicPlaying && bgm.paused){ bgm.play().catch(()=>{}); }
    } else {
        holdBgm();
    }
    heartSound.pause(); heartSound.currentTime=0;
    countdownNumber.textContent = kind==="trial" ? "🌑" : "✝️";
    setCountdownProgress(20);
    updateCountdownRecv();
    overlay.classList.add("show");
    questionBox.textContent = pendingQuestion + (kind==="trial"
        ? "\n（不讀秒，等主持人判定成功／失敗）"
        : "\n（不讀秒，慢慢答，兩人都送出才揭曉）");
}

function startCountdown(resumeSeconds){
    if(!pendingQuestion) return;
    if(pendingKind()==="trial"){ presentTrialQuestion(); return; } // 試煉只呈現題目，不進等待畫面
    if(pendingKind()==="god"){ startNoTimerWait(); return; }
    if(countdownTimer){ clearInterval(countdownTimer); countdownTimer=null; }
    // D12a：倒數只在主持人有開音樂（musicPlaying===true）時才播 bgm；
    // 之前不管有沒有關音樂都自動播起來，且 musicPlaying 旗標沒跟著變，按鈕文字常與實際相反。
    // resumeBgm 改認 musicPlaying：倒數結束的 endSound 播完後，只在原本有開音樂時才恢復 bgm。
    resumeBgm = musicPlaying && !window.__bgmHold;
    if(musicPlaying && !window.__bgmHold && bgm.paused){ bgm.play().catch(()=>{}); }
heartSound.pause();
heartSound.currentTime = 0;
// D13：重整恢復倒數時從剩餘秒數繼續（resumeSeconds 由 restoreGame 傳入；正常出題為 20 秒）
let time=(typeof resumeSeconds === "number" && resumeSeconds > 0) ? Math.min(currentQuestionSeconds, Math.ceil(resumeSeconds)) : currentQuestionSeconds;

overlay.classList.add("show");

countdownNumber.textContent=time;
setCountdownProgress(time);
updateCountdownRecv();

countdownTimer=setInterval(()=>{

time--;

if(time>0){

countdownNumber.textContent=time;
setCountdownProgress(time);

if(time===10){
    // 進入最後 10 秒：停輕音樂，改心跳聲提升緊張感
    bgm.pause();
    heartSound.currentTime=0;
    heartSound.play().catch(()=>{});
}

}else{

clearInterval(countdownTimer);
countdownTimer=null;
heartSound.pause();
heartSound.currentTime = 0;
endSound.currentTime = 0;
setCountdownProgress(0); // 時間用完了，進度條歸零

endSound.play().catch(() => {});
countdownNumber.textContent="時間到！";

setTimeout(()=>{

overlay.classList.remove("show");

showReveal();

},1200);

}

},1000);

}

// 目前這隊的夫妻是否都已送出本題答案（D16：用 _pickAnswer，與開獎同一標準）
function bothAnswered(){
    if(!currentQid) return false;
    const {hus,wife}=_answersForCurrent();
    return !!(hus&&wife);
}

// 夫妻都答完：提前結束倒數、直接開獎
function finishCountdownEarly(){
    if(pendingKind()==="trial") return; // 試煉只呈現題目，手機答案不觸發揭曉
    if(!countdownTimer && !noTimerWaiting) return;
    const _kind=pendingKind();
    noTimerWaiting=false;
    clearInterval(countdownTimer);
    countdownTimer=null;
    heartSound.pause();
    heartSound.currentTime=0;
    if(_kind!=="god") bgm.pause(); // 遇見神揭曉時 BGM 繼續播
    endSound.currentTime=0;
    setCountdownProgress(0); // 提前結束也視為時間用完，進度條歸零
    endSound.play().catch(()=>{});
    countdownNumber.textContent="都答完啦！";
    setTimeout(()=>{
        overlay.classList.remove("show");
        showReveal();
    },1000);
}



// -------------------------------
// 是否到終點
// -------------------------------

// A3：結算計時器先存成變數，Undo 才能取消
let winnerTimeout=null;

function checkWinner(){
const team=teams[currentTeam];
if(team.position===spaces.length-1){
    // 終點收尾（Manus版）：首達+2→完成移動輪→全隊最終題→結算，不立即結束
    handleFinishArrival(currentTeam);
}
}

// -------------------------------
// 移動棋子（加入終點判斷）
// -------------------------------


function movePiece(step){

const team=teams[currentTeam];

let target=team.position+step;

if(target>=spaces.length){

target=spaces.length-1;

}

viewport.classList.add("follow-cam");

const beginMove=()=>{

moveStep(team.position,target,async ()=>{

team.position=target;

// 終點補完（2026-12-01 改版）：走到 LOVE 就是終點，絕對不送回。
// 若還沒遇到神或試煉，直接在終點出題（當作完賽儀式），答完再結算。
// 正常情況下保底骰已保證終點前各遇到一次，這裡只是防萬一。
if(target>=spaces.length-1){
    if(!team.journey.hasMetGod){
        await showBlessingLead();
        await forceGod(team);
        placePieces();
    }
    if(!team.journey.hasTrial){
        await forceTrial(team);
        placePieces();
    }
}

// 已觸發過的事件格：強制多走一格（只一次，不連鎖）
const landed=spaces[target];
const alreadyTriggered=(landed.blessing&&team.journey.hasMetGod)||(landed.trial&&team.journey.hasTrial);
if(alreadyTriggered&&target<spaces.length-1){
    const extraTarget=target+1;
    moveStep(target,extraTarget,()=>{
        team.position=extraTarget;
        placePieces();
        checkWinner();
        // A4：等 showQuestion（神／試煉 5 秒動畫）跑完才解鎖，動畫中不能重複擲骰
        showQuestion().finally(()=>{ moving=false; saveGame(); });
        setTimeout(()=>{ viewport.classList.remove("follow-cam"); },850);
    });
    return;
}

placePieces();

checkWinner();

// A4：等 showQuestion（神／試煉 5 秒動畫）跑完才解鎖，動畫中不能重複擲骰
showQuestion().finally(()=>{ moving=false; saveGame(); });

setTimeout(()=>{
    viewport.classList.remove("follow-cam");
},850);

});

};

if(!team.entered){

    // 第一次擲骰：先從起點外圍等待區滑入起點格
    team.entered=true;

    const sp=spaces[0];

    const el=document.getElementById("piece"+currentTeam);

    el.classList.add("walking");

    el.style.left=(sp.x+9+(currentTeam%2)*24)+"px";

    el.style.top=(sp.y-3+Math.floor(currentTeam/2)*24)+"px";

    highlightCell(0);

    spotlightTeam(currentTeam);

    setTimeout(beginMove,480);

}else{

    beginMove();

}

};

// -------------------------------
// Enter 更新隊名
// -------------------------------

for(let i=0;i<6;i++){

document
.getElementById("team"+i)
.addEventListener("keyup",updateNames);

}

// 隊伍數量 −/＋ 按鈕
document.getElementById("teamCountMinus").addEventListener("click",()=>{
    if(moving) return;
    playClickSound(); // D12c
    setActiveTeamCount(activeTeamCount - 1);
});
document.getElementById("teamCountPlus").addEventListener("click",()=>{
    if(moving) return;
    playClickSound(); // D12c
    setActiveTeamCount(activeTeamCount + 1);
});
// -------------------------------
// 棋盤拖曳平移
// -------------------------------

const viewport=document.getElementById("boardViewport");
const boardContainerEl=document.getElementById("boardContainer");

let viewX=0, viewY=0;
let viewScale=1;

function clampView(){

const vw=viewport.clientWidth;
const vh=viewport.clientHeight;

const cw=BOARD_W*viewScale;
const ch=BOARD_PH*viewScale;
const top=BOARD_PT*viewScale;

if(cw<=vw){
    viewX=(vw-cw)/2;
}else{
    viewX=Math.max(vw-cw, Math.min(0, viewX));
}

if(ch<=vh){
    viewY=(vh-ch)/2 - top;
}else{
    viewY=Math.max(vh-(top+ch), Math.min(-top, viewY));
}

}

function applyView(){
    boardContainerEl.style.transform=
        `translate(${viewX}px, ${viewY}px) scale(${viewScale})`;
}

// -------------------------------
// Spotlight：鏡頭平滑聚焦指定隊伍的娃娃
// -------------------------------

// -------------------------------
// 攝影機動畫（JS 平滑縮放＋平移，統一套用於開場與追焦）
// 注意 #boardContainer 使用 transform: translate() scale()
// 這裡操作的都是「地圖內部座標」+ viewport 尺寸，不與 getBoundingClientRect 混用
// -------------------------------

let camAnimId=null;

function cancelCamAnim(){
    if(camAnimId){
        cancelAnimationFrame(camAnimId);
        camAnimId=null;
    }
}

function easeInOutCubic(t){
    return t<0.5 ? 4*t*t*t : 1 - Math.pow(-2*t+2,3)/2;
}

function animateCameraTo(tx,ty,ts,dur,onDone){
    cancelCamAnim();
    const sx=viewX, sy=viewY, ss=viewScale;
    const t0=performance.now();
    const step=(now)=>{
        let t=Math.min(1,(now-t0)/dur);
        const e=easeInOutCubic(t);
        viewX=sx+(tx-sx)*e;
        viewY=sy+(ty-sy)*e;
        viewScale=ss+(ts-ss)*e;
        clampView();
        applyView();
        if(t<1){
            camAnimId=requestAnimationFrame(step);
        }else{
            camAnimId=null;
            if(onDone) onDone();
        }
    };
    camAnimId=requestAnimationFrame(step);
}

function spotlightTeam(index){

if(introPlaying){
    finishIntro();
}

const piece=document.getElementById("piece"+index);

if(!piece) return;

// 棋子用 style.left/top = 地圖內部座標（非 viewport 座標）
const px=parseFloat(piece.style.left)||0;
const py=parseFloat(piece.style.top)||0;

const cx=px+55;
const cy=projectY(py+44);

const vw=viewport.clientWidth;
const vh=viewport.clientHeight;

// 追焦：放大到 FOCUS_SCALE（手機 1.0／桌機 1.5），平滑把目前移動中的隊伍置中
const s=Math.max(zoomMinScale(), Math.min(ZOOM_MAX, focusScale()));
const targetX=vw/2 - cx*s;
const targetY=vh/2 - cy*s;

animateCameraTo(targetX,targetY,s,620);

}

// -------------------------------
// 開場地圖鏡頭動畫
// -------------------------------

const INTRO_HOLD_MS=5000;
const INTRO_MOVE_MS=2600;

let introPlaying=false;
let introMoveTimer=null;

function cameraToFit(){

const vw=viewport.clientWidth;
const vh=viewport.clientHeight;

const s=Math.min(vw/BOARD_W, vh/BOARD_PH)*0.95;

return {
    x:(vw-BOARD_W*s)/2,
    y:(vh-BOARD_PH*s)/2 - BOARD_PT*s,
    s:s
};

}

// 實測棋盤在畫面上的範圍（31 格 + 5 隻娃娃的聯集，viewport 座標）。
// 透視會把靠近鏡頭的下緣放大，解析式 fit（BOARD_W×s）低估實際寬度，
// 導致最底列左右被切掉；改用實測值才算得準。
function boardScreenRect(){
const vp=viewport.getBoundingClientRect();
let l=Infinity,t=Infinity,r=-Infinity,b=-Infinity;
document.querySelectorAll(".space, .piece").forEach(el=>{
const x=el.getBoundingClientRect();
if(!x.width&&!x.height) return;
l=Math.min(l,x.left-vp.left); t=Math.min(t,x.top-vp.top);
r=Math.max(r,x.right-vp.left); b=Math.max(b,x.bottom-vp.top);
});
if(!isFinite(l)) return null;
return {left:l,top:t,right:r,bottom:b,width:r-l,height:b-t,cx:(l+r)/2,cy:(t+b)/2};
}

// 依實測棋盤範圍算出「整張棋盤完整可視」的視角（只回傳，不套用）。
// 縮放是均勻乘數，所以在目前視角下量測、算出的 fit 在任何起點都成立。
// 算出的縮放會記在 cachedFitScale，給 zoomMinScale 用。
let cachedFitScale=null;
function computeFitView(){
const vw=viewport.clientWidth, vh=viewport.clientHeight;
const r=boardScreenRect();
if(!r) return cameraToFit();
const k=Math.min(vw/r.width, vh/r.height)*0.96;
const s=viewScale*k;
// 棋盤矩形以 (viewX,viewY) 為原點縮放 k 倍，解出置中後的新原點
const nx=vw/2-(r.cx-viewX)*k;
const ny=vh/2-(r.cy-viewY)*k;
cachedFitScale=s;
return {x:nx,y:ny,s:s};
}

function cameraAtStart(){

// 以「目前實際 START 站點座標」為準（新版圓形格，非舊方格固定座標）
const sx=sPoints[0].x;
const sy=sPoints[0].y;

const vw=viewport.clientWidth;
const vh=viewport.clientHeight;

// 縮放：聚焦放大（FOCUS_SCALE，手機 1.0／桌機 1.5），看清 START 與周圍角色
const s=Math.max(zoomMinScale(), Math.min(ZOOM_MAX, focusScale()));

// 中心略偏右上，好讓位於 START 左/下方的角色也入鏡
const fx=sx-60, fy=projectY(sy-40);

return { x: vw/2 - fx*s, y: vh/2 - fy*s, s:s };

}

function playIntro(){

introPlaying=true;

// C8：開場期間顯示「即將開始…（點一下跳過）」提示（pointerdown 跳過機制本來就在）
document.getElementById("introHint")?.classList.add("show");

cancelCamAnim();

// 先用解析式 fit 擺一個起點，再用實測棋盤範圍修正（透視會放大下緣）
const a=cameraToFit();
viewX=a.x; viewY=a.y; viewScale=a.s;
applyView();
const fit=computeFitView();

viewX=fit.x;
viewY=fit.y;
viewScale=fit.s;

viewport.classList.remove("intro-animating");

// 不呼叫 clampView：它用解析式尺寸置中，會把實測 fit 推回溢出的位置
applyView();

void boardContainerEl.offsetWidth;

introMoveTimer=setTimeout(()=>{

    // Phase 2：從全局平滑 Zoom In 到位於 START 的起點視角
    const t=cameraAtStart();

    viewport.classList.add("intro-animating");

    animateCameraTo(t.x,t.y,t.s,INTRO_MOVE_MS,()=>{
        viewport.classList.remove("intro-animating");
        document.getElementById("introHint")?.classList.remove("show");
        viewX=t.x;
        viewY=t.y;
        viewScale=t.s;
        clampView();
        applyView();
        introPlaying=false;
    });

}, INTRO_HOLD_MS);

}

function finishIntro(){

if(!introPlaying) return;

introPlaying=false;
clearTimeout(introMoveTimer);
document.getElementById("introHint")?.classList.remove("show");

viewport.classList.remove("intro-animating");

// 停止自動攝影機，停留在「START 起點」視角（不再跳回全局）
const t=cameraAtStart();

cancelCamAnim();

viewX=t.x;
viewY=t.y;
viewScale=t.s;

clampView();
applyView();

}

let panDragging=false;
let panPointerId=null;
let panStartX=0, panStartY=0;
let panBaseX=0, panBaseY=0;

viewport.addEventListener("pointerdown",e=>{

cancelCamAnim();

if(introPlaying){
    finishIntro();
}

viewport.classList.remove("follow-cam");

if(panDragging) return;

panDragging=true;
panPointerId=e.pointerId;
panStartX=e.clientX;
panStartY=e.clientY;
panBaseX=viewX;
panBaseY=viewY;

viewport.setPointerCapture(panPointerId);
viewport.classList.add("dragging");

e.preventDefault();

});

viewport.addEventListener("pointermove",e=>{

if(pinching) return;

if(!panDragging || e.pointerId!==panPointerId) return;

viewX=panBaseX+(e.clientX-panStartX);
viewY=panBaseY+(e.clientY-panStartY);

clampView();
applyView();

e.preventDefault();

});

function panEnd(e){

if(!panDragging || (e.pointerId!==undefined && e.pointerId!==panPointerId)) return;

panDragging=false;
panPointerId=null;

viewport.classList.remove("dragging");

}

viewport.addEventListener("pointerup",panEnd);
viewport.addEventListener("pointercancel",panEnd);

viewport.addEventListener("dragstart",e=>e.preventDefault());

// -------------------------------
// 手動縮放（觸控板 pinch + 雙指 pinch）
// 與拖曳/Spotlight 共用 viewScale 相機系統
// -------------------------------

const ZOOM_MAX=2.0;

// 聚焦倍率：載入後放大到 START、跟隨鏡頭放大到隊伍時用的倍率
// C1：手機上降為 1.0（1.5 會在 390px 上變成只看得到約 160px 寬的鑰匙孔）；
// 呼叫時即時取值，resize 後的下一次聚焦／開場自動用新值
function focusScale(){ return window.innerWidth<=640 ? 1.0 : 1.5; }

// 最小縮放：動態依目前地圖尺寸與 viewport 計算，
// 永遠允許縮小到「完整看到整張遊戲地圖」（並留些空白邊），
// 而非被固定數字卡住。
function zoomMinScale(){
    // 優先用實測的完整視角縮放（已含透視修正），還沒量過才用解析式
    const s=cachedFitScale!==null ? cachedFitScale : cameraToFit().s;
    return s * 0.9;
}

const activePtrs=new Map();
let pinching=false;
let pinchStartDist=1;
let pinchStartScale=1;

function setZoom(newScale,ax,ay){

cancelCamAnim();

newScale=Math.max(zoomMinScale(),Math.min(ZOOM_MAX,newScale));

// 縮放前後，錨點下的棋盤座標保持不動
const bx=(ax-viewX)/viewScale;
const by=unprojectY((ay-viewY)/viewScale);

viewScale=newScale;
viewX=ax-bx*viewScale;
viewY=ay-projectY(by)*viewScale;

clampView();
applyView();

}

function localPoint(clientX,clientY){
    const r=viewport.getBoundingClientRect();
    return {x:clientX-r.left,y:clientY-r.top};
}

function tryStartPinch(){

if(introPlaying) return;

if(viewport.classList.contains("follow-cam")) return;

const pts=[...activePtrs.values()];

pinchStartDist=Math.hypot(pts[0].x-pts[1].x,pts[0].y-pts[1].y)||1;

pinchStartScale=viewScale;

pinching=true;

}

function updatePinch(){

if(!pinching || activePtrs.size<2) return;

const pts=[...activePtrs.values()];

const dist=Math.hypot(pts[0].x-pts[1].x,pts[0].y-pts[1].y)||1;

const mid={
    x:(pts[0].x+pts[1].x)/2,
    y:(pts[0].y+pts[1].y)/2
};

const lp=localPoint(mid.x,mid.y);

setZoom(pinchStartScale*dist/pinchStartDist,lp.x,lp.y);

}

viewport.addEventListener("pointerdown",e=>{
    activePtrs.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(activePtrs.size===2){
        if(panDragging){
            panDragging=false;
            panPointerId=null;
            viewport.classList.remove("dragging");
        }
        tryStartPinch();
    }
    e.preventDefault();
});

viewport.addEventListener("pointermove",e=>{
    if(!activePtrs.has(e.pointerId)) return;
    activePtrs.set(e.pointerId,{x:e.clientX,y:e.clientY});
    updatePinch();
});

function zoomPtrEnd(e){
    activePtrs.delete(e.pointerId);
    if(activePtrs.size<2) pinching=false;
}

viewport.addEventListener("pointerup",zoomPtrEnd);
viewport.addEventListener("pointercancel",zoomPtrEnd);

// 滑鼠滾輪 / Mac 觸控板雙指捏合 → 縮放棋盤（錨點在游標位置）
// Windows 滑鼠沒有觸控板，直接滾輪就能縮放；Mac 觸控板捏合一樣走這裡
viewport.addEventListener("wheel",e=>{

e.preventDefault();

if(introPlaying){
    finishIntro();
}

const lp=localPoint(e.clientX,e.clientY);

setZoom(viewScale*Math.exp(-e.deltaY*0.002),lp.x,lp.y);

},{passive:false});

// -------------------------------
// 初始化
// -------------------------------

buildBoard();

drawRoads();

placePieces();

updateTeamVisibility();

updateNames();

updateTurn();
teams.forEach((team,index)=>{

    document.getElementById("teamScore"+index).textContent =
        team.score;

});

// -------------------------------
// 起始介面（2026-12-02）：開場動畫不再自動跑，改由起始介面的按鈕觸發。
// 有存檔顯示「繼續遊戲」＋「新遊戲」，沒存檔只顯示「開始遊戲」。
// 「新遊戲」用 clearSave + reload（沿用「返回大廳」的做法），
// reload 前寫 sessionStorage 旗標，載入後自動開始，不用再點一次。
// -------------------------------
(function setupStartScreen(){
    const screen = document.getElementById("startScreen");
    if(!screen) return;
    if(typeof START_SCREEN_IMG_DATA_URI !== "undefined"){
        screen.style.backgroundImage = 'url("' + START_SCREEN_IMG_DATA_URI + '")';
    }
    const continueBtn = document.getElementById("startContinueBtn");
    const newBtn = document.getElementById("startNewBtn");
    const howBtn = document.getElementById("startHowBtn");
    const howModal = document.getElementById("howToModal");
    const howCloseBtn = document.getElementById("howToCloseBtn");
    const hasSave = !!loadSave();
    if(hasSave && continueBtn) continueBtn.style.display = "block";
    if(hasSave && newBtn) newBtn.textContent = "▶ 新遊戲";
    function hideStart(){
        screen.classList.add("hidden");
        setTimeout(()=>{ screen.style.display = "none"; }, 650);
    }
    if(newBtn) newBtn.addEventListener("click", ()=>{
        if(hasSave){
            clearSave();
            try{ sessionStorage.setItem("cbgt_autostart", "1"); }catch(e){}
            clearRoomAndReload(); // D14：新遊戲先清 Firebase 舊房間再 reload
            return;
        }
        hideStart();
        playIntro();
    });
    if(continueBtn) continueBtn.addEventListener("click", ()=>{
        hideStart();
        // 繼續遊戲：不跑開場，直接聚焦到輪到的隊伍
        spotlightTeam(currentTeam);
    });
    if(howBtn && howModal) howBtn.addEventListener("click", ()=>{ howModal.classList.add("show"); });
    if(howCloseBtn && howModal) howCloseBtn.addEventListener("click", ()=>{ howModal.classList.remove("show"); });
    if(howModal) howModal.addEventListener("click", (e)=>{ if(e.target === howModal) howModal.classList.remove("show"); });
    // 新遊戲 reload 後自動開始（旗標用完即清）
    let autostart = false;
    try{ autostart = sessionStorage.getItem("cbgt_autostart") === "1"; sessionStorage.removeItem("cbgt_autostart"); }catch(e){}
    if(autostart){
        hideStart();
        playIntro();
    }
})();

window.addEventListener("resize",()=>{

if(introPlaying){
    clearTimeout(introMoveTimer);
    playIntro();
}else{
    computeFitView(); // 視窗變了，更新實測 fit 縮放（給最小縮放用），視角本身不動
    clampView();
    applyView();
}

});

questionBox.textContent=
"🎲 點擊『擲骰』開始遊戲";

// -------------------------------
// 底部工具列
// -------------------------------

document.getElementById("rulesBtn").addEventListener("click",()=>{
    // C5：改開玩法說明彈窗（內容已是 6 步＋20 秒），不再用舊 alert
    document.getElementById("howToModal").classList.add("show");
});

// D14：新遊戲／返回大廳清掉 Firebase 舊房間（rooms/{oldRoomCode}），舊手機停在舊房間才不會無提示殘留。
// remove() 是 async、reload 會中斷它，所以用 .finally(reload)＋800ms 保底計時器，確保一定會 reload。
function clearRoomAndReload(){
    const code = ROOM_CODE;
    let done = false;
    const go = ()=>{ if(!done){ done = true; location.reload(); } };
    if(!code){ go(); return; }
    try{
        remove(ref(db, "rooms/" + code)).catch((e)=>{ console.warn("清除舊房間失敗", e); }).finally(go);
        setTimeout(go, 800); // 保底：remove 卡住也不卡死 reload
    }catch(e){ go(); }
}

// 2026-12-17 電視實機：confirm()/alert() 被電視瀏覽器擋掉，按鈕看似無反應。
// 改遊戲內自製確認視窗。
let _confirmCb=null;
function showConfirm(msg,onOk,okText){
    const m=document.getElementById("confirmModal"); if(!m){ if(onOk)onOk(); return; }
    document.getElementById("confirmMsg").textContent=msg;
    const ok=document.getElementById("confirmOkBtn"), cancel=document.getElementById("confirmCancelBtn");
    ok.textContent=okText||"確定";
    cancel.style.display=onOk?"":"none";
    _confirmCb=onOk||null;
    m.classList.add("show");
}
document.getElementById("confirmOkBtn").addEventListener("click",()=>{
    document.getElementById("confirmModal").classList.remove("show");
    const cb=_confirmCb; _confirmCb=null; if(cb)cb();
});
document.getElementById("confirmCancelBtn").addEventListener("click",()=>{
    document.getElementById("confirmModal").classList.remove("show"); _confirmCb=null;
});
document.getElementById("homeBtn").addEventListener("click",()=>{
    showConfirm("確定要返回大廳重新開始？目前的進度會消失。",()=>{
        clearSave();
        clearRoomAndReload(); // D14：先清 Firebase 舊房間再 reload
    },"返回大廳");
});

// -------------------------------
// Console
// -------------------------------

console.log(
"%c夫妻人生旅程",
"color:#ff4d88;font-size:20px;font-weight:bold;"
);

console.log(
"Board Ready."
);

// 本機主持人/遙控器測試用（BroadcastChannel）
try{
const _hc=new BroadcastChannel("wedding-host");
_hc.onmessage=e=>{
const map={start:"startAnswerBtn",score1:"correctBtn",score2:"excellentBtn",
close:"closeQuestionBtn",next:"nextBtn",undo:"undoBtn",winner:"winnerBtn",
roll:"rollBtn",bgm:"musicBtn",rules:"rulesBtn"};
const fnMap={trialFail:showRepairVerse,repair:hideRepairVerse,
cheer:()=>{ applauseSound.currentTime=0; applauseSound.play(); playConfetti(); }};
if(fnMap[e.data]){ fnMap[e.data](); }
else{ const id=map[e.data]; if(id) document.getElementById(id)?.click(); }
};
}catch(_e){}
// -------------------------------
// 背景音樂
// -------------------------------

bgm.volume=0.35;

let musicPlaying=false;

musicBtn.addEventListener("click",async()=>{

try{

if(!musicPlaying){

await bgm.play();

musicPlaying=true;

musicBtn.textContent="⏸ 暫停音樂";

}else{

bgm.pause();

musicPlaying=false;

musicBtn.textContent="🎵 播放音樂";

}

}catch(e){

console.log(e);

}

});

function highlightCell(index){

    document.querySelectorAll(".space").forEach(cell=>{
        cell.classList.remove("active");
    });

    document
        .querySelector(`.space[data-index="${index}"]`)
        ?.classList.add("active");
}

// 目前隊伍的格子發光：跟著輪到的隊伍走（還沒入場就亮 START）
// 金圈改到人偶身上（.piece-ring）：圈是人偶的子元素，人偶走路時圈跟著一起滑動，零延遲
function markActiveTile(){
    const t=teams[currentTeam];
    const idx=(t && t.entered) ? t.position : 0;
    highlightCell(idx);
    for(let i=0;i<6;i++){
        document.getElementById("piece"+i)?.classList.toggle("active", i===currentTeam);
    }
}

// LOVE 愛心花圈：6 朵小花圍在愛心外（設計圖的花圈）
function addLoveFlowers(){
    // 圖先行版：圖上的愛心周圍已有花圈，不再加 HTML 花朵（會重疊）
    return;
    const board=document.getElementById("board");
    if(!board || board.querySelector(".love-flower")) return;
    const cx=OVAL_CX, cy=OVAL_CY, r=160;
    for(let k=0;k<6;k++){
        const a=(k*60+30)*Math.PI/180;
        const f=document.createElement("span");
        f.className="love-flower";
        f.textContent="\u{1F338}";
        f.style.left=(cx+Math.cos(a)*r)+"px";
        f.style.top=(cy+Math.sin(a)*r)+"px";
        board.appendChild(f);
    }
}
const winnerBtn=document.getElementById("winnerBtn");

const winnerOverlay=document.getElementById("winnerOverlay");

const winnerName=document.getElementById("winnerName");

const winnerScore=document.getElementById("winnerScore");

const closeWinner=document.getElementById("closeWinner");

function showWinner(){

    let maxScore=-Infinity;

    teams.forEach((team,index)=>{

        if(!teamActive[index]) return; // D6

        if(team.score>maxScore){

            maxScore=team.score;

        }

    });

    const winners=teams.filter((team,index)=>teamActive[index]&&team.score===maxScore); // D6

    const winnerTitle=document.getElementById("winnerTitle");

    if(winnerTitle){

        winnerTitle.textContent=winners.length>1?"🏆 並列冠軍 🏆":"🏆 冠軍誕生 🏆";

    }

    winnerName.textContent="🥇 "+winners.map(t=>t.name).join("、");

    winnerScore.textContent=
    "總分："+maxScore+" 分";
    // 共鳴星頒獎（不影響主冠軍）：星星最多隊，同分並列；全場 0 顆就不頒
    const _ws=document.getElementById("winnerStars");
    if(_ws){
        let maxStars=0;
        teams.forEach((team,index)=>{ if(teamActive[index]&&(team.stars||0)>maxStars) maxStars=team.stars||0; });
        _ws.textContent=maxStars>0
            ? "⭐ 最有共鳴夫妻："+teams.filter((team,index)=>teamActive[index]&&(team.stars||0)===maxStars).map(t=>t.name).join("、")+"（"+maxStars+" 顆）"
            : "";
    }
    bgm.pause();
winnerSound.pause();
winnerSound.currentTime = 0;
winnerSound.play().catch(()=>{});
// A6：贏家揭曉加掌聲＋彩帶（延 0.5 秒等 winner 音效起頭）
setTimeout(()=>{ applauseSound.play().catch(()=>{}); playConfetti(); },500);
    winnerOverlay.classList.add("show");

}
const undoBtn = document.getElementById("undoBtn");

undoBtn.onclick = () => {

// 走路動畫中不接受 Undo，避免動畫繼續跑、狀態打架
if(moving) return;

// A3：Undo 真正重置——停掉倒數／音效／結算與修復經文計時器，清除待答題目
clearInterval(countdownTimer); countdownTimer=null;
noTimerWaiting=false; forcedResolve=null; trialRepairPending=false;
if(sunriseTimer){ clearTimeout(sunriseTimer); sunriseTimer=null; const so=document.getElementById("sunriseOverlay"); if(so) so.classList.remove("show","rise"); }
setCountdownProgress(0);
heartSound.pause(); heartSound.currentTime=0;
endSound.pause(); endSound.currentTime=0;
playClickSound(); // D12c：Undo tick
currentQid=0;
currentDeadline=0; // D13：Undo 清掉恢復中的倒數（恢復後又被 Undo 清掉是正常的）
pendingQuestion=null;
if(winnerTimeout){ clearTimeout(winnerTimeout); winnerTimeout=null; }
if(autoAdvanceTimer){ clearTimeout(autoAdvanceTimer); autoAdvanceTimer=null; } // 自動換隊取消（還原後不自動跳隊）
if(repairVerseTimer){ clearTimeout(repairVerseTimer); repairVerseTimer=null; }
// 修復經文畫面不論在哪個階段都要關掉（第二階段計時器已跑完、本身是 null）
stopEventSound("god"); stopEventSound("trial");
document.getElementById("trialFailOverlay").classList.remove("show");
document.getElementById("repairVerseOverlay").classList.remove("show");
overlay.classList.remove("show");

if (history.length === 0) {

    showConfirm("已經沒有上一動了！",null,"知道了");

    return;

}

const state = history.pop();

// 恢復目前隊伍
currentTeam = state.currentTeam;

// 恢復骰子
setDiceFace(state.dice);

    // 恢復隊伍資料
   state.teams.forEach((team,index)=>{
        teams[index].position = team.position;
        teams[index].score = team.score;
        teams[index].stars = team.stars|0;
        teams[index].backpack = _bpNorm(team.backpack||{items:[]});
        backpackCache[index]=JSON.parse(JSON.stringify(teams[index].backpack));
        publishBackpack(index, ()=>JSON.parse(JSON.stringify(teams[index].backpack)));
        teams[index].name = team.name;
        teams[index].entered = team.entered;
        teams[index].skipNext = !!team.skipNext; // 隨機事件跳過旗標一併還原
        if(team.journey){ teams[index].journey = JSON.parse(JSON.stringify(team.journey)); }
    });

    // 終點結算後 Undo 也要把遊戲解鎖，否則贏家畫面關了、骰子還是鎖死的（2026-11-30 修復）
    gameOver=false;
    rollBtn.disabled=false;
    nextBtn.disabled=false;
    countdownBtn.disabled=false;

    // 更新棋子位置
    placePieces();

    // 更新目前隊伍
    updateTurn();

    // 更新計分板
    teams.forEach((team, index) => {

        document.getElementById("score" + index).textContent =
            team.score;

        const teamScore = document.getElementById("teamScore" + index);

        if (teamScore) {
            teamScore.textContent = team.score;
        }

    });

    renderStars();
    renderScoreBar();
    // 關閉所有視窗
    questionOverlay.classList.remove("show");
    overlay.classList.remove("show");
    winnerOverlay.classList.remove("show");

    // 清除格子發光
    document.querySelectorAll(".space").forEach(cell => {
        cell.classList.remove("active");
    });

    saveGame();

};
winnerBtn.onclick=()=>{ if(moving) return; showWinner(); };

closeWinner.onclick=()=>{

    winnerOverlay.classList.remove("show");

    if(musicPlaying){
        bgm.play().catch(()=>{});
    }

};


// =========================
// QR Code 掃碼作答
// =========================
(function setupAnswerQR() {
    var openBtn = document.getElementById("qrOpenBtn");
    var overlay = document.getElementById("qrOverlay");
    var closeBtn = document.getElementById("qrCloseBtn");
    var roomCodeEl = document.getElementById("qrRoomCode");
    if (!openBtn || !overlay) return;

    // 房間碼：4 碼，避開易混淆字元
    // 先看存檔有沒有舊房間碼（重新整理後沿用，手機不用重掃），沒有才產生新的
    var ROOM_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    var roomCode = "";
    var _saved = loadSave();
    if (_saved && typeof _saved.roomCode === "string" && /^[A-HJ-NP-Z2-9]{4}$/.test(_saved.roomCode)) {
        roomCode = _saved.roomCode;
    } else {
        for (var i = 0; i < 4; i++) {
            roomCode += ROOM_CHARS[Math.floor(Math.random() * ROOM_CHARS.length)];
        }
    }
    if (roomCodeEl) roomCodeEl.textContent = "房間碼：" + roomCode;
    ROOM_CODE = roomCode;
    // 主持人台靠這個知道目前房間（連線狀態／移轉身份用）；主畫面是唯一寫入者
    set(ref(db, "host/currentRoom"), roomCode).catch(()=>{});

    // 掃碼加入：監聽哪幾隊有人加入，自動啟用該隊（玩偶出現在 START 等待區）
    // teams/{i}/active 由 answer.html 在玩家加入時寫入 true，斷線也不清除
    for (let ti = 0; ti < 6; ti++) {
        onValue(ref(db, "rooms/" + ROOM_CODE + "/teams/" + ti + "/active"), (snap) => {
            if (snap.val() === true) activateTeamFromQR(ti);
        });
    }

    // 作答同步：監聽手機送出的答案，快取起來供開獎畫面使用
    onValue(ref(db, "rooms/" + ROOM_CODE + "/answers"), (snap) => {
        answersCache = snap.val() || {};
        updateCountdownRecv();
        // 夫妻都答完就提前結束倒數、直接開獎
        if(pendingKind()!=="trial" && (countdownTimer || noTimerWaiting) && bothAnswered()){
            finishCountdownEarly();
        }
        // D16（2026-12-05）：開獎畫面已顯示時，晚到的答案也要即時補上重畫
        if(document.getElementById("revealOverlay")?.classList.contains("show")){
            showReveal();
        }
    });

    // 背包同步：Firebase 為真相來源，鏡像回 teams 供計分欄/存檔
    onValue(ref(db, "rooms/" + ROOM_CODE + "/backpack"), (snap) => {
        backpackCache = snap.val() || {};
        teams.forEach((t,i)=>{ t.backpack=_bpNorm(JSON.parse(JSON.stringify(backpackCache[i]||{items:[]}))); });
        renderScoreBar();
    });
    onValue(ref(db, "rooms/" + ROOM_CODE + "/presence"), (snap) => {
        presenceCache = snap.val() || {};
    });
    onValue(ref(db, "rooms/" + ROOM_CODE + "/globalAnswers"), (snap) => {
        globalAnswersCache = snap.val() || {};
        if(globalState && (globalState.phase==="question"||globalState.phase==="prep")) renderGlobalOverlay();
    });
    // 共鳴星同步：stars/{qid}/{fromTeam} 變動就重算各隊總星數、更新揭曉畫面計數
    onValue(ref(db, "rooms/" + ROOM_CODE + "/stars"), (snap) => {
        starsCache = snap.val() || {};
        recomputeStarsFromCache();
    });

    // 作答頁網址（同目錄 answer.html，帶房間碼）
    var answerUrl = new URL("answer.html", location.href);
    answerUrl.searchParams.set("room", roomCode);
    answerUrl.searchParams.set("v", "80"); // 手機端 answer.html 改版防快取

    // 產生 QR Code（容錯等級 H，中央愛心遮住也不影響掃描）
    if (typeof QRCode !== "undefined") {
        try {
            new QRCode(document.getElementById("qrMini"), {
                text: answerUrl.toString(),
                width: 64,
                height: 64,
                colorDark: "#5b3a44",
                colorLight: "#ffffff",
                correctLevel: QRCode.CorrectLevel.H
            });
            new QRCode(document.getElementById("qrBig"), {
                text: answerUrl.toString(),
                width: 280,
                height: 280,
                colorDark: "#5b3a44",
                colorLight: "#ffffff",
                correctLevel: QRCode.CorrectLevel.H
            });
        } catch (e) {
            console.warn("QR Code 產生失敗", e);
            openBtn.style.display = "none";
        }
    } else {
        openBtn.style.display = "none";
    }

    openBtn.addEventListener("click", function () {
        overlay.classList.add("show");
    });
    function closeQR() { overlay.classList.remove("show"); }
    if (closeBtn) closeBtn.addEventListener("click", closeQR);
    overlay.addEventListener("click", function (e) {
        if (e.target === overlay) closeQR();
    });
})();

// -------------------------------
// 載入時還原自動存檔（2026-11-30）
// 有存檔就接著玩（隊伍、位置、分數、輪到誰、Undo 紀錄都回來）；
// 沒存檔就全新開始。房間碼已在 setupAnswerQR 裡從存檔沿用。
// -------------------------------
restoreGame();

// 計分長條初始化＋隱藏式備援操作列（H鍵/滑鼠上緣/角落入口，20秒自動收起）
renderScoreBar();
(function setupBackupPanel(){
    const corner=document.getElementById("backupCornerBtn");
    const scoreQr=document.getElementById("scoreQrBtn");
    if(scoreQr) scoreQr.addEventListener("click",()=>document.getElementById("qrOpenBtn")?.click());
    if(corner) corner.addEventListener("click",()=>setBackupOpen(!document.body.classList.contains("backup-open")));
    document.addEventListener("keydown",(e)=>{
        const tag=(e.target&&e.target.tagName)||"";
        if(tag==="INPUT"||tag==="TEXTAREA"||tag==="SELECT") return;
        if(e.key==="h"||e.key==="H") setBackupOpen(!document.body.classList.contains("backup-open"));
        if(e.key==="Escape") setBackupOpen(false);
    });
    let edgeTimer=null;
    document.addEventListener("mousemove",(e)=>{
        if(e.clientY<=6 && !document.body.classList.contains("backup-open")){
            if(!edgeTimer) edgeTimer=setTimeout(()=>{ edgeTimer=null; setBackupOpen(true); },1000);
        }else if(edgeTimer){ clearTimeout(edgeTimer); edgeTimer=null; }
    });
    const panel=document.getElementById("rightPanel");
    if(panel){
        panel.addEventListener("click",pokeBackupTimer);
        panel.addEventListener("keydown",pokeBackupTimer);
    }
})();
