2026-12-12／資料庫 v7 啟動時自動新增並回填 `students.pending_grade_count`，建立待批改、會話到期、附件用戶、預覽用戶及論壇高讚排序共 5 個索引。論壇先在 SQL 排序再取 120 帖。
雲端備份以串流 gzip 輸出 `hokse-cloud-v5` JSON，批量多行還原兼容 `hokse-cloud-v1` 至 `v5`，並按學生記錄重算待批改數。
2026-11-29／v1.10.7：套餐價格更新與自動遷移：預設 30 天滾動價格調整為 Free HK$0（100 credits）、Plus HK$48（2,000 credits）、Pro HK$98（5,000 credits）；`billing-policy` schema 升至 `v3`，既有線上資料庫讀取時會將預設 `39/79` 一次性自動遷移至 `48/98`（不覆寫管理員手動改價，無需 DDL 遷移）。
2026-11-28／v1.12：套餐收費引擎、靜默自適應出題與 Pro 弱項主動提醒：資料庫遷移升至 `v6`（新增 `forum_post_boosts` 表，PostgreSQL 啟用 RLS 及 `REVOKE ALL`），雲端備份升級為 `hokse-cloud-v5`（向下兼容 `v1`–`v4` 備份還原）。計費全面轉為 30 天滾動週期（Free HK$0 / 100 credits 並設滾動 7 天 30 credits 週上限、Plus HK$48 / 2,000 credits、Pro HK$98 / 5,000 credits；升級即時重開 30 天並疊加剩餘未用額度，續訂與降級歸零結轉，Free 永不累積；既有 v1 套餐政策於讀取時自動遷移一次至 schema v2，v2→v3 遷移預設價）；模型分兩層（Free 僅限輕量 Lite 模型，Plus／Pro 開放全部模型）；落地前後端功能分層（Plus+ 解鎖數學 By Topic 索引、AI 專題測驗、AI 學習計劃與日曆進階排程，並於後台靜默按學生表現與錯因配題；Pro 額外解鎖論壇 48 小時優先曝光、AI＋導師混合測驗、即時學習進度同步及弱項診斷報告與星豆聯動主動提醒）；防濫用註冊擴大 110+ 臨時郵箱黑名單、跨郵箱別名歸一及分模式 24 小時 IP 限額（公開 3／24h，班級通行碼 40／24h）。
2026-11-26／v1.11：合作導師教學方法包：資料庫遷移至 `v4`（`partner_tutors`、`teaching_playbooks` 等）及 `v5`（`partner_accounts`），PostgreSQL 均啟用 RLS 及 `REVOKE ALL`，雲端備份升級為 `hokse-cloud-v4`（向下兼容 `v1`–`v3` 備份還原）。新增 `partner` 帳戶角色，只可由 `developer` 在「內容與開發工作台 → 合作導師」為已建立的導師資料開設；導師登入後只進入 `/partner` 工作室。錄音轉寫請求上限 25 MB，只在記憶體中處理，不寫入 `files`；支援在 `/developer?tab=model` 加密配置獨立語音轉寫服務（預設 Groq Free `whisper-large-v3-turbo`，`settings` 鍵 `stt-service:config`，可選環境變數後備 `HOKSE_STT_API_KEY`），把語音先轉為可編輯文字再交由主模型編譯。審核、退回及上架同在該分頁完成。`pnpm test:server` 已包含 `server/playbooks.check.ts`。操作細節見 [管理員手冊](admin-guide.md) 文末「v1.11 合作導師與教學方法包」。
2026-11-13／v1.8：新增「同學討論區」（`/forum`，`server/forum.ts` 與 `server/forum-routes.ts`），資料庫遷移升至 `v3`（八張 `forum_*` 表，PostgreSQL 啟用 RLS 及 `REVOKE ALL`），雲端備份升至 `hokse-cloud-v3` 並向下兼容 `v1`／`v2` 空庫還原。附圖經前端壓縮與服務端魔術字節校驗（≤ 200 KB），獨立受 40 MiB `forum_images` 配額保護（與 `files` 100 MiB 分開）。討論區不呼叫 AI、不扣 credit、不寫掌握證據；真實模式僅冪等建立 3 篇學序官方引導貼。`pnpm test:server` 已包含 `server/forum.check.ts`。
2026-11-11／v1.7：新增 Google Apps Script 私有 HTTPS Webhook 電郵驗證碼方案（`server/auth-mail.ts`），支援管理員在 `/developer?tab=users` 切換「僅管理員手動建立」、「電郵驗證碼 + 班級通行碼」及「公開電郵驗證碼註冊」，並支援帳戶名稱或已驗證電郵登入、忘記密碼重設（撤銷舊會話，管理員帳戶除外）及 `/settings` 補綁電郵。發信設定、驗證碼雜湊與綁定電郵均以 AES-256-GCM 加密保存在既有 `settings` 表，無需 DDL 遷移並兼容 `hokse-cloud-v2` 備份。
2026-11-06／v1.6：使用原有學生 JSON 保存統一題目、作答及技能復習，不需 DDL／新服務。免費復核由平台承擔真實 API 成本，每筆一次；先代碼，否則全站復核模型。維持既有 Render Free／Supabase Free，檢查通過才發布。見 [v1.6 契約](v1.6-learning-contract.md) 與 [驗證紀錄](v1.6-verification.md)。

