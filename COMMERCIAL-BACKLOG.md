# 夫妻人生旅程桌遊 — 商業化品質迭代 Backlog

> 2026-12-03 由四組唯讀審查綜合而成（視覺 6.5/10、流程 5.5/10、版面、穩健度）。
> 原則：只改本地工作複本，絕不推送到 GitHub；線上保持 script v52 / style v46，直到 Peng 說可以推。
Wave 3 完成（2026-12-03）：E 組 D1/D2/D3/D7、F 組 D9 棋盤重烘焙 v9、G 組 D4/D5/D6/D8/D12/D13/D14 皆已實作並驗證通過（G 組 42/42；總協調獨立冒煙測試：31 格、12 瓣、擲骰出題、損壞存檔重載後棋盤完整、零 pageerror）。本地版號現為 script v55、style v49、responsive.css v1、board-img-data v9。**清單只剩 D10、D11，兩項都要 Peng 決定，不擅自做。**
Wave 2 完成（2026-12-03）：C1–C11 M3 響應式＋去 Wedding＋玩法說明＋題目重開＋倒數進度條＋開場提示＋dvh 皆已實作並經三尺寸截圖驗證通過；本地版號現為 script v53、style v47、responsive.css v1（未推送，線上仍是 v52/v46）。
Wave 1 完成（2026-12-03）：A1–A7 流程／狀態與 B1–B12 視覺精緻化皆已實作並經 Playwright 驗證通過（A 組 25/26＋10/10，B 組 40/41，唯一失敗為沙箱網路環境問題）。Wave 2 進行中。
> 備份：`~/workspace/couple-board-game-backups/v52-v46-20261203.tar.gz`
> 測試：`/tmp/cbgt-test-local`（port 8081）；實作組各自用獨立測試目錄與 port，避免互相覆蓋。

## P0 — 第一波實作（Wave 1，進行中）

### A. 流程／狀態（script.js + answer.html）
- [x] A1 預設隊數 0 → 2：`let activeTeamCount = 0`（script.js:578）改為 2；0 隊按擲骰時顯示提示（不要靜默 return）。
- [x] A2 兩個「開始作答」合併：側欄 `countdownBtn` 目前只跑 `startCountdown`、不推題目上 Firebase，手機收不到題。引入 `pendingQuestion`（showQuestion 時設定，計分／Undo 時清除）；`countdownBtn` 與 `startAnswerBtn` 走同一條路（有待答題目才推題目＋倒數，否則不動作）；`startCountdown` 開頭加守衛（無待答題目直接 return）。
- [x] A3 Undo 真正重置：Undo 開頭 `clearInterval(countdownTimer); countdownTimer=null; heartSound.pause(); heartSound.currentTime=0; endSound.pause(); endSound.currentTime=0; currentQid=0;`，關倒數 overlay，清除結算 timeout（checkWinner 的 300ms setTimeout 要先存成變數才能 clearTimeout），清除 `pendingQuestion` 與修復經文計時器。
- [x] A4 狀態守衛：`nextBtn`、`countdownBtn`、`winnerBtn`、隊數 ＋／－ 補 `if(moving) return;`；`movePiece` 收尾不要在 `showQuestion()` 的 async 動畫還沒跑完就設 `moving=false`（改為等 showQuestion resolve 後再設）；`rollBtn` 再加 `questionOverlay` 開著時也擋。
- [x] A5 計分兩階段：題目層剛出現時只顯示「開始作答」＋關閉，隱藏 ＋1／＋2；開獎後經 revealScoreBtn 回到題目層時才顯示 ＋1／＋2，並隱藏「開始作答」（防重推）。計分後在題目框顯示「已＋N 分，請按 ➡ 下一隊」，並把 `rollBtn` disabled，直到按下一隊才恢復（防同一隊連擲兩次）。
- [x] A6 遊戲結束狀態：`checkWinner` 設定 gameOver 時，一併 disabled `nextBtn`、`countdownBtn`，題目框顯示「遊戲結束」；`showWinner` 補 `applauseSound.play()`＋`playConfetti()`（可延 0.5 秒）。
- [x] A7 手機端（answer.html）：題目到達時 `navigator.vibrate?.(200)` 並閃一下畫面；待機畫面顯示目前輪到哪一隊。

