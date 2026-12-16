# ColorSafe EYE-AI：Supabase 帳號與雲端紀錄設定

目前前端已加入登入、註冊、登出及帳號專屬歷史紀錄程式。要正式啟用，還需要建立自己的 Supabase 專案並完成以下設定。未完成設定前，登入與雲端儲存不會運作。

## 1. 建立 Supabase 專案
1. 前往 https://supabase.com/ 建立專案。
2. 在 Project Settings > API 找到 Project URL 與 anon / publishable key。
3. 開啟 GitHub Repository 的 `supabase-config.js`，填入：
   - `COLORSAFE_SUPABASE_URL`
   - `COLORSAFE_SUPABASE_ANON_KEY`
4. 只能使用 anon / publishable key。絕對不可將 service_role key、資料庫密碼或私密金鑰放進前端。

## 2. 建立資料表與權限
1. 開啟 Supabase SQL Editor。
2. 將 Repository 中的 `supabase-setup.sql` 全文貼上並執行。
3. 確認 `eye_records` 已啟用 Row Level Security (RLS)。
4. RLS 政策限制使用者只能讀取、新增與刪除自己的紀錄。

## 3. 建立私人圖片儲存空間
1. 開啟 Storage，建立 bucket：`eye-images`。
2. 設定為 **Private**，不要設成 Public。
3. 再執行 SQL 檔案中 storage.objects 的三條政策。
4. 每張圖片會存放在使用者 UUID 專屬資料夾，瀏覽時由前端取得短效 signed URL。

## 4. 啟用電子郵件驗證
在 Authentication > Providers > Email 確認 Email provider 已啟用。依照專案需求設定 Email confirmation 與 Site URL / Redirect URLs。

## 密碼與隱私
- 網站不會自行儲存明文密碼，也不會自行做前端密碼雜湊。
- 密碼交由 Supabase Auth 管理，Supabase 負責密碼雜湊與驗證。
- 不要將 service_role key 放入 GitHub 或瀏覽器。
- 每位登入者的資料透過 RLS 隔離；圖片放在 Private Storage。
- 這是學生研究原型，正式公開前仍需進行資安測試、備份與隱私政策檢查。

## 5. 地圖
健康資訊頁的 Google Maps 按鈕會先以「眼科診所」開啟 Google Maps；若使用者允許分享位置，會再以目前座標作為地圖中心。拒絕位置權限時，仍可在 Google Maps 手動搜尋。

## 6. 醫師連結（選用）

1. 先跑原有 supabase-setup.sql，再由專案管理員在 SQL Editor 執行 care-sharing.sql。先在測試環境檢查既有 RLS 政策。已有舊版授權的專案也需重跑新版 care-sharing.sql。它會保留既有連結，將醫療端查詢改為 care_open，並新增 care_events 歷程。未更新前，新網頁暫停新增授權與醫療端讀取，已有的舊版資料庫政策仍有效。沒有套用時仍可使用同一台手機的「給醫師看我的紀錄」。
2. 醫師以一般帳號註冊並完成信箱驗證。管理員另行核實醫師身分與機構後，才可將 Auth UUID 與可核對的醫師及機構名稱加入 care_clinicians。例如在 SQL Editor 中替換以下兩個值後執行。一般使用者無法自行授予權限。

       insert into public.care_clinicians(id,label) values ('醫師的 Auth UUID','醫療機構及姓名');

3. 醫師在專業版出示邀請 QR Code 或邀請碼。家屬先確認已取得本人同意，登入保存照片的帳號，選對成員，再到「給醫師看我的紀錄」核對醫師名稱、帳號前八碼、日期和期限。家庭暱稱是同一帳號下的分類，請勿重複使用同一暱稱代表不同的人。訪客紀錄不會自動上傳。
4. 期限可選 15 分鐘、7 天、14 天、21 天、28 天。預設只包含已建立的紀錄。若另行同意分享新增紀錄，仍受所選結束日與授權期限限制。日期使用建立時間，非照片 EXIF。多筆授權的範圍會聯集，需逐筆取消。醫師按更新授權清單後點選患者。關閉醫師資格可刪除 care_clinicians 對應列，相關授權會一併刪除。
5. 已下載或列印的副本無法遠端撤回。網頁給醫師的圖片網址預設 60 秒，已取得的連結可使用至過期。請在正式使用前驗證 Storage、資料留存與身分管理流程。只用合成資料展示本原型。

6. 家庭版進入「給醫師看我的紀錄」，點「更新授權與歷程」可查該成員最近 50 筆事件。歷程自資料庫更新後開始，記錄授權、醫療端取得紀錄及撤銷。讀取事件表示伺服器提供的紀錄集合，無法確認醫師逐張看過或下載照片。歷程含成員暱稱、醫療人員識別、紀錄 ID 與時間。撤銷或刪除照片不會刪除歷程，刪除資料擁有者帳號才會連帶刪除歷程。請先確認留存需求。
7. 「歷史紀錄」可開啟個人影像趨勢。依成員、建立日期篩選，只計入通過品質檢查且眼白 a*、b* 皆有有效數值的紀錄。裝置為瀏覽器推估的平台、鏡頭方向及解析度，不儲存硬體識別碼。亮度來自眼部裁切圖，並非實測照度。匯入照片無法推定來源裝置。

## 7. 測試

在專案根目錄執行。Python 需 Playwright 及 Chromium（可用 CHROMIUM 環境變數指定執行檔）。註冊測試用 SUPABASE_JS 指定本機 Supabase JS v2 UMD 檔案，攔截註冊請求，不建立帳號。資料庫測試使用 npm 套件 @electric-sql/pglite 0.3.14，在記憶體內模擬 auth 與 storage。

    python tests/flow.py
    python tests/sharing_ui.py
    python tests/cloud_history.py
    SUPABASE_JS=/path/to/supabase.js python tests/signup.py
    node tests/sharing.mjs

## 8. Google 登入

在 [Google Auth Platform](https://console.cloud.google.com/auth/clients) 建立網頁應用程式 OAuth 用戶端。將網站來源加入 Authorized JavaScript origins，將 Supabase 的 Google 設定頁面提供的回呼網址加入 Authorized redirect URIs。回呼網址格式為 https://<project-ref>.supabase.co/auth/v1/callback 。

在 Supabase 的 Authentication → Sign In / Providers → Google 啟用登入，填入 Client ID 與 Client Secret 並儲存。密鑰僅填在 Supabase 後台。到 URL Configuration 設定 Site URL，並將網站的完整登入返回網址（含路徑）加入 Redirect URLs。若 OAuth 應用程式仍在測試模式，請確認測試帳號已加入。

網站會在每次按 Google 登入時檢查公開設定。未啟用或網路錯誤時會留在原頁，仍可使用電子郵件。啟用後不必再改程式。請在測試帳號完成一次登入、返回網站、登出。
