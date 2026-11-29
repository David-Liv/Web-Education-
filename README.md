# 學序 HOKSE · DSE 學習工作室

全站界面可在登入頁／右上角切換繁體中文與English；瀏覽器保存`hokse.interface-language`，`?lang=en`可直接進入英文。界面語言與`profile.teachingLanguage`分開，不改寫試題、筆記、答案及聊天原文。翻譯詞庫為`src/i18n/en.json`，React接入為`src/i18n.tsx`；新增界面文字須補兩語、參數及實際操作驗證，見 [界面翻譯驗證](docs/interface-language-verification.md)。

費用觸發條件與控制見 [托管費用說明](docs/hosting-costs.md)：Free 不代表綁卡後流量超額也免費；main 的檢查全部通過後自動部署；額外構建支出維持 US$0。

學生操作見 [中文使用指南](docs/user-guide.md)／[English User Guide](docs/user-guide.en.md)，網站側欄與頁尾亦可開啟 `/help`，英文直達 `/help?lang=en`。站內直接渲染這兩份Markdown（依帳戶套餐顯示已解鎖說明與實機標註步驟圖，重跑 `python scripts/capture-guide-screenshots.py` 可重建 `public/guide/` 中英截圖）；每次影響使用者的更新須同步修訂兩個版本與更新紀錄，見 [專案維護約定](AGENTS.md)。邀請訊息和帳戶密碼只保存在被忽略的私有目錄，不得寫入指南或公開程式碼。帳戶名稱支援2–40個英文字母、數字、句點、底線或連字號，不分大小寫。