### B. 視覺精緻化（style.css only，不碰 media query、不改頂欄配色、不重烘焙）
- [x] B1 所在格金光復活（H1）：`.space.active` 的光被 `box-shadow:none!important` 殺掉，改用 `::after` 做金圈（不受 box-shadow 影響）。
- [x] B2 贏家關閉鈕（H2）：`#closeWinner` 補專屬規則（width:auto、min-width:220px、pill、margin-top），不要全屏寬。
- [x] B3 23 號金光（M1）：在通用神格光暈之後補一條更強的 23 號專屬規則（inset:-30px、更亮的 radial、2s 動畫），讓 23 號真的比其他神格亮。
- [x] B4 路線虛線（M3）：`#roadLayer .road-surface` 改回淡色虛線（display:block、stroke rgba(255,255,255,.6)、stroke-width 6、dasharray 1 16、linecap round），牆面保持隱藏。
- [x] B5 按鈕主次＋disabled（M4）：主鈕（擲骰）保留粉紅漸層；次要鈕（下一隊／開始作答／上一步／總分結算）改白底粉框；全域補 `button:disabled{opacity:.45;cursor:not-allowed;transform:none;box-shadow:none;}`；`.questionButtonArea button` 補 `width:auto;flex:1;`。另全域 `button{min-height:44px;}`（觸控目標）。
- [x] B6 神／試煉／失敗圓盤補圖示（M5）：`.god-icon::after{content:"✝"}`、`.trial-icon::after{content:"🌑"}`、`.tf-icon::after{content:"🌧️"}`（各 48–52px）。
- [x] B7 覆蓋層背板統一（M6）：深色覆蓋層一律 `rgba(20,10,18,.72)`＋`backdrop-filter:blur(8px)`；淺色儀式覆蓋層（開獎、經文、祝福）共用同一組漸層＋圓角＋陰影。
- [x] B8 倒數數字（M7）：`#countdownNumber{font-size:min(220px,20vw);white-space:nowrap;}`。
- [x] B9 小字對比（M10）：`.sideFootBtn` #8a7a5a→#6b5a44、`.qrHint`→#8a5f6d、`.teamCountLabel`→#a34a7d、`.rv-ref`→#7d6c4e。
- [x] B10 骰子放大（L2）：`#dice` 80px → 96–104px（同步改 `#diceCube`、`.face`、translateZ），1 點改粉紅 #ff4d88，`#dice` 下加淡淡橢圓陰影。
- [x] B11 迷你 QR 愛心（L3）：`.qrHeart` 20px → 16px（64px 碼＋20px 心已超過 H 級 30% 容錯）。
- [x] B12 雜項：清掉 style.css:549 多餘的 `}`；`#startScreen` 補 `background-color:#fdeef3;` 備援。

## P1 — 第二波實作（Wave 2，Wave 1 驗證後）
- [x] C1 M3 響應式（新檔 `responsive.css`＋index.html 引用）：斷點 1024px（平板直向堆疊）、640px（手機緊湊堆疊）、380px（小手機微調），保留 1700px 投影斷點。內容：手機直向 main 變 column、棋盤置頂、側欄變底部面板（max-height 40–42dvh）；開獎改直向堆疊；頂欄壓縮（標題 18px、隱藏副標）；題目卡縮字；贏家字體縮小；手機 FOCUS_SCALE 降為 1.0（script.js）。
- [x] C2 題目卡高度上限（全尺寸通用）：`#questionCard{max-height:88dvh;overflow-y:auto;}`。
- [x] C3 側邊欄底列 sticky：`.sideFoot{position:sticky;bottom:0;margin-top:auto;background:rgba(255,255,255,.88);}`。
- [x] C4 品牌去 Wedding（H4）：`<title>` 改「夫妻人生旅程」、副標 `Wedding Board Game` → `Couple Board Game`；script.js 註解與 console 字串同步改（BroadcastChannel 名稱 `wedding-host` 若改需同步 host.html／remote.html，否則先不動）。
- [x] C5 玩法說明更新：10 秒 → 20 秒；補 6 步流程（組隊→擲骰→開始作答→手機 20 秒作答→開獎→計分→下一隊）；規則 alert 同步或改開 howToModal。
- [x] C6 題目重開入口（流程 #5）：側欄題目卡加「顯示題目」按鈕，隨時把目前待答題目重新推上全螢幕題目層；開獎畫面加「跳過計分／直接下一隊」。
- [x] C7 倒數進度條：倒數數字下加進度條（寬度依剩餘秒數縮），需 index.html 加元素＋script.js 更新寬度。
- [x] C8 開場 10 秒：縮到 2–3 秒或加「即將開始…」提示＋跳過。
- [x] C9 100dvh 與 safe-area：main 高度加 `100dvh` 備援；viewport 加 `viewport-fit=cover`；隊名輸入框手機上 16px（防 iOS 自動放大）。
- [x] C10 隊名輸入框 HTML 預設：`teamCountNum` 預設 5 → 2（與 JS 預設一致）。

