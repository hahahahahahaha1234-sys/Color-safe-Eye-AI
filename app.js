(function () {
  const $ = (id) => document.getElementById(id);
  let stream = null;
  let currentImageData = null;
  let currentSource = "";

  function setStatus(message) { $("analysis-status").textContent = message; }
  function showPreview(src) {
    $("image-preview").src = src;
    $("image-preview").hidden = false;
    $("camera-video").hidden = true;
    $("camera-placeholder").hidden = true;
    $("analyze-image").disabled = false;
  }
  function clearPreview() {
    currentImageData = null; currentSource = "";
    $("image-preview").hidden = true; $("image-preview").removeAttribute("src");
    $("camera-video").hidden = true; $("camera-placeholder").hidden = false;
    $("analyze-image").disabled = true;
    $("image-upload").value = "";
    setStatus("尚未選擇影像。");
  }
  async function stopCamera() {
    if (stream) stream.getTracks().forEach(track => track.stop());
    stream = null;
    $("camera-video").srcObject = null;
    $("start-camera").disabled = false;
    $("take-photo").disabled = true;
    $("stop-camera").disabled = true;
  }
  async function startCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setStatus("此瀏覽器或連線環境無法使用相機。請改用照片上傳，或使用 HTTPS 網址。"); return;
    }
    try {
      await stopCamera();
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" }, audio: false });
      $("camera-video").srcObject = stream;
      $("camera-video").hidden = false;
      $("image-preview").hidden = true;
      $("camera-placeholder").hidden = true;
      $("start-camera").disabled = true;
      $("take-photo").disabled = false;
      $("stop-camera").disabled = false;
      setStatus("相機已啟用。請平視鏡頭並確認眼睛與校色貼紙清楚入鏡。");
    } catch (error) {
      setStatus("無法開啟相機：" + (error.message || "請確認瀏覽器相機權限。"));
    }
  }
  async function takePhoto() {
    const video = $("camera-video");
    if (!video.videoWidth) { setStatus("相機畫面尚未準備完成，請稍候。"); return; }
    const canvas = $("capture-canvas");
    canvas.width = video.videoWidth; canvas.height = video.videoHeight;
    canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
    currentImageData = canvas.toDataURL("image/jpeg", .88);
    currentSource = "相機拍攝";
    showPreview(currentImageData);
    await stopCamera();
    setStatus("照片已擷取。按下「檢查影像並建立紀錄」可保存本機影像。");
  }
  async function handleUpload(file) {
    if (!file) return;
    if (!["image/jpeg","image/png","image/webp"].includes(file.type)) { setStatus("檔案格式不支援，請選擇 JPG、PNG 或 WEBP。"); return; }
    if (file.size > 8 * 1024 * 1024) { setStatus("圖片超過 8 MB，請縮小後再上傳。"); return; }
    try {
      currentImageData = await ColorSafeAnalysis.fileToDataURL(file);
      currentSource = file.name;
      showPreview(currentImageData);
      setStatus("圖片已載入。請確認影像品質，再建立本機紀錄。");
    } catch (e) { setStatus("讀取圖片失敗，請重新選擇。"); }
  }

  function updateReport(record) {
    $("report-time").textContent = new Date(record.createdAt).toLocaleString("zh-TW");
    $("quality-status").textContent = record.quality;
    $("calibration-status").textContent = record.calibration;
    $("eye-location").textContent = "尚未取得有效定位";
    $("image-clarity").textContent = "尚未完成自動判定";
    $("sticker-status").textContent = "未確認";
    $("capture-condition").textContent = "未取得";
    ["sclera-yellow","sclera-red","pupil-brightness","iris-color"].forEach(id => $(id).textContent = "尚未取得有效量測值");
    $("side-comparison").textContent = "尚未取得左右眼有效 ROI 數據。請勿以示意值代替實際量測值。";
  }

  async function saveAnalysis() {
    if (!currentImageData) return;
    try {
      const record = await ColorSafeAnalysis.createRecord(currentImageData, currentSource);
      const id = await ColorSafeStorage.addRecord(record);
      record.id = id;
      updateReport(record);
      await renderHistory();
      setStatus("已建立本機影像紀錄。注意：目前尚未執行經驗證的眼部 ROI 量測，因此報告不會顯示虛構數值。");
      location.hash = "#report";
    } catch (e) {
      setStatus("無法保存紀錄：" + (e.message || "請檢查瀏覽器儲存空間設定。"));
    }
  }

  async function renderHistory() {
    const host = $("history-list");
    try {
      const records = await ColorSafeStorage.getRecords();
      if (!records.length) { host.innerHTML = '<p class="empty-state">目前尚無影像紀錄。</p>'; return; }
      host.innerHTML = "";
      records.forEach(record => {
        const card = document.createElement("article");
        card.className = "history-item";
        const img = document.createElement("img");
        img.src = record.imageData; img.alt = "歷史眼部影像";
        const title = document.createElement("h3");
        title.textContent = new Date(record.createdAt).toLocaleString("zh-TW");
        const p = document.createElement("p");
        p.textContent = `${record.sourceName}｜${record.calibration}`;
        const del = document.createElement("button");
        del.className = "btn btn-light"; del.textContent = "刪除此紀錄";
        del.addEventListener("click", async () => {
          if (confirm("確定刪除此筆本機影像紀錄？")) {
            await ColorSafeStorage.deleteRecord(record.id);
            renderHistory();
          }
        });
        card.append(img,title,p,del); host.append(card);
      });
    } catch (e) {
      host.innerHTML = '<p class="empty-state">無法讀取本機紀錄。請確認瀏覽器支援 IndexedDB。</p>';
    }
  }

  function setupConsent() {
    const screen = $("consent-screen");
    const accepted = sessionStorage.getItem("colorsafe-consent-v1") === "yes";
    if (accepted) screen.classList.add("is-hidden");
    $("consent-check").addEventListener("change", e => $("enter-site").disabled = !e.target.checked);
    $("enter-site").addEventListener("click", () => {
      if (!$("consent-check").checked) return;
      sessionStorage.setItem("colorsafe-consent-v1","yes");
      screen.classList.add("is-hidden");
    });
  }

  function setupNavigation() {
    const nav = $("main-nav"), toggle = $("menu-toggle");
    toggle.addEventListener("click", () => {
      const open = nav.classList.toggle("open");
      toggle.setAttribute("aria-expanded", String(open));
    });
    document.querySelectorAll(".nav-link").forEach(link => link.addEventListener("click", () => {
      document.querySelectorAll(".nav-link").forEach(a => a.classList.remove("active"));
      link.classList.add("active"); nav.classList.remove("open"); toggle.setAttribute("aria-expanded","false");
    }));
  }

  function setupPrivacyDialog() {
    const dialog = $("privacy-dialog");
    $("show-privacy").addEventListener("click", e => { e.preventDefault(); dialog.showModal(); });
    $("close-privacy").addEventListener("click", () => dialog.close());
    $("close-privacy-bottom").addEventListener("click", () => dialog.close());
  }

  document.addEventListener("DOMContentLoaded", () => {
    setupConsent(); setupNavigation(); setupPrivacyDialog();
    $("start-camera").addEventListener("click", startCamera);
    $("take-photo").addEventListener("click", takePhoto);
    $("stop-camera").addEventListener("click", stopCamera);
    $("image-upload").addEventListener("change", e => handleUpload(e.target.files[0]));
    $("analyze-image").addEventListener("click", saveAnalysis);
    $("clear-image").addEventListener("click", clearPreview);
    $("refresh-history").addEventListener("click", renderHistory);
    $("delete-all-history").addEventListener("click", async () => {
      if (confirm("確定清除所有保存在此瀏覽器的影像紀錄？此動作無法復原。")) {
        await ColorSafeStorage.clearRecords(); renderHistory();
      }
    });
    renderHistory();
  });
})();
