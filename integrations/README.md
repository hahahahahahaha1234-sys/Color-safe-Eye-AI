# ColorSafe 外部參考資料

「資料庫比對」分頁只在使用者勾選同意並按下開始後讀取已設定來源的統計 JSON。分析照片、原圖、病史、帳號及量測值不會隨比對請求傳送。每次比對只發出固定網址的 GET 請求，外部網站仍能看到一般的網路連線資訊。既有使用者雲端紀錄另由 Supabase 處理。

## 資料來源和啟用方式

| 來源 | 取得方式 | 可比較項目 |
| --- | --- | --- |
| [EyeHealer](https://academic.oup.com/pcm/article/4/2/85/6255429) | 經 Data Access Committee 審核後使用核准匯出檔 | 亮度、極端曝光。只有另備可靠的鞏膜遮罩時才計算眼白色彩 |
| [SBVPI](https://sclera.fri.uni-lj.si/datasets.html) | 依網站說明簽署及提交申請，依約使用 | 亮度、極端曝光、可選鞏膜 a* 與 b* |
| [Eye Conjunctiva Segmentation](https://data.mendeley.com/datasets/yxwjgcndg2/1) | Rahman 等，2023，Mendeley Data V1，DOI 10.17632/yxwjgcndg2.1，CC BY 4.0 | 僅比較原始照片亮度及極端曝光，下眼瞼結膜不當作鞏膜 |

從專案根目錄執行。原始檔和限制使用的輸出請保留在獲准的環境，勿放在公開 GitHub 儲存庫或網站目錄。Python 3.10 以上。

```sh
python -m pip install -r integrations/requirements.txt
python integrations/build_reference.py conjunctiva --output ../summary
```

第一種下載路徑會向 Mendeley 查詢指定版本及 Images ZIP。若遇到 403、登入要求、檔案格式不同或 API 變更，從上方官方頁面下載並解壓縮，改以以下指令指定只含原始 RGB 照片的資料夾。不要混入標註圖。

```sh
python integrations/build_reference.py conjunctiva --images ../data/Images --output ../summary
```

EyeHealer 與 SBVPI 沒有預設公開推論網址。取得授權後依實際檔案整理為原色 sRGB 相片目錄或 ZIP，版本名稱請使用提供者版本或核准批次代號。

```sh
python integrations/build_reference.py eyehealer --version "$EYEHEALER_VERSION" --images ../data/eyehealer/photos --output ../summary
python integrations/build_reference.py sbvpi --version "$SBVPI_VERSION" --images ../data/sbvpi/photos --sclera-masks ../data/sbvpi/sclera --output ../summary
```

選用的鞏膜遮罩需對應照片的相對路徑及檔名，副檔名換成 .png。遮罩需與套用 EXIF 方向後的原圖尺寸、方向一致，白色 255 表示鞏膜，黑色 0 表示其他區域。不可使用病灶、虹膜或其他組織遮罩。缺少遮罩的照片只參與曝光及亮度統計。

## 接到網站

1. 先確認該資料授權涵蓋預計提供統計的使用範圍。產物只含統計、版本與張數。檢查結果後才放到核准的服務。若授權限制外部使用，請保持該來源關閉。
2. 在 reference-config.js 填入各來源的 HTTPS JSON 網址。可用外部 API、n8n GET Webhook 或靜態 JSON。結膜資料預設網址為網站下的 references/conjunctiva.json，可改為獨立網域。未取得授權的兩項維持 null。請勿將原始資料、密碼、API 金鑰或帶有憑證的網址放入前端。
3. 回應需為 application/json，跨來源時需允許網站來源的 CORS GET。請勿要求瀏覽器使用供應商金鑰，供應商認證應由後端處理。僅提供可讓網站訪客讀取的彙總資料。前端不帶 Cookie，拒絕重新導向及超過 64 KiB 的回應。
4. 從導覽列或個人報告前往「資料庫比對」，選取紀錄、勾選隱私聲明並按「開始比對」。折線圖依時間順序等距排列，取同一成員截至該筆的最近七筆紀錄中有效的各項數值，單筆只畫點。切換紀錄、離開或取消同意即清除結果並中止未完成的請求。比對不改寫原始報告。舊紀錄若無結構化亮度或曝光值，該項會略過。手動裁切不參加比對。

## 回應契約

- schema 固定為 colorsafe-reference/1，source 為 eyehealer、sbvpi 或 conjunctiva，version 為非空字串。結膜版號固定為 yxwjgcndg2.1。count 為來源影像張數。
- metrics 下每個項目含 n、q25、median、q75。n 是該項有效照片數。各照片先計算一次，再彙整分位數，不按像素數加權。
- brightness 為原色 RGB 三通道平均值的全圖平均，clipped 為通道平均低於 10 或高於 245 的百分比（0 至 100）。與網站相同，略過寬度為一個像素的邊框。拍攝距離和取景不同會影響結果。
- aStar、bStar 只在 colorRegion 為 sclera-srgb-d65 時才可比對。每張參考影像以鞏膜遮罩內通過色彩篩選的至少 80 點計算中位數。使用者端需雙眼有效且原始品質通過。顯示值為兩眼彙總，與單眼參考的採樣方式可能不同。
- 差值為本次值減去參考中位數。資料集的分位數僅供影像條件研究，不能解讀為正常範圍、疾病機率或臨床分級。

離線驗證指令為 node tests/references.cjs 及 python tests/reference_builder.py。測試資料僅在測試中產生。