2026-11-06／v1.5：Tutor 方法及 PDF 課程使用既有 API 程序、settings 和 files；無需 DDL／新服務。必須打包 server/assets 的字體與許可。新對話 tutorId 可選 david/matt，方法版本固定；普通對話模型生成課件，練習沿用 Flash 復核。成功持久保存 PDF 才結算 PDF-only 操作；檔案失敗可復用私有已檢查內容重排，不另呼叫模型。保持外部 PostgreSQL 和 100 MiB files 容量保護。中英文學生／管理指南已同步，詳見 [Tutor 驗證](tutor-verification.md)。

2026-11-05／v1.4：日曆拖動及撤銷使用原有任務 PATCH，加上 `moveFrom:{date,start,minutes}` 來源快照；此模式只允許更新 date/start，服務端核對任務狀態、來源與排程限制。撤銷提醒保留三秒。主側邊欄收起偏好保存於瀏覽器 `hokse.sidebar-collapsed`，手機維持抽屜導覽。聊天輸入區移除重複說明，扣點與模型設定仍在套餐頁。無需新服務或資料庫遷移，見 [v1.4 驗證紀錄](v1.4-verification.md)。

2026-11-05／v1.3：聊天中的練習與題解採一次生成＋最多一次復核；純概念可維持一次呼叫。管理員設定全站 reviewModel，不使用學生的評估模型選擇。工作及修訂保存於加密 settings；學生只讀已交付內容。詳細收費、斷線、停止、過期租約與一次手動重試見 [聊天復核契約](chat-review-contract.md)。不新增付費服務或自動重試循環。

# 真實模式啟動、復核與試用準備

2026-11-04／v1.2：聊天內容與三個下一步建議由同一普通對話模型呼叫生成，點選只填草稿，不會自動傳送或扣點。隨堂題提示與答案使用本機折疊元件，不作獨立掌握證據。受控 SVG 圖形無需額外後端服務；格式與邊界見 [聊天內容契約](chat-content-contract.md)。僅有無效內容的回覆會釋放預留，保存中斷狀態前須標記不可用，避免資料保存觸發結算。新的格式能力須以實際提供方驗證，不能以本機測試服務代替。學生與管理員雙語指南均已更新，版本更新採產品摘要。

2026-11-01界面語言：登入頁及全站右上角可選繁體中文／English，選擇只保存在本瀏覽器，不需資料庫遷移。`?lang=en`也可直接設定英文，指南跟隨界面但保留`/help?lang=en`入口。開發時以`ui(...)`接入`src/i18n/en.json`，系統資料只做顯示投影；不要翻譯／覆寫學生輸入或更改教學內容語言。執行`src/i18n.test.ts`、完整前後端測試及production build，另做中英文切換、草稿保留、管理員權限和窄屏檢查。詳見 [界面翻譯驗證](interface-language-verification.md)。

學生操作見 [中文使用指南](user-guide.md)／[English User Guide](user-guide.en.md)，站內入口為側欄／頁尾「使用指南」。`/help`及`/help?lang=en`直接渲染對應Markdown；每次功能或資料範圍更新，須同步更新兩版操作步驟與產品版本摘要，管理細節與日期驗收另留管理手冊，見 [維護約定](../AGENTS.md)。

數學外部索引已加入「學習資源 → 數學 By Topic 題目索引」。這是來源分類、程度和文件入口，不是已發布評核內容；不得以匯入索引替代內容復核。覆蓋、提取與離線校驗命令見 [資料提取紀錄](research/maths-index-extraction.md)。