管理員操作另見 [中文管理員手冊](docs/admin-guide.md)／[Administrator Manual](docs/admin-guide.en.md)。站內入口為開發工作台的「管理員使用指南」（`/admin/help`）；內容及下載由服務端驗證 developer 角色，不混入學生指南。學生更新記錄採 v1.1 等版本摘要；技術驗收留在管理及部署文件。
試用入口：[web-education.onrender.com](https://web-education.onrender.com)。現採 Render Free＋Supabase Free，已驗證公開 HTTPS 登入、資料隔離、日曆／附件與重啟持久性；管理員可在 `/developer?tab=users` 選擇維持手動邀請，或啟用 Google Apps Script 電郵驗證碼自助註冊（支援可選班級通行碼）、忘記密碼重設及舊帳戶補綁電郵。分享與不同帳戶見 [上線與帳戶分享指南](docs/deployment-guide.md)。

指定試用帳戶可使用負責人私下分配的短密碼；一般邀請／首次設定仍至少10字元。登入、重設後重新登入及最新邀請說明已同步至中英文指南；密碼不在公開文件中列出。

管理員在 `/developer?tab=model` 管理共用 API URL／Key／協議及草稿測試；學生模型改由套餐規則與個人選擇決定。新增 `/billing` 完整模擬帳單、Free/Plus/Pro（HK$0 · 100 / HK$48 · 2,000 / HK$98 · 5,000 credit，30 天滾動週期）、服務端原子預留／結算及管理用量日誌；管理設定在 `?tab=billing`，日誌在 `?tab=usage`。不收集付款資料、不真實收費。規則見 [已批准方案](docs/billing-credits-ai-logs-plan.md)，驗收見 [套餐與日誌驗證](docs/billing-verification.md)。

數學外部資料見 [By Topic 提取說明](docs/research/maths-index-extraction.md)。已整理 585 道歷屆卷二題與 23 道牛津樣本練習的元資料，另有 73 個課題文件連結；可從「學習資源 → 數學 By Topic 題目索引」篩選與下載 CSV。外部索引未匯入正式測驗題庫。

已有兩種運行模式：原有瀏覽器演示，以及新增的邀請制真實模式。**真實模式可雙擊 `start-pilot.cmd` 或執行 `pnpm dev:pilot`**；首次在本機建立開發者帳戶，再分配復核者及學生。Node 需 24.12+。內容預設為待復核草稿；模型服務在開發者頁設定。

網站由Render在雲端依`Dockerfile`構建，日常使用和Node本機開發都不需要Docker Desktop。本機Compose與臨時隧道分享已移除；直接分享上方雲端網址，負責人的電腦不必開機。`Dockerfile`、`.dockerignore`及`render.yaml`保留供雲端構建。原有本機資料保留；雲端使用PostgreSQL、固定密鑰及Supabase官方CA。私有配置仍在被忽略的`.data/cloud.env`，僅雲端空庫可用`node --env-file=.data/cloud.env server/bootstrap-admin.ts`私下初始化，不開公網設定入口。

真實模式包含 SQLite／PostgreSQL、帳戶隔離、兩個原有單元、三科自主輔導入口、內容審校、版本日曆與模型接入。`pnpm check:postgres`僅為有Docker環境的維護者／CI保留可選隔離測試，驗證交易、並行寫入及備份恢復，不連真實學生庫；不是網站或一般開發的啟動依賴。詳見 [操作說明](docs/pilot-runbook.md)、[部署驗證](docs/deployment-verification.md)、[P1驗證](docs/p1-verification.md) 及 [真實 API 合約](public/openapi-pilot.json)。遠程部署與本地P1驗收分開記錄；實際人工審校、使用者 AI API 和學生試用尚待完成。下列原有說明適用於**演示模式**。

面向香港中學生的可操作前端示範，預設使用繁體中文、2028 備試人物及 2028-02-14 示範時鐘。React + TypeScript + Vite，MSW 提供瀏覽器內 mock API；不用 AI key 或後端服務。

## 開啟

目前專案工具鏈需要 Node.js 24.12+ 及 pnpm。工作目錄：`D:\CUHK\Web Education`。

```powershell
pnpm install
pnpm dev
```

開啟終端顯示的 `http://127.0.0.1:5173/`。已安裝依賴時亦可直接執行：

Windows 也可雙擊 `start-local.cmd`；保留終端視窗即可持續預覽，Ctrl+C 停止。檢查用服務會在交付時關閉，重新查看時執行此腳本即可。

```powershell
node node_modules/vite/bin/vite.js --host 127.0.0.1
```

若 pnpm 首次安裝提示要批准 esbuild / msw，專案已在 `pnpm-workspace.yaml` 明確列出允許的建置腳本。`public/mockServiceWorker.js` 已生成；需要更新時執行 `node node_modules/msw/cli/index.js init public --save`。

## 展示路線

1. **學習總覽**：示範學生、練習證據、科目和今日任務。
2. **我的學科 → 數學 → 一元二次方程**：看教材、公式、切換英文、完成學習。
3. **專題測驗**：選五題；試用提示、填數值答案、重新整理恢復草稿、提交看解析。錯題同步到錯題簿，獨立客觀題同步掌握度。
4. **每日溫習**：今日／昨天／到期內容、摘要、回憶卡、小測、筆記、講解、專注計時及晚間反思。預設只挑每日預算內的一批內容。
5. **升學目標**：比較課程，設定主目標和最多兩個備選；查看實際 Best N 加權計算及升一級的 what-if。
6. **目標與時間**：填入學校預測／模擬等級、目標等級、每日分鐘及開始時間。
7. **溫習日曆**：預覽、套用兩週計劃；修改、拖動、鎖定、完成或跳過任務。超時／重疊會顯示原因。
8. **AI 學習室**：建立不同模式的持續對話，試用串流、停止、重新命名、保存重點及圖片／聲音附件。
9. **個人設定**：可在有內容的示範人物與空白新同學間切換；提供資料匯出、模擬慢速／錯誤網絡及來源入口。

## 真實互動與示範邊界

| 功能 | 實作狀態 |
|---|---|
| 科目、分卷和知識地圖 | 甲乙丙類目錄；中英數化詳細結構，代表性原創教材及題目，其餘標示籌備中 |
| 選擇／數值題 | 實際判分、草稿、計時、重交防重複、提示排除證據 |
| 掌握度 | 最近五道不同獨立題目的得分比；未評估和零分分開，少於三題提示證據不足 |
| 主觀題、AI、OCR、語音分析 | 保存真實輸入與附件，回覆／評語為預製示例，不給假 DSE 等級 |
| 聽力／錄音 | 原創合成 WAV、HTML 音訊播放器、MediaRecorder 真實錄音；沒有真實轉寫或口語評分 |
| 大學計分 | 可計算已結構化的 Best N 規則；未核對完整換算的結果標示示範，缺失權重不計算 |
| 策略與日曆 | 確定性的示範排序／排程，加權增益、最低要求和弱項參與排序；容量、衝突和保留任務是實際檢查，沒有聲稱全局最優 |
| 考試日期 | 2028 示例日期，絕非官方公布的考期 |
| 資源與合作 | 真實資源連結、瀏覽器收藏、當地點擊計數；虛構合作卡清楚標示，未接支付或商戶後台 |

每日複習預設佔時間預算 20%，最多 20 分鐘，已包括在日曆總時長中。自評熟悉度不會增加客觀掌握分數。短診斷只反映示例知識點，不由小測推斷整科 DSE 等級；升學計算採學生另行輸入的學校預測／模擬等級。

## 接口和後端替換

- [OpenAPI 3.1 合約](public/openapi.json)：32 個操作，含請求、回應與結構化錯誤。
- `src/api/client.ts`：唯一前端 API / SSE 客戶端。
- `src/api/mock.ts`：MSW handlers、狀態轉移及本地持久化。
- `src/types.ts`：共同領域型別。修改型別後執行 `node scripts/generate-openapi.mjs`。
- `.env.example`：接真實後端時設 `VITE_API_MODE=real` 及 `VITE_API_BASE_URL`；此模式不啟動 MSW，真實服務仍須另行實作。

記錄保存在 localStorage `hokse.study.v1`，未提交草稿另存 `hokse.quiz-draft.*`。附件 Blob 保存於 IndexedDB `hokse-media/files`，無遠端上傳。JSON 匯出不包含 Blob。重設會替換這個示範 app 的記錄，並清除本機附件及測驗草稿；不同瀏覽器或清除網站資料後無法共享／恢復。資料庫版本目前為 1，未實作跨版本遷移。

正式上線前須由後端實作帳戶／學生隔離、權限、資料保留與刪除、附件儲存、安全掃描、限流、AI 批改校準及題庫權限。mock 題目答案位於前端 bundle，不能用作正式保密測驗。`bootstrap` 是展示用整包資料接口，生產服務應改為認證及按學生範圍查詢。

## 檢查

```powershell
pnpm typecheck
pnpm test
pnpm build
pnpm preview
```

若本機 pnpm 執行器受限，可直接使用：

```powershell
node node_modules/typescript/bin/tsc -b
node node_modules/vitest/vitest.mjs run
node node_modules/vite/bin/vite.js build
```

來源、年份及數據缺口見 [docs/data-sources.md](docs/data-sources.md)。實際檢查範圍見 [docs/verification.md](docs/verification.md)。

下一階段的已確認決策、待決問題和後續功能備註見 [產品規劃](docs/product-plan.md)，學習 prompt 的採用與調整見 [導師邏輯](docs/tutor-logic.md)。這些文件是規劃紀錄，不代表功能已實現。

2026-10-31 三科自主輔導與P1已接通，入口 `/studio`；只有AI獨立測驗生成使用完整檢查／有限返工，聊天與導讀後練習以速度優先。範圍見 [P1實施清單](docs/p1-learning-platform-plan.md)，契約見 [AI輸出規範v2](docs/ai-output-contract.md)，本地檢查與邊界見 [P1驗證](docs/p1-verification.md)。後續已部署公網，實際版本與驗收見 [部署記錄](docs/deployment-verification.md)；真實模型品質及學生試用另行驗收。

首期範圍、後端接口遷移、初始規則及試用驗收，見 [已批准的實施方案](docs/pilot-implementation-plan.md)。本地代碼及檢查見本次驗證；3–5 人兩周試用須待實際內容、模型及部署條件完成後安排。

## 自動檢查與發布

目前單人開發，直接推送 main，不要求 PR 或人工批准。`.github/workflows/ci.yml` 在 main 提交、可選 PR 或手動執行時檢查密鑰、前後端測試、正式構建、臨時 PostgreSQL 和 CodeQL。所有 Action 固定為已核對的 commit；只用標準 Ubuntu runner，不上傳 `.data` 或使用真實 AI／雲端資料庫憑據。CodeQL 高／嚴重或 error 級發現會阻止發布。

Render 設為 **After CI Checks Pass**，不需要把 Render 或 AI Key 放到 Actions。失敗保留既有線上版本；同分支舊檢查會取消。純驗證文檔提交可用 `[skip render]` 省去重建；兩份直接在站內顯示的使用指南改動仍需發布。沒有另外的測試／穩定環境。

本機一次設定 `git config core.hooksPath .githooks`，提交前和推送前會檢查 Git 內容，避免 CI 在推送後才發現秘密。執行 `pnpm check:secrets`、`pnpm test:security` 可單獨檢查；掃描只報位置和規則，不打印密鑰。支援常見 token、私鑰、資料庫密碼及加密 key 格式；不能保證識別所有編碼和第三方格式。不要把真實值寫入 `.env.example` 或 `VITE_*`；實際私有設定留在被忽略的 `.data/`／`.env`，雲端 Key 留在後端設定。

首次 GitHub／Render 執行結果見 [CI 與自動發布驗證](docs/ci-verification.md)。

學生可在「套餐與帳單」分別設定測驗、普通對話及評估模型，亦可於 AI 學習室輸入列即時切換對話模型。管理端支援拉取任意合法前綴的模型並一鍵批量加入套餐開放列表、設為全站預設與復核模型，並設定上游異常自動重試次數（0–5，預設 3；輸出上限 60,000 token、單次逾時 4 分鐘）；界面採白名單提取真實型號名稱並顯示 credit，實際 ID 保留在技術日誌。接口、舊帳戶兼容與路由說明見 [試用維護手冊](docs/pilot-runbook.md#接自己的模型服務)。

升學資料使用 `npm run normalize:programmes` 從記錄快照產生目錄；`npm run crawl:programmes` 才會重新抓取來源。來源失敗時保留原快照及失敗清單，時間、缺失和異常不得補造。`npm run test:programmes` 檢查解析及快照契約。升學比較接口為 `/api/v1/programmes/compare`；參考計分／QS 方向提示不呼叫 AI。

v1.2 聊天支援 Markdown、表格、KaTeX 與受控圖形／隨堂題區塊，回覆後三個建議只填草稿，由學生發送。正文及建議共用普通對話模型的一次呼叫；本機 SVG 繪圖、答案折疊與下載無需 Python 或新服務。格式、限制及後續備註見 [聊天內容契約](docs/chat-content-contract.md)。

產品版本摘要見 [更新日誌 / Release notes](CHANGELOG.md)。學生指南保留站內可直接閱讀的中英文版本記錄；詳細驗證結果另載於各項驗證文件。


v1.3 聊天練習加入全站可配置的單輪復核，使用既有 API 程序及加密 JSON settings 保存工作租約和修訂，不新增服務或 DDL。普通講解先送出、題目在同樓層更新；一次操作只扣一次，失敗可手動重試一次。管理員在套餐模型規則指定 reviewModel。協議與恢復邊界見 [聊天復核契約](docs/chat-review-contract.md)。

v1.4 加入日曆直接拖動、觸屏長按及三秒撤銷提醒，側邊欄可收起為圖標並記住瀏覽器偏好，聊天輸入區精簡提示。日曆透過原有任務 PATCH 的 `moveFrom:{date,start,minutes}` 防止過期移動／撤銷，並沿用服務端衝突及容量檢查；無需新依賴、DDL 或 AI 呼叫。驗證範圍及裝置測試限制見 [v1.4 驗證紀錄](docs/v1.4-verification.md)。


v1.5 adds versioned David/Matt teaching methods and private PDF lessons. Install with the committed pnpm lockfile; PDFKit, svg-to-pdfkit, MathJax and the OFL Noto Sans TC font under `server/assets` are required at runtime. Keep that directory in the deployment image. No browser service or paid worker is needed. Lessons and private source use the existing external database; local skill clones are not shipped. The Tutor integration suite is included in `test:server` and `check:postgres`. See [Tutor plan](docs/tutor-teaching-methods-plan.md) and [verification](docs/tutor-verification.md).

## v1.6 targeted learning

Six quadratic skills share a private question/attempt registry across Tutor chats, PDFs and practice packs. Auto selection prefers verifiable original variants; independent AI fallback uses quiz validation. Review claims are once per attempt and platform-funded. No schema migration or new service is required. Run `pnpm test:server` (includes `server/practice.check.ts`), `pnpm test`, `pnpm build:pilot`, and `pnpm check:postgres` before publication. Keep hint/answer/repeat provenance and provisional-vs-formal distinctions intact. See [design](docs/v1.6-learning-loop-plan.md), [API contract](docs/v1.6-learning-contract.md), and [verification](docs/v1.6-verification.md).

## v1.8 同學討論區（Student Forum）

新增 `/forum` 與 `/forum/post/:postId` Reddit 式全科討論區：支援未登入訪客唯讀瀏覽公開貼文及服務端 OpenGraph 預覽、`members` 僅登入可見保護、獨立論壇暱稱與單貼重置匿名編號、摺疊蓋樓留言、單選投票，以及前端 Canvas 壓縮（≤ 200 KB）＋服務端魔術字節校驗與全站獨立 40 MiB `forum_images` 配額。討論區 100% 純真人、零 AI credit 消耗，不影響個人掌握證據；真實模式僅冪等建立 3 篇「學序官方」引導貼。資料庫遷移升至 `v3`、雲端備份升至 `hokse-cloud-v3`（向下兼容 `v1`/`v2` 還原），`pnpm test:server` 已包含 `server/forum.check.ts`。
