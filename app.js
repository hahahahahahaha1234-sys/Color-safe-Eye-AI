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
    const nav = $("main-nav"), toggle = $("menu-toggle"), main = $("main");
    const pages = {
      home: ["home", "why"],
      guide: ["how-it-works"],
      analysis: ["analysis"],
      report: ["report"],
      history: ["history"],
      health: ["health"],
      research: ["research", "scenarios", "future", "competition", "swot"],
      about: ["about", "references"]
    };
    const labels = {
      home: "首頁", guide: "使用說明", analysis: "影像紀錄", report: "分析報告",
      history: "歷史紀錄", health: "健康資訊", research: "研究專題", about: "關於我們"
    };
    Object.entries(pages).forEach(([key, ids]) => {
      const panel = document.createElement("div");
      panel.className = "tab-page";
      panel.id = "page-" + key;
      panel.dataset.page = key;
      panel.setAttribute("aria-label", labels[key]);
      const first = document.getElementById(ids[0]);
      if (!first) return;
      main.insertBefore(panel, first);
      ids.forEach(id => {
        const section = document.getElementById(id);
        if (section) panel.appendChild(section);
      });
      if (key === "home") {
        const strip = main.querySelector(".intro-strip");
        if (strip) panel.insertBefore(strip, panel.querySelector("#why"));
      }
    });

    function activatePage(key, updateHash = true) {
      if (!pages[key]) key = "home";
      document.querySelectorAll(".tab-page").forEach(panel => {
        panel.hidden = panel.dataset.page !== key;
      });
      document.querySelectorAll(".nav-link").forEach(link => {
        const active = link.dataset.page === key;
        link.classList.toggle("active", active);
        if (active) link.setAttribute("aria-current", "page");
        else link.removeAttribute("aria-current");
      });
      nav.classList.remove("open");
      toggle.setAttribute("aria-expanded", "false");
      if (updateHash) history.replaceState(null, "", "#page-" + key);
      window.scrollTo({ top: 0, behavior: "auto" });
    }

    toggle.addEventListener("click", () => {
      const open = nav.classList.toggle("open");
      toggle.setAttribute("aria-expanded", String(open));
    });
    nav.querySelectorAll(".nav-link").forEach(link => link.addEventListener("click", event => {
      event.preventDefault();
      activatePage(link.dataset.page);
    }));
    document.addEventListener("click", event => {
      const link = event.target.closest('a[href^="#"]');
      if (!link || link.dataset.page) return;
      const id = decodeURIComponent(link.getAttribute("href").slice(1));
      const target = document.getElementById(id);
      if (!target) return;
      const panel = target.closest(".tab-page");
      if (panel) {
        event.preventDefault();
        activatePage(panel.dataset.page);
        requestAnimationFrame(() => target.scrollIntoView({ behavior: "smooth", block: "start" }));
      }
    });
    const initialHash = decodeURIComponent(location.hash.replace(/^#/, ""));
    const initialTarget = document.getElementById(initialHash);
    const initialPanel = initialTarget?.closest(".tab-page");
    activatePage(initialPanel?.dataset.page || initialHash.replace(/^page-/, "") || "home", false);
    window.addEventListener("hashchange", () => {
      const hash = decodeURIComponent(location.hash.replace(/^#/, ""));
      const target = document.getElementById(hash);
      const panel = target?.closest(".tab-page");
      const pageKey = panel?.dataset.page || hash.replace(/^page-/, "");
      if (pages[pageKey]) activatePage(pageKey, false);
    });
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