本地版本已實現；真實模型、正式內容審校及遠程學生試用各有獨立驗收。實際結果見 [本次驗證](pilot-verification.md)。

2026-10-31 P1本地入口為 `/studio`，原有已審校題庫保留於 `/pilot`。數學／中文／英文自主練習毋須逐題雙人發布；AI題目與回饋明確標為參考／暫定，不變成已審校證據。開發者沿用原模型設定即可使用；沒有模型時可做固定練習，主觀題不造分。只有AI獨立小測生成允許最多三次生成，聊天、導讀後練習與評價不循環返工。機器契約為 `server/quiz-contract.ts`，規範見 [AI輸出規範](ai-output-contract.md)，檢查證據見 [P1驗證](p1-verification.md)。

P1最初完成於本地；公網版本以 [部署驗證](deployment-verification.md) 的實際版本紀錄為準。變更推送 main 後由 Actions 檢查，全部通過才由 Render 自動部署，保留既有 Free 設定。`pnpm test:server` 已包含P1整合檢查，覆蓋模型替身的Chat／Responses、返工次數、快速請求、隔離、糾正、休息與預覽版本；這些不代表真實提供方教學品質通過。

## 本機啟動

2026-11-01：既有試用帳戶登入支援至少3字元，以便負責人私下重設指定帳戶為3–5字元；首次設定和一般邀請API仍至少10字元，開發者邀請表單不變。指定帳戶重設時須只改密碼雜湊並撤銷該帳戶舊會話，不更動學習資料；憑據和逐人邀請只更新於私有忽略目錄。這不是公開忘記密碼或短密碼註冊功能。

需要 Node.js 24.12 或以上及已安裝的項目依賴。Windows 可雙擊根目錄 `start-pilot.cmd`；它會優先使用已存在的 Codex Node runtime，避免系統舊版 Node 20 的問題。也可在本目錄執行：

```powershell
pnpm dev:pilot
```

前端從 5173、API 從 3001 選取空閒端口，命令會打印實際網址；保留已在運行的服務。也可明確指定空閒端口：

```powershell
$env:HOKSE_FRONTEND_PORT='5180'
pnpm dev:pilot
```

初次在本機頁面建立開發者帳戶，再到「內容與開發設定 → 邀請帳戶」建立內容復核者和學生。帳戶名稱支援2–40個英文字母、數字、句點、底線或連字號，登入不分大小寫；密碼仍須符合原有強度規則。沒有公開註冊、預設管理員密碼或自動分配的學生帳戶。逐人私下傳送邀請，不要分享管理員或整份帳戶清單。不要用開發者帳戶當作正式學生的獨立作答證據。

開發命令同時啟動 API 和前端；API 源碼修改後會重啟，資料保留。Ctrl+C 關閉該命令所啟動的服務。示範模式仍用原本的 `pnpm dev`／`start-local.cmd`，兩個模式分開啟動，選擇空閒端口。

## 先完成正式內容復核

初始兩個內容包共 **48 道原創候選題、8 個教學短塊**。預設都是草稿，不是教師認證或已校準題庫。

1. 在工作台選內容包，下載 CSV 審核包；教材短塊可在同頁展開。
2. 每位復核者獨立核對題目、答案、評分點、來源與技能；教材也要逐段核對示例和解釋。記錄實際方法及已處理的疑問。
3. 每個題目和教學段落都需兩個不同帳戶的復核回執。另一位復核者用自己的帳戶登入，完成相同流程。
4. 通過結構校驗和雙人復核後發布。學生正式測驗只讀已發布版本。
5. 修改內容時匯入下一版本：JSON 可包含整個內容包；CSV 沿用所選包的技能及教材模板。先預覽校驗，再確認匯入草稿；新版本重新復核。舊測驗保留原題面、評分點和技能藍圖。

發布要求是內容復核，不等於專業核驗或難度校準。工作台沒有「自動全部審核通過」捷徑。隔離自動化測試資料的回執不能用作正式內容審校。

關鍵建模／滴定題要求核對步驟，提交後先進待批改隊列。復核者檢查原作答和評分點，保存分數、關鍵條件與回饋後，才產生相應正式證據。重複批改不會追加第二份結果。

## 接自己的模型服務

