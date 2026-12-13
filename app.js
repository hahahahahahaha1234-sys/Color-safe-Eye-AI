(function () {
  const $ = (id) => document.getElementById(id);
  let stream = null;
  let currentImageData = null;
  let currentSource = "";
  let faceMesh = null;
  let trackingFrame = null;
  let lastFrameTime = -1;
  let currentUser = null;

  function setStatus(message) { $("analysis-status").textContent = message; }
  function showPreview(src) {
    $("image-preview").src = src;
    $("image-preview").hidden = false;
    $("camera-video").hidden = true;
    clearEyeOverlay();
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
  function clearEyeOverlay() {
    const canvas = $("eye-overlay");
    if (canvas) {
      const ctx = canvas.getContext("2d");
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      canvas.hidden = true;
    }
    const badge = $("eye-tracking-status");
    if (badge) badge.hidden = true;
  }

  function drawEyeLandmarks(results) {
    const video = $("camera-video");
    const canvas = $("eye-overlay");
    const badge = $("eye-tracking-status");
    if (!canvas || !video.videoWidth || !video.videoHeight) return;
    const rect = document.querySelector(".camera-frame").getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width * devicePixelRatio));
    const height = Math.max(1, Math.round(rect.height * devicePixelRatio));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, width, height);
    canvas.hidden = false;
    badge.hidden = false;
    const faces = results.multiFaceLandmarks || [];
    if (!faces.length) {
      badge.textContent = "尚未定位眼睛｜請正面面向鏡頭";
      return;
    }
    const points = faces[0];
    const scaleX = width, scaleY = height;
    const eyeContours = [
      [33,160,158,157,173,133,155,154,153,145,144,163,7],
      [362,385,387,386,398,263,382,381,380,374,373,390,249]
    ];
    ctx.lineWidth = Math.max(2, 2.2 * devicePixelRatio);
    ctx.strokeStyle = "#36d6b0";
    ctx.fillStyle = "rgba(54,214,176,.10)";
    eyeContours.forEach(indices => {
      ctx.beginPath();
      indices.forEach((index, i) => {
        const p = points[index];
        if (!p) return;
        const x = p.x * scaleX, y = p.y * scaleY;
        if (i === 0) ctx.moveTo(x,y); else ctx.lineTo(x,y);
      });
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    });
    [468,473].forEach(index => {
      const p = points[index];
      if (!p) return;
      ctx.beginPath();
      ctx.arc(p.x * scaleX, p.y * scaleY, 5 * devicePixelRatio, 0, Math.PI * 2);
      ctx.fillStyle = "#ffca55";
      ctx.fill();
      ctx.lineWidth = 2 * devicePixelRatio;
      ctx.strokeStyle = "#173b5e";
      ctx.stroke();
    });
    badge.textContent = "眼部輪廓已定位";
  }

  async function ensureFaceMesh() {
    if (faceMesh) return faceMesh;
    if (typeof window.FaceMesh !== "function") throw new Error("眼部定位模型尚未載入，請確認網路連線後重新整理");
    faceMesh = new window.FaceMesh({ locateFile: file => "https://cdn.jsdelivr.net/npm/@mediapipe/face_mesh/" + file });
    faceMesh.setOptions({
      maxNumFaces: 1,
      refineLandmarks: true,
      minDetectionConfidence: 0.55,
      minTrackingConfidence: 0.55
    });
    faceMesh.onResults(drawEyeLandmarks);
    return faceMesh;
  }

  function runEyeTracking() {
    const video = $("camera-video");
    const tick = async () => {
      if (!stream || video.paused || video.ended) return;
      if (video.readyState >= 2 && video.currentTime !== lastFrameTime) {
        lastFrameTime = video.currentTime;
        try {
          const model = await ensureFaceMesh();
          await model.send({ image: video });
        } catch (error) {
          const badge = $("eye-tracking-status");
          badge.hidden = false;
          badge.textContent = "眼部定位未啟用｜" + (error.message || "模型載入失敗");
        }
      }
      if (stream) trackingFrame = requestAnimationFrame(tick);
    };
    if (trackingFrame) cancelAnimationFrame(trackingFrame);
    trackingFrame = requestAnimationFrame(tick);
  }

  async function stopCamera() {
    if (trackingFrame) cancelAnimationFrame(trackingFrame);
    trackingFrame = null;
    if (stream) stream.getTracks().forEach(track => track.stop());
    stream = null;
    $("camera-video").pause();
    $("camera-video").srcObject = null;
    clearEyeOverlay();
    $("start-camera").disabled = !checkTriage();
    $("take-photo").disabled = true;
    $("stop-camera").disabled = true;
  }
  async function startCamera() {
    if (!checkTriage()) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setStatus("此瀏覽器或連線環境無法使用相機。請改用照片上傳，或使用 HTTPS 網址。"); return;
    }
    try {
      await stopCamera();
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: "user" }, width: { ideal: 1280 }, height: { ideal: 960 } }
      });
      if (!checkTriage()) { await stopCamera(); return; }
      const video = $("camera-video");
      video.srcObject = stream;
      video.hidden = false;
      $("image-preview").hidden = true;
      $("camera-placeholder").hidden = true;
      $("start-camera").disabled = true;
      $("take-photo").disabled = false;
      $("stop-camera").disabled = false;
      await video.play();
      setStatus("相機已啟用。請正面面向鏡頭，系統會嘗試即時標示雙眼輪廓與虹膜位置。");
      runEyeTracking();
    } catch (error) {
      await stopCamera();
      setStatus("無法開啟相機：" + (error.message || "請確認瀏覽器相機權限，並使用 HTTPS 網址。"));
    }
  }
    async function takePhoto() {
    if (!checkTriage()) return;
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
    if (!checkTriage()) { $("image-upload").value = ""; return; }
    if (!file) return;
    if (!["image/jpeg","image/png","image/webp"].includes(file.type)) { setStatus("檔案格式不支援，請選擇 JPG、PNG 或 WEBP。"); return; }
    if (file.size > 8 * 1024 * 1024) { setStatus("圖片超過 8 MB，請縮小後再上傳。"); return; }
    try {
      const data = await ColorSafeAnalysis.fileToDataURL(file);
      if (!checkTriage()) return;
      currentImageData = data;
      currentSource = file.name;
      showPreview(currentImageData);
      setStatus("圖片已載入。請確認影像品質，再建立本機紀錄。");
    } catch (e) { setStatus("讀取圖片失敗，請重新選擇。"); }
  }

  function updateReport(record) {
    const m=record.measurements||{};
    const fmt=v=>Number.isFinite(v)?v.toFixed(2):"無有效數值";
    $("report-time").textContent=new Date(record.createdAt).toLocaleString("zh-TW");
    $("quality-status").textContent=record.quality;
    $("calibration-status").textContent=record.calibration;
    $("eye-location").textContent=record.located?"雙眼定位完成":"定位失敗";
    $("image-clarity").textContent=record.quality;
    $("sticker-status").textContent=record.calibration;
    $("capture-condition").textContent=record.captureConditions;
    $("sclera-yellow").textContent=fmt(m.scleraYellow);
    $("sclera-red").textContent=fmt(m.scleraRed);
    $("pupil-brightness").textContent=fmt(m.pupilBrightness);
    $("iris-color").textContent=fmt(m.periIrisColor);
    $("side-comparison").textContent=["leftEye","rightEye"].map((k,i)=>(i?"右眼":"左眼")+"：a* "+fmt(m[k]?.reliable?m[k].aStar:null)+"；b* "+fmt(m[k]?.reliable?m[k].bStar:null)).join("｜");
    let panel=$("local-screening");
    if(!panel){panel=document.createElement("div");panel.id="local-screening";panel.className="panel";$("report").append(panel);}
    panel.replaceChildren();
    const heading=document.createElement("h3");heading.textContent=record.risk||"無法判讀";panel.append(heading);
    if(record.imageData){const img=document.createElement("img");img.src=record.imageData;img.alt="本次眼部分析區域";img.style.maxWidth="100%";panel.append(img);}
    for(const [name,value] of Object.entries(record.screening||{})){const p=document.createElement("p");p.textContent=name+"："+value;panel.append(p);}
    const note=document.createElement("p");note.textContent="實驗性影像特徵，非醫療診斷。若有眼痛、突然視力下降或眼部外傷，請儘速就醫；眼白明顯發黃亦應就醫評估。";panel.append(note);
  }

  async function saveAnalysis() {
    if (!checkTriage() || !currentImageData) return;
    const button=$("analyze-image");button.disabled=true;
    const image=currentImageData;
    try {
      setStatus("正在本機分析眼部影像，請稍候。");
      const record=await ColorSafeAnalysis.createRecord(image,currentSource);
      if(!checkTriage()||image!==currentImageData)return;
      updateReport(record);
      location.hash="#report";
      setStatus("本機分析完成，未上傳照片。");
    } catch(e){setStatus("分析失敗："+(e.message||"請重新拍攝"));}
    finally{button.disabled=!currentImageData||!checkTriage();}
  }

  async function renderHistory() {
    const host = $("history-list");
    try {
      if (!currentUser) { host.innerHTML = '<p class="empty-state">請先登入帳號，才能查看此帳號的雲端歷史紀錄。</p>'; return; }
      const records = await ColorSafeStorage.getRecords();
      if (!records.length) { host.innerHTML = '<p class="empty-state">目前尚無影像紀錄。</p>'; return; }
      host.innerHTML = "";
      records.forEach(record => {
        const card = document.createElement("article");
        card.className = "history-item";
        const img = document.createElement("img");
        img.src = record.imageUrl || record.imageData; img.alt = "歷史眼部影像";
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

  function setupAccount() {
    const form = $("auth-form");
    const status = $("auth-status");
    const signOut = $("auth-sign-out");
    const signIn = $("auth-sign-in");
    const signUp = $("auth-sign-up");
    function setAccount(user) {
      currentUser = user;
      if (user) {
        status.textContent = "已登入：" + user.email + "。歷史紀錄將儲存在此帳號。";
        signIn.hidden = true; signUp.hidden = true; signOut.hidden = false;
        $("auth-password").value = "";
      } else {
        status.textContent = ColorSafeStorage.isConfigured()
          ? "尚未登入。登入後可同步此帳號的私人影像紀錄。"
          : "尚未設定雲端帳號服務。請先依照專案中的 SUPABASE_SETUP.md 完成設定。";
        signIn.hidden = false; signUp.hidden = false; signOut.hidden = true;
      }
      renderHistory();
    }
    if (!ColorSafeStorage.isConfigured()) {
      setAccount(null);
      form.addEventListener("submit", e => { e.preventDefault(); status.textContent = "請先完成 Supabase 設定，才能啟用登入。"; });
      signUp.addEventListener("click", () => { status.textContent = "請先完成 Supabase 設定，才能建立帳號。"; });
      return;
    }
    ColorSafeStorage.onAuthStateChange((event,user) => setAccount(user)).catch(error => {
      status.textContent = "帳號服務連線失敗：" + error.message;
    });
    form.addEventListener("submit", async e => {
      e.preventDefault();
      try {
        await ColorSafeStorage.signIn($("auth-email").value.trim(), $("auth-password").value);
        status.textContent = "登入成功。";
      } catch(error) { status.textContent = "登入失敗：" + error.message; }
    });
    signUp.addEventListener("click", async () => {
      if (!form.reportValidity()) return;
      try {
        const result = await ColorSafeStorage.signUp($("auth-email").value.trim(), $("auth-password").value);
        status.textContent = result.session ? "帳號建立成功並已登入。" : "註冊資料已送出，請查看電子郵件完成驗證。";
      } catch(error) { status.textContent = "註冊失敗：" + error.message; }
    });
    signOut.addEventListener("click", async () => {
      try { await ColorSafeStorage.signOut(); setAccount(null); status.textContent = "已登出。"; }
      catch(error) { status.textContent = "登出失敗：" + error.message; }
    });
  }

  const triageQuestions = [
    ["最近三個月內是否曾有眼部受傷或接受眼部手術？","請停止拍攝並尋求眼科醫師評估。"],
    ["目前是否配戴隱形眼鏡？","請摘除隱形眼鏡後再測。"],
    ["最近30分鐘內是否使用過眼藥水？","請於最後一次點藥後至少等待30分鐘再測，勿自行停用處方藥。"]
  ];
  let triageConfirmed = false;
  function checkTriage(requireConfirmation = true) {
    const answers = triageQuestions.map((_, i) => document.querySelector('input[name="triage-'+i+'"]:checked')?.value);
    const blocked = answers.findIndex(v => v === "yes");
    const message = blocked >= 0 ? triageQuestions[blocked][1] : answers.every(v => v === "no") ? (requireConfirmation && !triageConfirmed ? "請按確認並開始檢測。" : "") : "請先回答全部三個診前預檢問題。";
    $("triage-status").textContent = message || "預檢完成，可拍照或上傳。";
    return !message;
  }
  function setupTriage() {
    const form = document.createElement("form");
    form.className = "panel";
    form.id = "triage-form";
    form.innerHTML = '<h3>三秒診前預檢</h3><p>請依目前狀況回答全部三題。</p>' + triageQuestions.map(([q],i) => '<fieldset style="margin:12px 0;padding:12px;border:1px solid #aaa;border-radius:8px"><legend>'+(i+1)+'. '+q+'</legend><label><input required type="radio" name="triage-'+i+'" value="yes"> 是</label>　<label><input required type="radio" name="triage-'+i+'" value="no"> 否</label></fieldset>').join("") + '<button type="submit" class="btn btn-primary">確認並開始檢測</button><p id="triage-status" role="status"></p><a href="#health">就醫資訊與附近診所</a>';
    document.querySelector(".camera-frame").before(form);
    function lock() {
      triageConfirmed = false;
      stopCamera();
      clearPreview();
      $("start-camera").disabled = true;
      $("image-upload").disabled = true;
      checkTriage();
    }
    form.addEventListener("change", lock);
    form.addEventListener("submit", event => {
      event.preventDefault();
      triageConfirmed = checkTriage(false);
      $("start-camera").disabled = !triageConfirmed || !!stream;
      $("image-upload").disabled = !triageConfirmed;
      checkTriage();
    });
    lock();
  }

  function setupFeedback() {
    const form = $("feedback-form");
    if (!form) return;
    form.addEventListener("submit", event => {
      event.preventDefault();
      const data = Object.fromEntries(new FormData(form));
      const status = $("feedback-status");
      try {
        const key = "colorsafe-feedback-v1";
        const records = JSON.parse(localStorage.getItem(key) || "[]");
        records.push({...data, createdAt: new Date().toISOString()});
        localStorage.setItem(key, JSON.stringify(records));
        form.reset();
        status.textContent = "謝謝您的回饋！已儲存在此瀏覽器，尚未傳送給研究團隊。";
      } catch (error) {
        status.textContent = "無法儲存回饋，請確認瀏覽器儲存權限。";
      }
    });
  }

  function setupNearbyMap() {
    const link = $("nearby-eye-clinics");
    if (!link) return;
    link.removeAttribute("href");
    link.setAttribute("role","button");
    link.tabIndex = 0;
    const dialog = document.createElement("dialog");
    dialog.innerHTML = '<div class="dialog-content"><h2>是否同意共享目前位置？</h2><p>同意後才會取得本次位置，並將座標提供給 Google Maps 搜尋附近眼科診所。本網站不儲存座標。</p><button type="button" id="map-allow" class="btn btn-primary">同意並定位</button> <button type="button" id="map-deny" class="btn btn-light">暫不同意</button><p id="map-status" role="status"></p><label>或手動輸入地區（不需定位）<input id="map-area" type="text" placeholder="例如：台北市大安區"></label><button type="button" id="map-manual" class="btn btn-light">搜尋地區</button><p><a id="map-result" target="_blank" rel="noopener noreferrer" hidden>開啟附近眼科診所地圖</a></p></div>';
    document.body.append(dialog);
    let request = 0;
    const status = $("map-status"), result = $("map-result");
    function reset() { request++; result.hidden = true; result.removeAttribute("href"); status.textContent = ""; $("map-allow").disabled = false; }
    function show() { reset(); dialog.showModal(); }
    function ready(query) {
      result.href = "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(query);
      result.hidden = false;
      status.textContent = "搜尋已準備完成，請開啟地圖查看。";
    }
    link.addEventListener("click", e => { e.preventDefault(); show(); });
    link.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); show(); } });
    $("map-deny").onclick = () => { reset(); dialog.close(); };
    dialog.addEventListener("close", reset);
    $("map-manual").onclick = () => {
      reset();
      const area = $("map-area").value.trim();
      if (!area) { status.textContent = "請輸入地區。"; return; }
      ready(area + " 眼科診所");
    };
    $("map-allow").onclick = () => {
      reset();
      const token = request;
      if (!navigator.geolocation) { status.textContent = "瀏覽器不支援定位，請手動輸入地區。"; return; }
      $("map-allow").disabled = true;
      status.textContent = "正在取得目前位置…";
      navigator.geolocation.getCurrentPosition(({coords}) => {
        if (token !== request || !dialog.open) return;
        $("map-allow").disabled = false;
        ready("眼科診所 near " + coords.latitude + "," + coords.longitude);
      }, () => {
        if (token !== request || !dialog.open) return;
        $("map-allow").disabled = false;
        status.textContent = "無法取得位置，請確認定位權限或手動輸入地區。";
      }, {enableHighAccuracy:true,timeout:15000,maximumAge:0});
    };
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
      feedback: ["feedback"],
      health: ["health"],
      research: ["research", "scenarios", "future", "competition", "swot"],
      about: ["about", "references"]
    };
    const labels = {
      home: "首頁", guide: "使用說明", analysis: "影像紀錄", report: "分析報告",
      history: "歷史紀錄", feedback: "使用體驗回饋", health: "健康資訊", research: "研究專題", about: "關於我們"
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
    setupConsent(); setupNavigation(); setupPrivacyDialog(); setupTriage(); setupFeedback();
    $("start-camera").addEventListener("click", startCamera);
    $("take-photo").addEventListener("click", takePhoto);
    $("stop-camera").addEventListener("click", stopCamera);
    $("image-upload").addEventListener("change", e => handleUpload(e.target.files[0]));
    $("analyze-image").addEventListener("click", saveAnalysis);
    $("clear-image").addEventListener("click", clearPreview);
    $("refresh-history").addEventListener("click", renderHistory);
    $("delete-all-history").addEventListener("click", async () => {
      if (confirm("確定清除此帳號的所有雲端影像紀錄？此動作無法復原。")) {
        await ColorSafeStorage.clearRecords(); renderHistory();
      }
    });
    setupAccount();
    setupNearbyMap();
    renderHistory();
  });
})();
