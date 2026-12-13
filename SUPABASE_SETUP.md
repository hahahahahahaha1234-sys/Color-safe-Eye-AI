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