在 `/developer?tab=model` 設共用 URL／協議／Key 與失敗自動重試次數（`maxRetries`，0–5，預設 3），獲取清單，再用管理測試模型驗證連線；可一鍵批量加入套餐清單或將所選模型設為全站預設與復核模型。模型測試實際消耗提供方 API，但屬 Platform 日誌，不扣學生 credit。上游暫時異常（408/429/5xx/網路或空回覆）由後端按 `maxRetries` 自動重試，共用同一 `operationId` 與單次預留額度，全部重試仍失敗才回傳失敗並釋放額度。啟用／保存共用連線後，實際學生型號由 `/developer?tab=billing` 的套餐權限與學生在 `/billing` 或 AI 學習室的選擇決定；全站停用仍會阻擋所有生成。密鑰同 URL 留空保留，換 URL 必須另填。

模型支援任意合法前綴與型號 ID（如 `gemini-4-hydrogen` 或各渠道前綴），預設 `max_tokens` 為 `60000`、單次上游請求逾時為 `4` 分鐘，獲取模型列表後可一鍵批量加入並開放至套餐規則；界面標籤改採模型家族白名單提取（只顯示真實型號與變體，自動隱藏任意渠道／流式前綴），技術摘要與匯出保留原 ID。`PUT /billing/model` 接受 `{purpose: "quiz" | "chat" | "evaluation", model: "實際ID"}`；缺省 purpose 僅更改 chat 以兼容舊客戶端。套餐 `defaultModels` 和帳戶 `models` 按三個用途保存；`defaultModel`／`model` 保留作 chat 兼容欄位。舊 JSON 按允許路線兼容讀取，首次讀取帳戶時保存三項選擇，無需 DDL 變更。新帳戶沿用對應套餐的三項預設；既有有效選擇不因套餐預設改變而被覆蓋。獨立出題（assessment）及返工用 quiz；快速題、聊天、導讀及排程說明用 chat；submit 批改及 analyse 錯因分析用 evaluation。一次操作啟動後固定模型及價格，操作間才採用新選擇。

Free/Plus/Pro 初始 100/2000/5000 credit（Free 另設滾動 7 天 30 credit 週上限），採 30 天滾動週期重置。學生舊帳戶不補扣歷史。只有模型生成操作才預留；一次操作含最多三次題目返工只收一次，失敗／無效／取消釋放。學習結果與扣點在同一短交易保存，提供方等待期間不持有交易；無結果孤立預留五分鐘後回收。模型／價格快照和請求 ID 持久化在 `credit_operations`，不能靠刪日誌修復餘額。

模擬訂單是獨立 provider 路徑，不處理卡號或真實金流，不能當作真實付費憑證。實際金流、webhook 驗簽、退款、年付、充值、優惠券及供應方成本對帳列為後續工作。修改規則會留下 `billing_audit`，升級即時重開 30 天週期並將剩餘未用點數疊加至新週期，續訂與降級於期滿重置為新方案定額（Free 不累積）。舊待付款單在規則改動後須重新建立。

`/developer?tab=usage` 僅 developer 可讀。記錄真實上游 HTTP、請求摘要、token（缺失為 null）、耗時及操作結算；詳情 API 不包含返回正文。單筆 JSON／篩選 JSONL 匯出才解密正文，清理金鑰／Authorization／Cookie。日誌 30 天／1,000 條上限，查詢和新增時清理；credit／訂單不隨日誌刪除。學生指南已告知管理員可匯出返回文字。保持匯出檔案私有。

`pnpm test:server` 包括 `server/billing.check.ts`；所有生成／付款案例以隔離 fixture 驗證，不冒用學生帳戶改方案或呼叫真實 AI。雲備份升為 `hokse-cloud-v2`，涵蓋五張新表；還原接受舊 v1（新表初始化為空），只允許還原到空資料庫。持續使用固定加密密鑰，遺失會連返回文字和重播快取一同失效。詳見 [驗證](billing-verification.md)。

## 記錄與時間

