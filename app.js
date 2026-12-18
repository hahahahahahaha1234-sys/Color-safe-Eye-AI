(function () {
  const $ = (id) => document.getElementById(id);
  let stream = null;
  let currentImageData = null;
  let currentSource = "", captureDevice = "";
  let faceMesh = null;
  let trackingFrame = null;
  let lastFrameTime = -1;
  let currentUser = null;
  const care = window.ColorCare;
  let navigate, historyRequest=0;
  let trackingBusy = false, lastTracking = 0, trackingGeneration = 0;
  let previewGeneration = 0;
  const sessionOriginals = new Map();

  function setStatus(message, step = 2, tone = "") {
    const status = $("analysis-status");
    status.textContent = message;
    status.dataset.tone = tone;
    document.querySelectorAll("#analysis .progress li").forEach((item,i) => {
      if (i+1 === step) item.setAttribute("aria-current","step");
      else item.removeAttribute("aria-current");
    });
  }
  function showPreview(src) {
    ImageReview.load(src,currentUser?.id,$("keep").checked).then(ready=>{
      if(currentImageData!==src)return;
      if(!ready){setStatus("無法解碼照片，請重新選擇 JPG、PNG 或 WEBP。",2,"error");return;}
      $("analyze-image").disabled=!checkTriage();
    }).catch(()=>{
      if(currentImageData===src)setStatus("無法建立預覽，請縮小照片後重試。",2,"error");
    });
    $("image-preview").src = src;
    $("image-preview").hidden = false;
    $("camera-video").hidden = true;
    clearEyeOverlay();
    $("camera-placeholder").hidden = true;
    $("analyze-image").disabled = true;
  }
  function clearPreview() {
    ImageReview.clear();
    previewGeneration++; clearEyeOverlay();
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
    if(!stream)return;
    const video=$("camera-video"), overlay=$("eye-overlay"), badge=$("eye-tracking-status");
    if(!video.videoWidth)return;
    const w=video.videoWidth,h=video.videoHeight;
    if(overlay.width!==w||overlay.height!==h){overlay.width=w;overlay.height=h;}
    const rect=video.getBoundingClientRect(), scale=Math.min(rect.width/w,rect.height/h);
    Object.assign(overlay.style,{width:w*scale+"px",height:h*scale+"px",left:(rect.width-w*scale)/2+"px",top:(rect.height-h*scale)/2+"px",right:"auto",bottom:"auto"});
    overlay.getContext("2d").clearRect(0,0,w,h);overlay.hidden=false;badge.hidden=false;
    const points=results.multiFaceLandmarks?.[0];
    const analyzer=new EyeAnalyzer(video,overlay);
    const framed=ColorSafeAnalysis.bothInFrame(analyzer,points);
    care.track(framed ? points : null,video);
    if(framed)analyzer.drawEyeRegions(points);
    badge.textContent=framed?"雙眼已定位":"請讓雙眼完整入鏡";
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
    const video=$("camera-video"), generation=++trackingGeneration;
    const input=document.createElement("canvas");input.width=480;
    const tick=async(now)=>{
      if(!stream||generation!==trackingGeneration)return;
      if(!trackingBusy&&video.readyState>=2&&now-lastTracking>=125){
        trackingBusy=true;lastTracking=now;
        try{
          input.height=Math.round(480*video.videoHeight/video.videoWidth);
          input.getContext("2d").drawImage(video,0,0,input.width,input.height);
          const model=await ensureFaceMesh();
          if(generation===trackingGeneration)await model.send({image:input});
        }catch(e){if(stream)$("eye-tracking-status").textContent="定位暫時失敗";}
        finally{trackingBusy=false;}
      }
      if(stream&&generation===trackingGeneration)trackingFrame=requestAnimationFrame(tick);
    };
    trackingFrame=requestAnimationFrame(tick);
  }

  async function stopCamera() {
    trackingGeneration++;
    care.stop();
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
      const request=trackingGeneration;
      clearPreview();
      const incoming = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: "user" }, width: { ideal: 1600 }, height: { ideal: 1200 }, frameRate: { ideal: 24, max: 30 } }
      });
      if(request!==trackingGeneration){incoming.getTracks().forEach(t=>t.stop());return;}
      stream=incoming;
      // Best effort only. Some mobile browsers expose neither control.
      try {
        const track=incoming.getVideoTracks()[0];
        const supported=track.getCapabilities?.() || {};
        const advanced=["focusMode","exposureMode","whiteBalanceMode"]
          .filter(k=>supported[k]?.includes("continuous")).map(k=>({[k]:"continuous"}));
        if(advanced.length)await track.applyConstraints({advanced});
      }catch { /* Retain the native camera settings. */ }
      if(request!==trackingGeneration || incoming!==stream)return;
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
      care.prompt("請平視鏡頭，讓兩側眼角完整入鏡。");
      setStatus("相機已啟用。請正面面向鏡頭，系統會嘗試即時標示雙眼輪廓與虹膜位置。");
      runEyeTracking();
    } catch (error) {
      await stopCamera();
      setStatus("無法開啟相機：" + (error.message || "請確認瀏覽器相機權限，並使用 HTTPS 網址。"));
    }
  }
    async function takePhoto() {
    if (!stream || !checkTriage()) return;
    const video = $("camera-video");
    if (!video.videoWidth) { setStatus("相機畫面尚未準備完成，請稍候。"); return; }
    const canvas = $("capture-canvas");
    canvas.width = video.videoWidth; canvas.height = video.videoHeight;
    canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
    currentImageData = canvas.toDataURL("image/jpeg", .88);
    currentSource = "相機拍攝";
    const facing = stream.getVideoTracks()[0]?.getSettings?.().facingMode;
    const camera = {user:"前鏡頭",environment:"後鏡頭"}[facing] || "相機";
    const platform = /iPhone|iPad|iPod/.test(navigator.userAgent) ? "iOS" :
      /Android/.test(navigator.userAgent) ? "Android" :
      /Windows/.test(navigator.userAgent) ? "Windows" :
      /Macintosh/.test(navigator.userAgent) ? "Mac／iPad" : "其他";
    captureDevice = platform + " · " + camera + " · " + canvas.width + " × " + canvas.height;
    showPreview(currentImageData);
    await stopCamera();
    care.prompt("已拍好，請按分析並儲存照片。");
    setStatus("照片已擷取，請確認後儲存。",3,"ok");
    await markPreview(currentImageData);
  }
  async function handleUpload(file) {
    if (!checkTriage()) { $("image-upload").value = ""; return; }
    if (!file) return;
    if (!["image/jpeg","image/png","image/webp"].includes(file.type)) { setStatus("檔案格式不支援，請選擇 JPG、PNG 或 WEBP。",2,"error"); return; }
    if (file.size > 8 * 1024 * 1024) { setStatus("圖片超過 8 MB，請縮小後再上傳。",2,"error"); return; }
    try {
      setStatus("正在讀取照片…");
      const ticket=++previewGeneration;
      const data = await ColorSafeAnalysis.fileToDataURL(file);
      if(ticket!==previewGeneration)return;
      if (!checkTriage()) return;
      currentImageData = data;
      currentSource = file.name;
      captureDevice = "上傳照片（原裝置未知）";
      await stopCamera();
      showPreview(currentImageData);
      setStatus("照片已載入，尚未儲存。請按「分析並儲存照片」。",3,"ok");
      await markPreview(currentImageData);
    } catch (e) { setStatus("讀取圖片失敗，請重新選擇。",2,"error"); }
  }

  async function markPreview(src){
    const generation=++previewGeneration;
    try{
      const marked=await ColorSafeAnalysis.markImage(src);
      if(generation===previewGeneration&&src===currentImageData)$("image-preview").src=marked;
    }catch(e){console.warn("Preview landmarks unavailable",e);}
  }
  function updateReport(record, records) {
    care.renderAdvice($("easy-advice"),record);
    const m = record.measurements || {};
    const fmt = v => Number.isFinite(v) ? v.toFixed(2) : "無有效數值";
    const quality = String(record.quality || "未記錄");
    const calibration = String(record.calibration || "未記錄");
    $("report-ref").textContent = [record.member,record.id && "紀錄編號 "+record.id,
      record.algorithmVersion].filter(Boolean).join("  ·  ");
    $("report-time").textContent = new Date(record.createdAt).toLocaleString("zh-TW");
    $("quality-status").textContent = quality;
    $("calibration-status").textContent = calibration;
    function check(id, label, tone, description) {
      const badge = $(id);
      badge.textContent = label;
      badge.dataset.tone = tone;
      badge.nextElementSibling.textContent = description;
    }
    const visual=record.visual;
    check("eye-location",visual?.manual?"手動框選":record.located?"完成":record.located===false?"未定位":"未記錄",
      record.located?"ok":"",visual?.manual?"僅保存照片，未進行量測":"左右眼分區定位");
    const pixels=visual?.pixels;
    check("image-clarity",pixels?(pixels.adequate?"充足":"不足"):"未單獨記錄",
      pixels?(pixels.adequate?"ok":"warn"):"",
      pixels?"雙眼跨度 "+pixels.span+" px，眼白 ROI 有效取樣（左／右）"+pixels.left+"／"+pixels.right+"，每側至少 "+pixels.minimum+" 點。":"未評估雙眼像素");
    const rgbw=visual?.balance?.kind==="rgbw" && !!visual.processed;
    check("sticker-status",rgbw?(visual.balance.reference==="template"?"已校色（範本估算）":"已校色"):calibration==="未記錄"?"未記錄":"未校色",
      rgbw?"ok":"warn",rgbw?(visual.balance.automatic?"自動取樣，已確認四色":"手動取樣四色")+"，僅供影像對照":
      visual?.balance?"本次只調整白平衡。下次拍照後可選「開始校色」。":"拍照時請將貼紙一起拍入，再選「開始校色」並確認四色。");
    $("quality-tips").textContent=visual?.issues?.join("。")||"";
    const conditions = record.captureConditions;
    check("capture-condition",visual?.exposed===true?"曝光合適":visual?.exposed===false?"曝光異常":
      conditions && conditions!=="未取得" ? "已記錄" : "未取得",
      visual?.exposed===true?"ok":visual?.exposed===false?"warn":"",conditions || "無拍攝條件資料");
    for (const [id,value] of [["sclera-yellow",m.scleraYellow],["sclera-red",m.scleraRed],
      ["pupil-brightness",m.pupilBrightness],["iris-color",m.periIrisColor]]) {
      $(id).textContent = fmt(value);
      $(id).classList.toggle("missing",!Number.isFinite(value));
    }
    const tbody = $("side-comparison").tBodies[0];
    tbody.replaceChildren();
    for (const [key,label] of [["aStar","紅色 a*"],["bStar","黃色 b*"]]) {
      const row = tbody.insertRow();
      const th = document.createElement("th");
      th.scope="row";
      th.textContent=label;
      row.append(th);
      for(const eye of [m.leftEye,m.rightEye]) {
        const cell = row.insertCell();
        cell.textContent = fmt(eye?.reliable ? eye[key] : null);
        if(cell.textContent==="無有效數值") cell.className="missing";
      }
    }
    const panel = document.createElement("div");
    panel.id = "local-screening";
    ImageReview.render(panel,{...record,originalData:record.originalData || sessionOriginals.get(record.id)},fmt);
    $("report-photo").replaceChildren(panel);
    const host = $("report-trend");
    host.replaceChildren();
    const scope = document.createElement("p");
    scope.textContent="以下僅比較目前清單中截至本次紀錄的同一位成員資料。";
    host.append(scope);
    care.trend(host,records.filter(r=>r.member===record.member && r.createdAt<=record.createdAt)
      .sort((a,b)=>b.createdAt-a.createdAt));
    $("open-database").onclick=()=>navigate("database",true,{record,records});
    navigate("report");
  }

  async function saveAnalysis() {
    if (!checkTriage() || !currentImageData) return;
    const button=$("analyze-image");button.disabled=true;
    const generation=previewGeneration;
    const image=currentImageData, owner=currentUser?.id, member=care.member(), diary=care.diary();
    try {
      const options=ImageReview.options();
      setStatus(options.manual?"正在裁切眼部影像…":"正在本機分析雙眼，請稍候。",3);
      const record=await ColorSafeAnalysis.createRecord(image,currentSource,options);
      if(!checkTriage()||generation!==previewGeneration||image!==currentImageData)return;
      if(owner!==currentUser?.id || member!==care.member())return;
      if(ImageReview.revision()!==options.revision){
        setStatus("設定已變更，請再按一次儲存。",3);
        return;
      }
      if(!record.imageData){
        const hint=(record.visual?.failure||"無法自動定位雙眼。")+"可用「手動框選眼部」保存照片，或讓整張臉入鏡再試。";
        setStatus(hint,2,"error");
        $("crop-hint").textContent=hint;
        care.speak(hint);
        $("manual-crop").focus();
        return;
      }
      if(options.keepOriginal) record.originalData=image;
      setStatus(owner ? "正在上傳並儲存至私人雲端…" : "正在儲存訪客紀錄…",4);
      Object.assign(record,{member,diary,device:captureDevice});
      if(owner) record.id=(await ColorSafeStorage.addRecord(record,owner,true)).id;
      else await care.saveGuest(record);
      if(owner!==currentUser?.id || member!==care.member() || image!==currentImageData)return;
      if(!options.keepOriginal && record.id)sessionOriginals.set(record.id,image);
      care.saved(record);
      const key=record.id;
      $("open-saved").onclick=async()=>{
        if(!key || $("page-saved").hidden)return;
        try{
          const list=(owner?await ColorSafeStorage.getRecords():await care.guests()).filter(r=>r.member===member);
          if(owner!==currentUser?.id || member!==care.member() || $("page-saved").hidden)return;
          const saved=list.find(r=>r.id===key);
          if(saved)updateReport(saved,list);
          else navigate("history");
        }catch{if(!$("page-saved").hidden)navigate("history");}
      };
      clearPreview();
      resetTriage();
      navigate("saved");
      renderHistory();
    } catch(e){setStatus("未儲存，請重試："+(e.message||"請重新拍攝"),3,"error");}
    finally{button.disabled=!currentImageData||!checkTriage();}
  }

  async function renderHistory() {
    const host = $("history-list");
    const summary = $("history-status");
    const owner=currentUser?.id;
    const ticket=++historyRequest;
    summary.textContent = owner ? "正在讀取雲端紀錄…" : "正在讀取訪客紀錄…";
    host.replaceChildren();
    try {
      const all = owner ? await ColorSafeStorage.getRecords() : await care.guests();
      if(ticket!==historyRequest||owner!==currentUser?.id)return;
      care.members(all);
      const records = all.filter(r=>r.member===care.member());
      if(owner!==currentUser?.id)return;
      summary.textContent = (owner ? "雲端帳號 "+currentUser.email : "本機訪客")+
        " · 共 "+all.length+" 筆，「"+care.member()+"」有 "+records.length+" 筆。";
      if (!records.length) {
        const empty=document.createElement("div");
        empty.className="empty-state";
        const heading=document.createElement("h3");
        heading.textContent="這位成員還沒有影像紀錄";
        const action=document.createElement("a");
        action.className="btn btn-primary";
        action.href="#family";
        action.textContent="選擇成員並開始拍攝";
        const hint=document.createElement("p");
        empty.append(heading,hint,action);
        host.append(empty);
        hint.textContent = all.length ? "其他成員有紀錄，請切換上方成員。" :
          owner ? "請確認原裝置使用相同登入信箱。訪客照片只在原瀏覽器保存。" : "請登入拍照時使用的帳號查看雲端紀錄。";
        return;
      }
      host.innerHTML = "";
      records.forEach(record => {
        const card = document.createElement("article");
        card.className = "history-item";
        const img = document.createElement("img");
        care.setPhoto(img,record);
        const title = document.createElement("h3");
        title.textContent = new Date(record.createdAt).toLocaleString("zh-TW");
        const p = document.createElement("p");
        p.textContent = record.member+" · "+care.seriesLabel(record)+" · "+care.summary(record);
        const del = document.createElement("button");
        del.className = "btn btn-light"; del.textContent = "刪除此紀錄";
        del.addEventListener("click", async () => {
          if (confirm("確定刪除此筆影像紀錄？")) {
            if(owner)await ColorSafeStorage.deleteRecord(record.id);else await care.removeGuest(record.id);
            sessionOriginals.delete(record.id);
            renderHistory();
          }
        });
        const detail=document.createElement("button");detail.className="btn btn-primary";
        detail.textContent="查看分析報告";
        detail.onclick=()=>updateReport(record,records);
        card.onclick=e=>{if(!e.target.closest("button")) detail.click();};
        card.append(img,title,p,detail,del); host.append(card);
      });
    } catch (e) {
      if(ticket!==historyRequest || owner!==currentUser?.id)return;
      summary.textContent = e.code==="42501" ? "讀取權限不足，請管理員檢查 eye_records。" : "無法讀取紀錄，請檢查連線並重新整理。";
    }
  }

  async function logout(){
    await ColorSafeStorage.signOut();
    // Also clear the UI when the SDK reports an already expired session.
    if(currentUser)clearAccount();
  }
  let clearAccount;
  function setupAccount() {
    const form = $("auth-form");
    const status = $("auth-status");
    const signOut = $("auth-sign-out");
    const signIn = $("auth-sign-in");
    const signUp = $("auth-sign-up");
    const google = $("auth-google");
    function setAccount(user) {
      const changed=currentUser?.id!==user?.id;
      currentUser = user;
      window.ColorSafeReminder.setAccount(user);
      if(changed){
        $("auth-message").hidden=true;
        $("history-list").replaceChildren();
        sessionOriginals.clear();
        if(currentImageData)clearPreview();
        ImageReview.close();
        const onDatabase=!$("page-database").hidden;
        if(!$("page-report").hidden)navigate("choice");
        $("auth-email").value="";
        care.account(user);
        if(onDatabase)navigate(user ? "database" : "choice");
      }
      google.hidden = Boolean(user);
      form.classList.toggle("signed-in",Boolean(user));
      if (user) {
        status.textContent = "已登入：" + user.email + "。歷史紀錄將儲存在此帳號。";
        signIn.hidden = true; signUp.hidden = true; signOut.hidden = false;
        $("auth-password").value = "";
      } else {
        status.textContent = ColorSafeStorage.isConfigured()
          ? "尚未登入。登入後可同步此帳號的私人影像紀錄。"
          : "帳號服務尚未載入。請確認網路，或先以訪客使用。";
        signIn.hidden = false; signUp.hidden = false; signOut.hidden = true;
      }
      if(changed)setTimeout(renderHistory,0);
    }
    clearAccount=()=>setAccount(null);
    let busy=false;
    const message=$("auth-message");
    const email=$("auth-email"), password=$("auth-password");
    function notify(text,error=false){
      message.textContent=text;
      message.hidden=false;
      message.classList.toggle("auth-error",error);
      message.scrollIntoView({block:"nearest"});
    }
    function explain(e){
      if(e.status===429 || /rate limit/i.test(e.message))return "要求次數過多，請稍後再試，並檢查信箱與垃圾郵件。";
      if(e.code==="user_already_exists")return "這個信箱已經註冊，請直接登入。";
      if(e.code==="email_not_confirmed")return "請先開啟信箱中的驗證連結，再登入。";
      if(e.code==="invalid_credentials")return "信箱或密碼有誤，請重新確認。";
      if(e.code==="weak_password")return "密碼強度不足，請換一組較長的密碼。";
      if(e.code==="signup_disabled")return "目前暫停註冊，請聯絡網站管理員。";
      if(e.name==="TimeoutError" || e.name==="AbortError")return "連線逾時，無法確認是否送達。請先檢查信箱，稍後再試。";
      if(/fetch|network|offline/i.test(e.message))return "無法連線至帳號服務，請檢查網路後再試。";
      return e.message||"請稍後再試。";
    }
    async function submit(create){
      if(busy)return;
      const address=email.value.trim(), secret=password.value;
      if(!address||!email.validity.valid){
        email.focus();notify("請輸入完整的電子郵件，例如 name@example.com。",true);return;
      }
      if(secret.length<8){
        password.focus();notify("密碼至少需要 8 個字元，目前輸入了 "+secret.length+" 個。",true);return;
      }
      if(!ColorSafeStorage.isConfigured()){
        notify("帳號服務未載入。請檢查網路後重新整理，或先以訪客使用。",true);return;
      }
      const btn=create?signUp:signIn;
      const label=btn.textContent;
      busy=true;
      for(const el of [email,password,signIn,signUp,google])el.disabled=true;
      btn.textContent=create?"建立中…":"登入中…";
      notify(create?"正在建立帳號，請稍候。":"正在登入，請稍候。");
      try{
        if(create){
          const result=await ColorSafeStorage.signUp(address,secret);
          password.value="";
          if(result.session)care.afterLogin();
          notify(result.session?"帳號建立成功，已登入。":"註冊申請已送出。請到 "+address+" 查看驗證信及垃圾郵件，完成驗證後再登入。若已有帳號，請直接登入。");
        }else{
          await ColorSafeStorage.signIn(address,secret);
          notify("登入成功。");
          care.afterLogin();
        }
      }catch(e){notify((create?"建立帳號失敗。":"登入失敗。")+explain(e),true);}
      finally{
        busy=false;
        btn.textContent=label;
        for(const el of [email,password,signIn,signUp,google])el.disabled=false;
      }
    }
    form.addEventListener("submit",e=>{e.preventDefault();submit(false);});
    signUp.addEventListener("click",()=>submit(true));
    google.addEventListener("click", async()=>{
      if (busy) return;
      busy = true;
      google.disabled = signIn.disabled = signUp.disabled = true;
      notify("正在確認 Google 登入設定…");
      try {
        const result = await ColorSafeStorage.signInGoogle();
        if (result.disabled) {
          notify("本站尚未啟用 Google 登入。請用電子郵件和密碼登入，第一次使用請按「建立帳號」。", true);
        } else {
          notify("正在開啟 Google 登入…");
        }
      } catch {
        notify("暫時無法連線到 Google 登入服務。請稍後重試，或使用電子郵件和密碼。", true);
      } finally {
        busy = false;
        google.disabled = signIn.disabled = signUp.disabled = false;
      }
    });
    function connect(){
      if(!ColorSafeStorage.isConfigured()){setAccount(null);return;}
      ColorSafeStorage.onAuthStateChange((event,user)=>setAccount(user)).catch(e=>{
        status.textContent="帳號服務連線失敗。"+explain(e);
      });
    }
    if(!window.supabase)$("auth-sdk").addEventListener("load",connect,{once:true});
    connect();
    signOut.addEventListener("click", async () => {
      try { await logout(); status.textContent = "已登出。"; }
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
  function resetTriage(){
    $("triage-form").reset();
    $("triage-form").dispatchEvent(new Event("change"));
  }
  function setupTriage() {
    const form = document.createElement("form");
    form.className = "panel";
    form.id = "triage-form";
    form.innerHTML = `
      <h3>三秒診前預檢</h3>
      <p>請依目前狀況，逐題點選「是」或「否」。</p>
      ${triageQuestions.map(([q],i) => `
        <fieldset>
          <legend>${i+1}. ${q}</legend>
          <label><input required type="radio" name="triage-${i}" value="yes"> 是</label>
          <label><input required type="radio" name="triage-${i}" value="no"> 否</label>
          <button type="button" class="btn btn-light read-question" aria-label="朗讀第 ${i+1} 題">朗讀這題</button>
        </fieldset>`).join("")}
      <button type="submit" class="btn btn-primary">確認並開始檢測</button>
      <p id="triage-status" role="status"></p><a href="#health">就醫資訊與附近診所</a>`;
    $("camera-guide").before(form);
    const voice=$("voice"), repeat=$("repeat");
    const supported=!!window.speechSynthesis && !!window.SpeechSynthesisUtterance;
    voice.disabled=repeat.disabled=!supported;
    $("voice-unavailable").hidden=supported;
    const readQuestion=i=>care.speak(`第${i+1}題，${triageQuestions[i][0]} 請點選是或否。`);
    function readStep(){
      if (triageConfirmed) return care.speak($("hint").textContent);
      const values=triageQuestions.map((_,i)=>form.elements["triage-"+i].value);
      const blocked=values.indexOf("yes");
      const next=values.indexOf("");
      if (blocked>=0) care.speak(triageQuestions[blocked][1]);
      else if (next>=0) readQuestion(next);
      else care.speak("三題都已回答，請按確認並開始檢測。");
    }
    voice.onchange=()=>voice.checked?readStep():window.speechSynthesis?.cancel();
    repeat.onclick=()=>{voice.checked=true;readStep();};
    form.querySelectorAll(".read-question").forEach((button,i)=>{
      button.hidden=!supported;
      button.onclick=()=>{voice.checked=true;readQuestion(i);};
    });
    form.addEventListener("invalid", event=>{
      if(event.target===form.querySelector("input:invalid"))readStep();
    },true);
    function lock() {
      triageConfirmed = false;
      stopCamera();
      clearPreview();
      $("start-camera").disabled = true;
      $("image-upload").disabled = true;
      checkTriage();
    }
    form.addEventListener("change", event=>{
      lock();
      if(event.target.type==="radio")readStep();
    });
    form.addEventListener("submit", event => {
      event.preventDefault();
      triageConfirmed = checkTriage(false);
      $("start-camera").disabled = !triageConfirmed || !!stream;
      $("image-upload").disabled = !triageConfirmed;
      checkTriage();
      if(!triageConfirmed){
        readStep();
        $("triage-status").scrollIntoView({block:"nearest"});
        return;
      }
      care.prompt("預檢完成。請按開啟相機，或選擇已有的照片。");
      $("start-camera").focus({preventScroll:true});
      const header=document.querySelector(".site-header");
      const offset=getComputedStyle(header).position==="sticky"?header.getBoundingClientRect().bottom:0;
      window.scrollBy({top:$("camera-frame").getBoundingClientRect().top-offset-12,behavior:"instant"});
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
    let accepted=false;
    try{accepted=sessionStorage.getItem("colorsafe-consent-v2")==="yes";}catch{}
    const lockSite=locked=>document.querySelectorAll("header,main,footer,.skip-link").forEach(el=>el.inert=locked);
    lockSite(!accepted);
    if (accepted) screen.classList.add("is-hidden");
    $("enter-site").disabled=!$("consent-check").checked;
    $("consent-check").addEventListener("change", e => $("enter-site").disabled = !e.target.checked);
    $("enter-site").addEventListener("click", () => {
      if (!$("consent-check").checked) return;
      try{sessionStorage.setItem("colorsafe-consent-v2","yes");}catch{}
      screen.classList.add("is-hidden");
      lockSite(false);
    });
  }

  function setupNavigation() {
    const nav = $("main-nav"), toggle = $("menu-toggle"), main = $("main");
    const pages = {
      choice:["choice"],family:["family"],review:["review"],saved:["saved"],
      home: ["home", "why"],
      guide: ["how-it-works"],
      analysis: ["analysis"],
      report: ["report"],
      database:["database"], history: ["history"],
      account: ["account"],
      feedback: ["feedback"],
      health: ["health"],
      research: ["research", "scenarios", "future", "competition", "swot"],
      about: ["about", "references"]
    };
    const labels = {
      choice:"選擇版本",family:"個人與家庭版",review:"紀錄檢視",saved:"已儲存",
      home: "首頁", guide: "使用說明", analysis: "影像紀錄", report: "分析報告",
      database:"資料庫比對", history: "歷史紀錄", account: "登入／帳號", feedback: "使用體驗回饋", health: "健康資訊", research: "研究專題", about: "關於我們"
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

    let databaseRequest=0;
    async function openDatabase(ticket,selection) {
      const picker=$("reference-record"), state=$("reference-state");
      state.textContent="正在讀取個人紀錄…";
      if(!window.ColorSafeReferences){state.textContent="比對工具未載入，請重新整理。";return;}
      const member=care.member(), owner=currentUser?.id;
      try {
        const all=selection?.records ?? (owner ? await ColorSafeStorage.getRecords() : await care.guests());
        if(ticket!==databaseRequest || owner!==currentUser?.id || member!==care.member())return;
        const list=all.filter(r=>r.member===member && Number.isFinite(r.createdAt)).sort((a,b)=>b.createdAt-a.createdAt);
        for(const [i,r] of list.entries()){
          picker.add(new Option(new Date(r.createdAt).toLocaleString("zh-TW",{hour12:false})+" · "+care.seriesLabel(r)+" · "+(r.quality||"未評估"),i));
        }
        picker.disabled=!list.length;
        state.textContent="成員「"+member+"」"+(list.length?" · "+list.length+" 筆紀錄":"尚無紀錄，請先拍攝或上傳雙眼照片。");
        picker.selectedIndex=Math.max(0,list.findIndex(r=>r===selection?.record));
        picker.onchange=()=>{
          const i=picker.selectedIndex;
          ColorSafeReferences.mount(list[i]||{},i<0?[]:list.slice(i).filter(r=>care.seriesLabel(r)===care.seriesLabel(list[i])).slice(0,7).reverse());
        };
        picker.onchange();
      }catch{
        if(ticket===databaseRequest)state.textContent="無法讀取紀錄，請重新進入分頁再試。";
      }
    }
    function activatePage(key, updateHash = true, selection) {
      databaseRequest++;
      window.ColorSafeReferences?.clear();
      $("reference-record").onchange=null;
      $("reference-record").replaceChildren();
      $("reference-record").disabled=true;
      $("reference-state").textContent="";
      if(key==="database")openDatabase(databaseRequest,selection);
      if (!Object.hasOwn(pages,key)) key = "choice";
      if(key==="report" && !$("local-screening")) key="history";
      if(key!=="saved")$("open-saved").onclick=null;
      if(key!=="report" && $("local-screening")) {
        ImageReview.close();
        $("open-database").onclick=null;
        $("easy-advice").replaceChildren();
        $("quality-tips").textContent="";
        $("local-screening").remove();
        $("report-trend").replaceChildren();
        $("report").querySelectorAll("#report-ref,.report-meta strong,.metric-card strong,.checks small,tbody")
          .forEach(el=>el.replaceChildren());
      }
      if(key!=="analysis" && !$("page-analysis").hidden){resetTriage();care.clearDiary();}
      care.page(key);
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
      if(key==="analysis" && $("voice").checked && !triageConfirmed) $("repeat").click();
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
    navigate=activatePage;
    activatePage(location.hash==="#page-database" ? "database" : care.initial(), false);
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
    setupConsent(); setupTriage();
    care.init({updateReport,go:key=>navigate(key),logout,takePhoto,reset:resetTriage,renderHistory});
    setupNavigation(); setupPrivacyDialog(); setupFeedback();
    $("start-camera").addEventListener("click", startCamera);
    $("take-photo").addEventListener("click", takePhoto);
    $("stop-camera").addEventListener("click", stopCamera);
    $("image-upload").addEventListener("change", e => handleUpload(e.target.files[0]));
    $("analyze-image").addEventListener("click", saveAnalysis);
    $("clear-image").addEventListener("click", clearPreview);
    $("refresh-history").addEventListener("click", renderHistory);
    $("delete-all-history").addEventListener("click", async () => {
      if (confirm("確定清除「"+care.member()+"」的所有紀錄？無法復原。")) {
        const owner=currentUser?.id, member=care.member();
        try{
          const records=owner?await ColorSafeStorage.getRecords():await care.guests();
          for(const r of records) if(owner===currentUser?.id && r.member===member){
            if(owner)await ColorSafeStorage.deleteRecord(r.id);else await care.removeGuest(r.id);
            sessionOriginals.delete(r.id);
          }
        }catch{alert("部分紀錄未刪除，請確認連線。");}
        renderHistory();
      }
    });
    setupAccount();
    setupNearbyMap();
    renderHistory();
  });
})();