## P2 — 第三波／需決定（Wave 3，風險較高或需 Peng 定奪）
- [x] D1 Firebase CDN 單點故障（穩健 A1）：gstatic 連不上＝整局全滅且無提示。改動態 `import()`＋try/catch＋離線橫幅／本機模式，或把 SDK vendor 成本地檔。婚禮前必修，但改動大，放 Wave 3。
- [x] D2 題目 deadline 用本地時鐘（穩健 A5）：賓客手機時鐘不準會收不到題。改 `ServerValue.TIMESTAMP` 或 `.info/serverTimeOffset` 校正。
- [x] D3 host/* 布林鎖存重放（穩健 A6）：改時間戳（如 remote/roll 的做法），防斷線重連重複計分。
- [x] D4 loadSave 驗證（穩健 A8）：驗證 position 0–30、score 有限數、journey／history 結構；失敗時丟棄並提示；加備份 key。G 組完成：`_sanitizeSave` 夾限＋備份 key `coupleBoardGameSaveBak`，主檔＋備份都壞時題目框顯示損壞提示。
- [x] D5 localStorage 滿了靜默失敗（穩健 A9）：QuotaExceededError 時警告一次；history 上限 100 筆；存檔失敗時改存精簡版。G 組完成並實測全滿時警告一次不拋錯。
- [x] D6 QR 加入第 5 隊連帶啟用 3、4 隊（穩健 A10）：改每隊 active 布林，輪次跳過未啟用隊。G 組完成：`teamActive=[true,true,false,false,false]`，QR 只啟用該隊，輪次 do-while 跳過未啟用隊，舊存檔由 activeTeamCount 推導。
- [x] D7 Firebase 斷線無提示（穩健 A11）：加 `.info/connected` 監聽＋紅色「連線中斷」橫幅；remote 寫入失敗要 catch 並改按鈕文案；遙控按鈕加冷卻。
- [x] D8 同隊同身分兩支手機覆寫答案（穩健 A12）：答案路徑加裝置 id，或第二個同 role 加入時提示。G 組完成：answer.html 加入前 `get()` 查 claims，佔用時 confirm 提示覆寫／取消，claim 寫 `{deviceId, at}`＋onDisconnect 自動釋放，`get()` 加 2.5 秒保底計時器防斷線卡住。
- [x] D9 重烘焙棋盤圖（視覺 M2／M9）：START 石頭漆粉紅、試煉石去純黑改深 slate 藍灰＋紫光邊、灰藍石統一回米白。需 board-raw.jpg（/tmp 可能已被清，要從 git 歷史或舊版 board-img-data.js 取回未烘焙版）與 PIL 烘焙流程。
- [ ] D10 頂欄改粉白玻璃（視覺 M8）：深藍＋金字與全站粉彩水彩風格斷裂。**品味問題，先不要自己定**：實作後截圖給 Peng 決定，或等 Peng 表態再做。
- [ ] D11 開始圖重繪成 chibi 風（視覺 H4 附帶）：開始圖是寫實水彩插畫，與遊戲內 chibi 人偶兩種畫風。長遠項目，需 Peng 決定。
- [x] D12 倒數音樂與音樂按鈕脫鉤（流程 #12）、覆蓋層 z-index 統一（流程 #13）、操作音效補齊（流程 #14：按鈕 tick、得分上揚音、換隊提示音，用現成 WebAudio 合成）。G 組完成：倒數只在 musicPlaying 時播 bgm、前導結束恢復 bgm、事件音效改疊加；z-index 題目 10000＜倒數 10001＜神／試煉 10002＜開獎 10003＜贏家 10004＜開始畫面 10005＜玩法說明 10006＜得分飄字 10007；三個合成操作音效。
- [x] D13 答題中途重整丟題目（穩健 A7／流程 #10）：存檔加存 currentQid 與 deadline，還原時恢復倒數；或顯示「上一題已中斷」提示。G 組完成：saveGame 存 currentQid／currentDeadline／pendingQuestion，出題當下即存，restoreGame 未過期恢復倒數、已過期顯示中斷提示。
- [x] D14 新遊戲／返回大廳不清 Firebase 舊房間（穩健 A16）：新遊戲時清掉 rooms/{oldCode} 或寫入「遊戲已結束」。G 組完成：`clearRoomAndReload()` 用 `remove()`＋finally＋800ms 保底計時器，homeBtn 與 startNewBtn 皆改走它。

## 已確認沒問題（審查時查過，不用再動）
- remote/roll 時間戳防重放、host/* 首次載入防護、Undo 走路中防護與遊戲結束後解鎖、同格多隊縮小散開、房間碼正則驗證、saveGame try/catch、playConfetti 與 QRCode 守衛、跳舞改平移避 WebKit 撕裂。
- 雲朵／花瓣動畫本身很便宜（全是 transform／opacity），不用動；真正該修的是棋子走路每步改 left/top＋每步 `void offsetWidth` 強制重排（改 transform 定位、拿掉 offsetWidth），以及 `backdrop-filter` 補 `-webkit-` 前綴。

## 檔案分工（避免實作衝突）
- Wave 1 A：script.js + answer.html（不碰 index.html／style.css）
- Wave 1 B：style.css only（不碰 index.html／script.js，不加 media query）
- Wave 2 C：index.html + responsive.css（新檔）+ style.css 小幅追加 + script.js 小幅追加
- Wave 3：視項目而定，屆時再分工