- 本機預設 SQLite：`.data/pilot.sqlite`；設定 `DATABASE_URL` 的雲端模式使用 PostgreSQL 私有 `hokse` schema。附件二進位存於對應資料庫，雲端全站附件上限為 100 MiB；`.data/` 已加入忽略清單。
- `NODE_ENV=production` 啟動時必須設定 `DATABASE_URL`。僅在非 Render 環境刻意使用本機持久化 SQLite 時可設 `HOKSE_ALLOW_LOCAL_SQLITE=true`。Render 一律要求 `DATABASE_URL`。
- `GET /health` 只檢查服務存活。`GET /health/ready` 會等待初始化並執行 `SELECT 1`，成功回傳 200 和資料庫類型，連線失敗回傳 503。
- 服務端香港日期是正式記錄時間。2028 是目標考試年；不導入演示考期。官方時間表仍待核實。
- 初步／較穩定掌握有不同證據條件；提示、答案曝光、同題重做及待批改不作新的獨立證據。初始參數見 `src/pilot-types.ts`；內容包的 `skills[].policy` 可保存各技能經復核的門檻覆寫，變更需新內容版本及驗收。
- 14 天計劃避開今天已過時段，保留鎖定／完成任務和總預算；不把空閒時間強行填滿未有證據支持的教學。
- 小幅自動重排限定同日、同學科、同目的及相同時長，保留活動順序。跨天／跨科方案及目標變更先預覽；確認採納相同版本，資料或內容改變時重新預覽。
- 科目提分情景可填整科成本範圍，再重新計算 Best N 等組合。這些是使用者提供的假設，不是由單元測驗推算的實際提分時間或錄取概率。

## 建置與備份

```powershell
pnpm typecheck
pnpm typecheck:server
pnpm test
pnpm test:server
pnpm build:pilot
pnpm backup:pilot
```

`build:pilot` 產出 `dist-pilot/` 並檢查沒有打包服務端題庫或演示種子。原 `build` 仍產出演示版 `dist/`。

備份會在 `.data/backups/` 新建目錄，包含一致的 SQLite 快照及 `secret.key`。亦可指定全新備份資料夾。不要只備份密文資料庫卻遺失解密密鑰。

```powershell
node scripts/backup-pilot.mjs .data/backups/my-pilot-backup
```

恢復時先停止服務，將備份兩個檔案放進新的恢復目錄，以 `HOKSE_DATABASE` 指向該目錄的 `pilot.sqlite`；先驗證帳戶、學習記錄及附件，再切換正式使用。不要直接覆寫仍在運行中的資料庫。

## 部署準備

費用與免費額度見 [托管費用說明](hosting-costs.md)。保持 Render Free／Hobby 和 Supabase Free；自動部署設 After CI Checks Pass；檢查通過才構建，額外構建支出維持 US$0／月，達限不升級。此上限不控制流量費。

按步驟分享給學生，見 [上線與帳戶分享指南](deployment-guide.md)：現採 Render Free Docker＋Supabase Free PostgreSQL，無付費磁盤。雲端連線、私有資料表與首位管理員已建立；公開 HTTPS、資料隔離與重啟保存已有獨立驗收，見部署驗證。

Render依保留的Dockerfile構建單個Node服務，提供`dist-pilot/`和同源API。2026-11-01已移除本機Compose及臨時隧道分享腳本；日常分享雲端網址即可，本機開發用Node。先前Docker驗證保留為歷史證據，見部署驗證。

空庫可在私有Shell執行`node server/bootstrap-admin.ts`建立首位開發者，密碼不回顯；已有帳戶時拒絕初始化，且在資料庫交易內再次檢查空庫。此命令沒有新增公網初始化接口。Node本機開發用法見部署指南。

雲端使用 `.data/cloud.env` 保存 `DATABASE_URL` 與固定 `HOKSE_ENCRYPTION_KEY`，以 `node --env-file=.data/cloud.env server/bootstrap-admin.ts` 從本機直接初始化遠程空庫。Render 以私有變數或 `hokse.env` Secret File 注入，不將密鑰烘焙到鏡像，也不寫入 `VITE_` 前端變數。使用 `HOKSE_ALLOW_SETUP=false` 與 `HOKSE_SECURE_COOKIE=true`；Render 缺少雲端連線時拒絕啟動。既有本機SQLite及舊Docker資料卷僅保留資料，與雲端不自動同步；不要把清理部署工具當作刪除學習資料。

雲端備份使用 `node --env-file=.data/cloud.env scripts/backup-pilot.mjs`，產生私有壓縮快照；加密密鑰另行保管。恢復需指定另一個全新空庫、同一密鑰與 `--restore 備份檔 --empty-target`，拒絕覆寫已有帳戶。完整命令及免費休眠／容量限制見部署指南；不要把免費方案當作已有自動備份。

本機不使用 Docker 也能驗證正式產物：

一般`pnpm test:server`使用本機隔離測試，不需Docker；`pnpm check:postgres`只供已有Docker的維護者／CI選擇執行PostgreSQL整合測試。

```powershell
pnpm build:pilot
$env:HOKSE_STATIC_DIR='dist-pilot'
$env:PORT='3001'
$env:HOKSE_ORIGIN='http://127.0.0.1:3001'
pnpm server
```

遠程試用地址為 `https://web-education.onrender.com`，已通過 HTTPS、帳戶隔離與重啟保存驗收。維護者使用 `.data/cloud-login.md` 的私有網站管理員登入，到邀請帳戶建立學生。完成實際內容復核與模型配置後，再邀請 3–5 名學生試用兩周；目前沒有實際招募、訊息發送或學生試用結果。

## 跨端部署預留變數（2026-12-12）

網頁版預設維持同源 `HttpOnly; SameSite=Strict` Cookie 與 `BrowserRouter`，無須新增任何變數。未來封裝桌面端（Tauri／Electron）或手機端（Capacitor）殼層時，可按需啟用下列可選變數（目前僅完成前後端適配層與自動化測試，尚未進行原生實機封裝驗證）：

- 後端 `HOKSE_ALLOWED_ORIGINS`：逗號分隔的跨源白名單（例如 `capacitor://localhost,tauri://localhost`）；忽略 `*` 通配符，且不開放跨源 Cookie（不發送 `Access-Control-Allow-Credentials`）。
- 前端 `VITE_AUTH_MODE=bearer`：將認證切換為 `X-Hokse-Auth-Mode: bearer` 與 `Authorization: Bearer` 令牌模式（預設 `cookie` 模式絕不在前端儲存令牌）。
- 前端 `VITE_PUBLIC_WEB_ORIGIN=https://example.com` 指定原生殼分享連結使用的公開 Web 網域。未設定時從絕對 `VITE_API_BASE_URL` 推導，其次使用目前的 HTTP(S) 網域。網頁版無需設定，原生殼若無可用網域則只產生相對路徑。
- 前端 `VITE_ROUTER_MODE=hash`：強制使用 `HashRouter`（`file:` 協議亦會自動回退至 `HashRouter`，其餘預設 `BrowserRouter`）。

## GitHub Actions 與密鑰保護（2026-11-02）

單人 main 工作流，不要求 PR；未來另分環境時再調整。CI 包括密鑰掃描及四項安全檢查、既有前端／後端測試與 production build、獨立 Docker PostgreSQL 測試，以及 JavaScript／TypeScript CodeQL。`Release readiness` 要求每項工作成功，失敗或取消不算通過；高／嚴重或 error 級 SARIF 結果阻擋發布。這些檢查不驗收教學品質或真實模型表現。

不向 CI 提供 `.data/cloud.env`、學生備份、AI Key、資料庫連線或 Render token；提供方及支付案例用替身，PostgreSQL 每次生成臨時憑據並清理容器。保留標準 Linux runner，無付費 Action、鏡像發布、學生資料 artifact 或自架 runner。Action 固定 commit。只有 CodeQL 工作有 security-events 寫權限，其他為 contents read；不使用 pull_request_target。

本機設定 `git config core.hooksPath .githooks`；新增 clone 後需要各自設定。`pnpm check:secrets` 掃描本地可見歷史，提交鉤子檢查 index；僅報位置，不把匹配值放進 log。GitHub 的 Secret scanning／Push protection 是另一層，格式支援有限，不能取代忽略私有檔案及本機檢查。備份和 Key 永不進 Git 或 Docker context。

Render 現有服務設 `checksPass`，保持 Free／Starter 和原費用上限；不建立新資源。請不要另開 On Commit 或呼叫另一個部署 hook，避免跳過檢查或重複發布。管理員可在 GitHub Actions 看失敗步驟；修好再推 main。只改驗證文件可用 `[skip render]`；使用指南內容改動不能跳過其發布。若 GitHub／Render 本身故障，先查對應執行回執，不以反覆重跑代替診斷。

## v1.1 升學與指南分流

學生指南維持 `/help` 與中英文來源文件；管理員指南為 docs/admin-guide.md／docs/admin-guide.en.md，`/admin/help` 按需讀取 `/api/v1/admin/guide?lang=en`，`download=1` 亦驗證 developer 身份。不得以 raw import 把管理正文打入公開 JS。Docker runtime 必須包含兩份管理 Markdown。

`npm run normalize:programmes` 從既有快照重新投影；不是重新抓取。新增 `test:programmes` 與 server/admissions.check.ts。個人指數、參考基準、QS 提示及排程共用確定性規則，參考公式不因未有 verified 旗標而封鎖。主目標與 scoringVersion 記入預覽，狀態變更後重新預覽。真實來源未有抓取時間時維持 null，不把匯入日期寫成抓取日期。
