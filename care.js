// UI modes never confer access. Supabase enforces the read-only clinician scope.
window.ColorCare = (() => {
  const $ = (id) => document.getElementById(id);
  const store = window.ColorSafeStorage;
  const prefs = {
    getItem(key) {
      try {
        return window.localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    setItem(key, value) {
      try {
        window.localStorage.setItem(key, value);
      } catch {}
    },
    removeItem(key) {
      try {
        window.localStorage.removeItem(key);
      } catch {}
    },
  };
  const date = (ms) => new Date(ms).toLocaleString("zh-TW", { hour12: false });
  const day = 86400000;
  const shareDate = ms => new Date(ms).toLocaleString("zh-TW",{
    timeZone:"Asia/Taipei",hour12:false
  });
  const self = "我自己";
  const member = () => $("member").value;
  const initial = () =>
    invite
      ? "family"
      : prefs.getItem("care-mode") === "family"
        ? "family"
        : prefs.getItem("care-mode") === "clinic"
          ? "review"
          : "choice";
  let api,
    user,
    current,
    mode = prefs.getItem("care-mode") === "clinic" ? "clinic" : "personal",
    epoch = 0,
    timer,
    refreshLinks,
    rows = [],
    visible = [],
    temp = [];
  let invite = location.hash.startsWith("#invite=")
    ? location.hash.slice(8)
    : "";
  const node = (tag, text, cls) => {
    const el = document.createElement(tag);
    if (text != null) el.textContent = text;
    if (cls) el.className = cls;
    return el;
  };
  function button(label, action) {
    const b = node("button", label);
    b.onclick = async () => {
      b.disabled = true;
      try {
        await action();
      } catch {
        status("操作未完成，請確認登入狀態、分享設定及網路連線。");
      } finally {
        b.disabled = false;
      }
    };
    return b;
  }
  function select(label, items) {
    const el = node("select");
    el.setAttribute("aria-label", label);
    for (const [value, text] of items) el.add(new Option(text, value));
    return el;
  }
  const status = (message) => ($("review-status").textContent = message);
  function note() {
    return user
      ? "將同步至私人帳號 " + user.email
      : $("keep").checked
        ? "保存在此瀏覽器，其他使用者也能看到。清除網站資料會刪除紀錄。"
        : "訪客暫存，重新整理或關閉網頁後消失。";
  }
  function refresh() {
    $("keep-label").hidden = !!user;
    document
      .querySelectorAll(".save-note")
      .forEach((el) => (el.textContent = note()));
    $("subject").textContent = "正在幫「" + member() + "」記錄";
    $("back-home").textContent = mode === "clinic" ? "醫療端" : "我的首頁";
    $("back-home").hidden = current === "choice";
    $("account-return").textContent =
      mode === "clinic" ? "回醫療端" : "回個人與家庭版";
  }
  function members(all) {
    const selected = member();
    const names = new Set([self, ...all.map((r) => r.member), selected]);
    $("member").replaceChildren(...Array.from(names, (n) => new Option(n, n)));
    $("member").value = selected;
    $("history-member").replaceChildren(...Array.from(names, n=>new Option(n,n)));
    $("history-member").value = selected;
  }
  // Only opt-in guest records persist. Never migrate guest data into a login.
  async function local(method, arg) {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open("colorsafe-family", 1);
      req.onupgradeneeded = () =>
        req.result.createObjectStore("photos", { keyPath: "id" });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(
          "photos",
          method === "getAll" ? "readonly" : "readwrite",
        );
        const os = tx.objectStore("photos");
        const req = method === "getAll" ? os.getAll() : os[method](arg);
        tx.oncomplete = () => resolve(req.result);
        tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  }
  async function guests() {
    const saved = $("keep").checked ? await local("getAll") : [];
    return [...temp, ...saved].sort((a, b) => b.createdAt - a.createdAt);
  }
  async function saveGuest(r) {
    r.id = crypto.randomUUID();
    if ($("keep").checked) await local("put", r);
    else temp.unshift(r);
  }
  async function removeGuest(id) {
    temp = temp.filter((r) => r.id !== id);
    if ($("keep").checked) await local("delete", id);
  }
  const symptoms=["沒有不舒服","眼睛紅","流眼淚","疼痛","乾澀","看不清楚","眼睛癢","怕光",
    "突然視力下降或看不見","劇烈眼痛","眼睛受重傷或化學品入眼","眼白明顯發黃"];
  const conditionsList=["黃疸","急性結膜炎","針眼","白內障","角膜老年環"];
  // Photo findings are experimental colour observations. They can prompt
  // confirmation, but cannot exclude disease or override urgent symptoms.
  function photoFinding(record){
    const m=trendMeasurement(record),v=record.visual;
    if(!m||!record.located||v?.exposed===false||v?.pixels?.adequate===false||
      record.measurements?.leftEye?.reliable===false||record.measurements?.rightEye?.reliable===false)
      return null;
    const {red,yellow}=ColorSafeAnalysis.colourFlags(m.scleraRed,m.scleraYellow);
    const basis=v?.balance?.kind==="rgbw"?"貼紙校色後":v?.balance?.kind?"白平衡調整後":"原色";
    const text=red&&yellow?"眼白偏紅、偏黃":red?"眼白偏紅":yellow?"眼白偏黃":"眼白紅、黃特徵未超過研究門檻";
    return {red,yellow,text:basis+"照片｜"+text};
  }
  function advice(record){
    const d=record.diary||{};
    const reported=Array.isArray(d.symptoms)?d.symptoms:[];
    const has=name=>reported.includes(name);
    const diagnoses=conditionsList.filter(name=>Array.isArray(d.diagnoses)&&d.diagnoses.includes(name));
    const photo=photoFinding(record);
    const result=(tone,title,message)=>({tone,title,message,diagnoses,photo});
    if(has("突然視力下降或看不見")||has("劇烈眼痛")||has("眼睛受重傷或化學品入眼")||
        (has("眼睛紅")&&(has("怕光")||has("看不清楚"))))
      return result("red","緊急｜立即就醫","如有這些症狀，請立即前往急診，不要等待拍照或分析。");
    if(has("眼白明顯發黃")||has("疼痛")||has("看不清楚")||has("怕光"))
      return result("yellow","建議今天就醫","請儘快就醫評估。若突然看不清楚或劇烈眼痛，請立即前往急診。");
    if(photo?.yellow||photo?.red){
      const steps=[];
      if(photo.yellow)steps.push("若肉眼也看見眼白發黃，請今天就醫。");
      if(photo.red)steps.push("若眼紅伴視力改變或怕光，請立即前往急診。眼紅持續請看眼科。");
      if(reported.some(s=>s!==symptoms[0]&&symptoms.includes(s)))steps.push("已有不適，建議就醫。");
      return result("yellow","請確認眼白顏色",steps.join("")+"光線可能造成色偏，請在均勻光線下確認。");
    }
    if(reported.some(s=>s!==symptoms[0]&&symptoms.includes(s)))
      return result("yellow","建議就醫","有眼部不適，建議安排眼科檢查。");
    if(diagnoses.length)return result("yellow","請依醫囑追蹤","已填寫診斷，請依醫師建議回診。");
    if(!photo)return result("neutral","照片無法判讀","請讓雙眼完整入鏡，在均勻光線下重拍。有不適請直接就醫。");
    if(record.risk?.startsWith?.("黃色")||record.risk?.startsWith?.("紅色"))
      return result("neutral","影像待確認","原始紀錄有警示，請確認實際眼部狀況。有不適請就醫。");
    if(reported.length===1&&has(symptoms[0]))
      return result("green","自述無不適","請持續留意變化，照片無法排除眼疾。");
    return result("neutral","尚未確認就醫急迫性","照片只反映顏色。請確認目前有沒有不適。");
  }
  function renderAdvice(host,record){
    const result=advice(record);
    const card=node("div",null,"action-card");
    card.dataset.tone=result.tone;
    card.append(node("h3",result.title),node("p",result.message));
    host.replaceChildren(node("h3",result.photo?.text||"缺少有效眼白影像"));
    if(result.diagnoses.length)host.append(node("p","自填醫師診斷："+result.diagnoses.join("、"),"diagnosis-list"));
    host.append(card);
    if(result.tone!=="red"){
      const prompt=node("div");
      prompt.append(node("strong","現在有以下情況嗎？"),node("p","點選查看就醫提醒，不會修改歷史紀錄。"));
      const answers=["突然視力下降或看不見","劇烈眼痛","眼睛受重傷或化學品入眼"];
      if(result.photo?.red)answers.push("眼紅且怕光或視力改變");
      if(result.photo?.yellow)answers.push("眼白明顯發黃");
      const response=node("div");
      response.setAttribute("role","alert");
      for(const answer of answers){
        const btn=button(answer,()=>{
          const symptoms=answer==="眼紅且怕光或視力改變"?["眼睛紅","怕光"]:[answer];
          const next=advice({diary:{symptoms}});
          if(response.dataset.tone==="red")return;
          response.className="action-card";
          response.dataset.tone=next.tone;
          response.replaceChildren(node("h3",next.title),node("p",next.message));
          speak(next.title+"。"+next.message);
        });
        btn.className="btn btn-outline";
        prompt.append(btn);
      }
      host.append(prompt,response);
    }
    host.append(node("small","影像門檻僅供研究，不能用來確診或排除疾病。"));
  }
  function diary() {
    return {
      diagnoses: [...$("known-conditions").querySelectorAll(":checked")].map(el=>el.value),
      symptoms: [...$("symptoms").querySelectorAll(":checked")].map(
        (el) => el.value,
      ),
      side: $("side").value,
      onset: $("onset").value,
      memo: $("memo").value.trim(),
    };
  }
  function summary(r) {
    const d = r.diary;
    return (
      [
        Array.isArray(d?.diagnoses)&&d.diagnoses.length ? "自填醫師診斷："+conditionsList.filter(name=>d.diagnoses.includes(name)).join("、") : "",
        Array.isArray(d?.symptoms) ? d.symptoms.join("、") : "",
        d?.side,
        d?.onset,
        d?.memo,
      ]
        .filter(Boolean)
        .join(" · ") || "未填日記"
    );
  }
  function clearDiary() {
    $("symptoms")
      .querySelectorAll("input")
      .forEach((el) => (el.checked = false));
    $("side").value = $("onset").value = $("memo").value = "";
    $("known-conditions").querySelectorAll("input").forEach(el=>el.checked=false);
    $("diary-warning").textContent="";
    $("diary").open = document.body.classList.contains("easy");
  }
  function saved(r) {
    $("save-result").textContent =
      r.member +
      " · " +
      date(r.createdAt) +
      "。" +
      (user ? "已儲存至雲端帳號 "+user.email+"。" : note()) +
      (document.body.classList.contains("easy") ? "" : r.visual?.manual ? " 手動框選，未量測。" : trendMeasurement(r) ? " 已納入「"+seriesLabel(r)+"」趨勢。" : " 已保留照片，本次沒有完整趨勢數值。"+(r.visual?.issues||[]).join("。")) +
      " 照片無法排除疾病。";
    const reminder=advice(r);
    if(reminder.tone==="red")$("save-result").textContent=reminder.message+" 照片已儲存。";
    if(reminder.tone==="yellow")$("save-result").textContent+=" "+(reminder.photo?.text||"")+" "+reminder.title+"。"+reminder.message;
    speak("照片已儲存。"+(["red","yellow"].includes(reminder.tone)?reminder.message:""));
  }
  let lastPoint,
    start,
    lastTime,
    lastHint = "";
  const sample = document.createElement("canvas");
  sample.width = 32;
  sample.height = 24;
  const voiceKey="colorsafe-guide-voice";
  function guideVoices(){
    // The browser has no standard gender field. Rank familiar voices by name.
    function rank(v){
      const tw=/^zh[-_](?:Hant[-_])?TW/i.test(v.lang);
      const female=/HsiaoChen|HsiaoYu|Hanhan|Mei.Jia|Meijia|Yating|Xiaoxiao|Ting.?Ting|曉臻|曉雨|美嘉|涵涵|雅婷|女聲|\bfemale\b/i.test(v.name);
      const male=/YunJhe|Zhiwei|雲哲|志偉|\bmale\b/i.test(v.name);
      return (female?100:male?-80:0)+(tw?60:0)+(/natural|premium|enhanced|自然|進階/i.test(v.name)?15:0)+(v.localService?5:0);
    }
    return (window.speechSynthesis?.getVoices?.()||[])
      .filter(v=>/^(zh|cmn)([-_]|$)/i.test(v.lang)&&!/(HK|MO|yue)/i.test(v.lang))
      .sort((a,b)=>rank(b)-rank(a));
  }
  function setupVoices(){
    const synth=window.speechSynthesis;
    if(!synth || !window.SpeechSynthesisUtterance)return;
    $("guide-options").hidden=false;
    const select=$("guide-select");
    function populate(){
      const voices=guideVoices(), saved=prefs.getItem(voiceKey);
      select.replaceChildren(new Option("自動選擇（優先臺灣女聲）",""));
      for(const v of voices)select.add(new Option(v.name+" · "+v.lang,v.voiceURI));
      select.value=voices.some(v=>v.voiceURI===saved)?saved:"";
      $("guide-current").textContent="目前使用 "+(voices.find(v=>v.voiceURI===select.value)?.name||voices[0]?.name||"裝置預設華語語音");
    }
    populate();
    synth.addEventListener?.("voiceschanged",populate);
    select.onchange=()=>{
      prefs.setItem(voiceKey,select.value);
      populate();
      $("guide-preview").click();
    };
    $("guide-preview").onclick=()=>speak("您好，請放輕鬆。看著鏡頭，讓兩隻眼睛都在畫面裡。",true);
  }
  function speak(text, preview=false) {
    if ((!preview&&!$("voice").checked) || !window.speechSynthesis || !window.SpeechSynthesisUtterance) return;
    speechSynthesis.cancel();
    const voices=guideVoices(),saved=prefs.getItem(voiceKey);
    const voice=voices.find(v=>v.voiceURI===saved)||voices[0];
    const u=new SpeechSynthesisUtterance(text);
    if(voice)u.voice=voice;
    u.lang=voice?.lang||"zh-TW";
    u.rate=0.9;
    u.pitch=1;
    speechSynthesis.speak(u);
  }
  function promptHint(text) {
    if (text === lastHint) return;
    $("hint").textContent = lastHint = text;
    speak(text);
  }
  function stop() {
    start = lastPoint = lastTime = null;
    lastHint = "";
    window.speechSynthesis?.cancel();
  }
  function track(points, video) {
    if (current !== "analysis" || document.hidden) return;
    const now = performance.now();
    const fail = (text) => {
      start = lastPoint = null;
      promptHint(text);
    };
    if (!points?.[477]) return fail("請正面看鏡頭，讓雙眼入鏡。");
    const a = points[33],
      b = points[263];
    const point = {
      x: (a.x + b.x) / 2,
      y: (a.y + b.y) / 2,
      w: Math.abs(a.x - b.x),
    };
    const ctx = sample.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(video, 0, 0, 32, 24);
    const pixels = ctx.getImageData(0, 0, 32, 24).data;
    let light = 0;
    for (let i = 1; i < pixels.length; i += 4) light += pixels[i];
    light /= 32 * 24;
    if (light < 45 || light > 230) return fail("請移到光線均勻的地方。");
    const steady =
      lastPoint &&
      now - lastTime < 800 &&
      Math.hypot(
        point.x - lastPoint.x,
        point.y - lastPoint.y,
        point.w - lastPoint.w,
      ) < 0.024;
    lastTime = now;
    if (!steady || !$("auto").checked) {
      start = now;
      lastPoint = point;
      return promptHint(
        $("auto").checked ? "請保持穩定。" : "雙眼已入鏡，可以拍照。",
      );
    }
    const count = Math.ceil((start + 3000 - now) / 1000);
    if (count > 0) promptHint("保持不動，" + count);
    else {
      stop();
      api.takePhoto();
    }
  }
  function resetView() {
    epoch++;
    refreshLinks = null;
    clearTimeout(timer);
    rows = [];
    visible = [];
    for (const id of ["access", "timeline", "comparison", "review-status"])
      $(id).replaceChildren();
    $("tools").hidden = true;
  }
  function page(key) {
    resetView();
    current = key;
    if (key !== "saved") $("save-result").textContent = "";
    if (key === "family") mode = "personal";
    if (key === "choice") {
      mode = "personal";
      prefs.removeItem("care-mode");
    }
    document.body.classList.toggle(
      "simple",
      mode !== "clinic" || key === "choice",
    );
    refresh();
    if (key === "review") {
      const ticket = epoch;
      $("review-reminder").hidden = mode === "clinic";
      review(ticket).catch((error) => {
        if (ticket !== epoch) return;
        if (mode !== "clinic") {
          $("access").append(button("重新讀取",()=>page("review")));
          return status(error?.code==="42501" ? "帳號沒有讀取紀錄的權限，請管理員檢查 eye_records。" : "未能連線讀取紀錄，請重試。");
        }
        const messages = {
          PGRST205:"醫療授權資料表尚未就緒，請管理員檢查 care-sharing.sql。",
          "42P01":"醫療授權資料表尚未建立，請管理員檢查 care-sharing.sql。",
          "42501":"無法讀取醫療授權資料，請管理員檢查資料表權限。",
          PGRST301:"登入已過期，請登出後重新登入。",
        };
        status(messages[error?.code] || "暫時無法查詢醫療授權，請檢查網路後重試。");
        $("access").append(button("重新查詢", () => openReview("clinic")));
      });
    }
    if (key === "history") api.renderHistory();
  }
  function account(next) {
    user = next;
    if(current==="review") resetView();
    $("member").replaceChildren(new Option(self, self));
    $("history-list").replaceChildren();
    $("history-member").replaceChildren();
    $("history-status").textContent = "";
    clearDiary();
    api.reset();
    refresh();
    if (current === "review")
      setTimeout(() => {
        if (current === "review") page("review");
      }, 0);
    if (current === "saved") api.go("family");
  }
  function afterLogin(){
    if (mode==="clinic" && current==="account") openReview("clinic");
  }
  function openReview(kind) {
    mode = kind;
    $("period").value = "0";
    $("dates").hidden = true;
    api.go("review");
  }
  function init(callbacks) {
    api = callbacks;
    setupVoices();
    const back = button("回首頁", () =>
      mode === "clinic" ? openReview("clinic") : api.go("family"),
    );
    back.id = "account-return";
    back.className = "btn btn-outline";
    $("account-panel").append(back);
    $("personal").onclick = () => {
      prefs.setItem("care-mode", "family");
      api.go("family");
    };
    $("compare-photos").onclick = $("history-trend").onclick = () => openReview("personal");
    $("professional").onclick = () => {
      prefs.setItem("care-mode", "clinic");
      openReview("clinic");
    };
    $("back-home").onclick = () =>
      mode === "clinic" ? openReview("clinic") : api.go("family");
    $("end-review").onclick = () =>
      mode === "clinic" ? openReview("clinic") : api.go("family");
    document
      .querySelectorAll("[data-go]")
      .forEach((el) => (el.onclick = () => api.go(el.dataset.go)));
    $("keep").checked = prefs.getItem("care-keep") === "yes";
    $("keep").onchange = () => {
      if (!$("keep").checked)
        alert("已隱藏裝置紀錄。若要刪除，請重新勾選後到歷史紀錄刪除。");
      prefs.setItem("care-keep", $("keep").checked ? "yes" : "no");
      refresh();
      api.renderHistory();
    };
    $("history-member").onchange = () => {
      $("member").value = $("history-member").value;
      $("member").onchange();
    };
    $("member").onchange = () => {
      api.reset();
      clearDiary();
      refresh();
      api.renderHistory();
    };
    $("add-member").onclick = () => {
      const n = window
        .prompt("請確認已取得本人同意，再輸入不重複的家人暱稱（最多 32 字）。")
        ?.trim();
      if (!n) return;
      if (n.length > 32 || [...$("member").options].some((o) => o.value === n))
        return alert("暱稱過長或已存在，請換一個。");
      $("member").add(new Option(n, n));
      $("member").value = n;
      $("member").onchange();
    };
    $("capture").onclick = () => api.go("analysis");
    $("past").onclick = $("see-last").onclick = () => openReview("personal");
    $("visit").onclick = () => openReview("visit");
    $("clinics").onclick = () => $("nearby-eye-clinics").click();
    $("auto").onchange = stop;
    for(const name of conditionsList){
      const label=node("label"),box=node("input");
      box.type="checkbox";box.value=name;
      label.append(box,name);
      $("known-conditions").append(label);
    }
    for (const name of symptoms) {
      const label = node("label"),
        box = node("input");
      box.type = "checkbox";
      box.value = name;
      box.onchange = () => {
        const boxes = $("symptoms").querySelectorAll("input");
        if (box.checked)
          boxes.forEach((b) => {
            if (b !== box && (box === boxes[0] || b === boxes[0]))
              b.checked = false;
          });
      };
      label.append(box, name);
      $("symptoms").append(label);
    }
    $("symptoms").onchange=()=>{
      const result=advice({diary:diary()});
      const warning=$("diary-warning");
      warning.textContent=["red","yellow"].includes(result.tone)?result.title+"。"+result.message:"";
      warning.dataset.tone=result.tone;
      if(warning.textContent)speak(warning.textContent);
    };
    let size = Number(prefs.getItem("care-size")) || 18;
    function resize(delta) {
      size = Math.max(16, Math.min(32, size + delta));
      const effective=size+(document.body.classList.contains("easy") ? 4 : 0);
      document.documentElement.style.setProperty("--care-size", effective + "px");
      document.documentElement.style.fontSize = (effective-2)+"px";
      prefs.setItem("care-size", size);
    }
    function easyMode(on) {
      document.body.classList.toggle("easy",on);
      if(on)$("diary").open=true;
      $("easy").setAttribute("aria-pressed",String(on));
      $("easy").textContent=on ? "回到標準模式" : "簡易模式";
      prefs.setItem("easy",on ? "1" : "0");
      resize(0);
    }
    $("easy").onclick=()=>easyMode(!document.body.classList.contains("easy"));
    easyMode(prefs.getItem("easy")==="1");
    $("smaller").onclick = () => resize(-2);
    $("larger").onclick = () => resize(2);
    $("print").onclick = () => window.print();
    $("csv").onclick = download;
    for (const id of ["period", "from", "to"]) $(id).onchange = filter;
    if (invite) {
      history.replaceState(null, "", location.pathname);
      $("visit").textContent = "確認醫師邀請與分享";
      mode = "personal";
    }
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && current === "analysis") api.reset();
      if (!document.hidden) refreshLinks?.();
    });
  }
  async function result(query) {
    const { data, error } = await query;
    if (error) throw error;
    return data;
  }
  const login = () => button("登入帳號", () => api.go("account"));
  async function review(ticket) {
    const box = $("access");
    $("review-title").textContent =
      mode === "clinic"
        ? "醫療專業版"
        : member() + (mode === "visit" ? " · 就醫分享" : " · 照片日記");
    if (mode === "clinic") {
      if (!user) {
        box.append(node("p","登入經核實的醫療帳號後，這裡會顯示您的醫師邀請碼和 QR Code。"), login());
        return;
      }
      const exit = button("登出", async () => {
        exit.textContent="登出中…";
        try {
          await api.logout();
        } catch {
          exit.textContent="登出";
          if (ticket===epoch) status("登出未完成，請確認網路後再試。");
        }
      });
      exit.id="clinic-logout";
      box.append(node("p","已登入 · "+(user.email || "醫療帳號")),exit,
        button("切換帳號", async () => {
          try { await api.logout(); api.go("account"); }
          catch { status("無法切換帳號，請先確認網路後登出。"); }
        }));
      status("正在確認醫療人員權限…");
      const db = store.getClient();
      const clinician = await result(
        db.from("care_clinicians").select("*").eq("id", user.id).maybeSingle(),
      );
      if (ticket !== epoch) return;
      if (!clinician) {
        box.append(node("h2","醫師邀請碼 · 尚未核發"),
          node("p","請管理員核實您的醫師身分，並將此帳號加入 care_clinicians。完成後再按下方按鈕。"),
          button("重新確認醫師資格",()=>openReview("clinic")));
        status("此帳號尚無醫療人員權限。請確認登入的信箱。");
        return;
      }
      status("");
      const url =
        location.origin + location.pathname + "#invite=" + clinician.code;
      const code = node("p",clinician.code);
      code.id = "doctor-invite-code";
      code.style.overflowWrap = "anywhere";
      code.style.userSelect = "all";
      const feedback = node("p");
      feedback.setAttribute("role","status");
      const copy = async (value,label) => {
        try {
          await navigator.clipboard.writeText(value);
          feedback.textContent = label+"已複製。";
        } catch { feedback.textContent = "請長按或選取上方邀請碼，手動複製。"; }
      };
      box.append(
        node("h2", "我的醫師邀請碼"),
        node("p","授權期限以台灣時間顯示。"),
        node("p", clinician.label+" · 醫師帳號 "+user.id.slice(0,8)),
        code,
        button("複製醫師邀請碼", () => copy(clinician.code,"邀請碼")),
        button("複製邀請網址", () => copy(url,"邀請網址")),
        feedback,
        node("p", "請患者在家庭版按「給醫師看我的紀錄」，貼上邀請碼或掃描 QR Code，核對身分後授權。"),
        button("更新授權清單", () => openReview("clinic")),
      );
      if (window.qrcode) {
        const qr = window.qrcode(0, "M");
        qr.addData(url);
        qr.make();
        const image = node("img");
        image.src = qr.createDataURL(4, 16);
        image.alt = "掃描後核對醫師與授權範圍";
        image.style.maxWidth = "260px";
        box.append(image);
      }
      const list = node("div");
      const sync = node("p","正在讀取患者授權…");
      box.append(list,sync);
      let busy = false, previous;
      const refresh = async () => {
        if (busy || ticket !== epoch) return;
        clearTimeout(timer);
        busy = true;
        try {
          if (document.hidden) return;
          // Expiry is enforced by the database clock in the visible_links policy.
          const links = await result(db.from("care_links").select("*").eq("clinician",user.id));
          if (ticket !== epoch) return;
          const signature = JSON.stringify(links);
          sync.textContent = "清單更新於 "+date(Date.now())+"，每 10 秒自動更新。";
          if (previous === signature) return;
          previous = signature;
          list.replaceChildren(node("h2", "患者授權 · " + links.length + " 筆"),
            node("p",links.length ? "開啟時會記錄您的帳號、讀取時間與紀錄範圍，供授權人查閱。"
              : "目前沒有有效授權。請核對醫師帳號前八碼，並請患者確認畫面顯示「授權中」。"));
            for (const l of links) {
              list.append(
                button(
                  "授權 "+l.id.slice(0,8)+" · "+l.member +
                    " · " +
                    l.patient.slice(0, 8) +
                    " · 至 " +
                    shareDate(l.expires)+"（台灣時間）",
                  async () => {
                    refreshLinks = null;
                    const request = ++epoch;
                    clearTimeout(timer);
                    rows = [];
                    filter();
                    $("tools").hidden = true;
                    status("正在取得授權紀錄…");
                    let data;
                    try { data = await store.getRecords(l); }
                    catch (error) {
                      if (request === epoch) status(error?.code === "PGRST202"
                        ? "查看歷程尚未啟用，請管理員更新 care-sharing.sql。"
                        : "讀取未完成。請更新授權清單，確認授權仍有效。");
                      return;
                    }
                    if (request !== epoch) return;
                    if (Date.parse(l.expires) <= store.sharingNow())
                      return openReview("clinic");
                    $("review-title").textContent =
                      "患者 " + l.patient.slice(0, 8) + " · " + l.member;
                    show(data);
                    // Recheck permissions on reopening, never retain a shared view indefinitely.
                    timer = setTimeout(
                      () => openReview("clinic"),
                      Math.min(55000, Date.parse(l.expires) - store.sharingNow()),
                    );
                  },
                ),
              );
            }
        } catch {
          if (ticket !== epoch) return;
          previous = undefined;
          list.replaceChildren();
          sync.textContent = "授權清單讀取失敗，將自動重試。也可按「更新授權清單」。";
        } finally {
          busy = false;
          if (ticket === epoch) timer = setTimeout(refresh,10000);
        }
      };
      refreshLinks = refresh;
      await refresh();
      return;
    }
    let all;
    try { all = user ? await store.getRecords() : await guests(); }
    catch (error) {
      if (!user || mode !== "visit" || ticket !== epoch) throw error;
      status("影像未載入，仍可查看或撤銷現有授權。");
      return sharing(box,ticket,false);
    }
    if (ticket !== epoch) return;
    members(all);
    const selected = all.filter(r=>r.member===member());
    if (user) {
      box.append(node("p","雲端帳號 "+user.email+" · 共 "+all.length+" 筆，目前成員 "+selected.length+" 筆"),
        button("重新讀取雲端紀錄",()=>page("review")));
      if (!all.length) box.append(node("p","此帳號沒有讀到雲端紀錄。請核對原裝置的登入信箱，訪客紀錄只留在原瀏覽器。"));
    }
    if ($("member").options.length>1) {
      const picker = select("切換紀錄成員",Array.from($("member").options,o=>[o.value,o.value+"（"+all.filter(r=>r.member===o.value).length+" 筆）"]));
      picker.value=member();
      picker.onchange=()=>{
        $("member").value=picker.value;
        $("member").onchange();
        openReview(mode);
      };
      box.append("查看成員 ",picker);
    }
    show(selected);
    if (mode === "personal") {
      if (user) localRecovery(box,ticket,all);
      box.append(
        button("管理或刪除照片", () => api.go("history")),
        button("給醫師看", () => openReview("visit")),
      );
    } else {
      box.append(
        node(
          "p",
          "可以直接在這台裝置看下方紀錄，或選擇日期後列印。匯出資料請妥善保管。",
        ),
      );
      if (!user) {
        box.append("跨裝置分享需先登入，訪客照片不會自動上傳。", login());
        return;
      }
      await sharing(box, ticket).catch(() => {
        if (ticket === epoch)
          box.append(node("p", "雲端授權尚未啟用或連線失敗，仍可在本機檢視。"));
      });
    }
  }
  function localRecovery(box,ticket,all) {
    const panel = node("div");
    box.append(button("找回這台裝置的訪客照片",async()=>{
      if (ticket!==epoch || !confirm("只在自己的裝置操作。確認這些訪客紀錄是您的或已取得本人同意，再查看清單。")) return;
      const localRows = await guests();
      if (ticket!==epoch) return;
      panel.replaceChildren(node("p",localRows.length
        ? "請核對日期和成員，逐筆選擇要複製的紀錄。原始照片會保留。"
        : "找不到可用的訪客紀錄。請在原裝置、原瀏覽器查看。若曾隱藏裝置紀錄，請先登出並勾選保留訪客紀錄。"));
      for (const r of localRows) {
        const item = node("div");
        const label = r.member+" · "+date(r.createdAt);
        item.append(node("p",label));
        if(all.some(x=>x.member===r.member && x.createdAt===r.createdAt)) {
          item.append(node("p","帳號已有同成員、同時間紀錄。"));
        } else {
          item.append(button("複製到我的帳號",async()=>{
            if(ticket!==epoch || !confirm("確認將「"+label+"」的照片、日記及量測複製至 "+user.email+"？符合既有授權範圍的醫師也可能讀取。")) return;
            const saved = await store.addRecord(r,user.id);
            if(ticket!==epoch) return;
            all.push(saved);
            members(all);
            show(all.filter(x=>x.member===member()).sort((a,b)=>b.createdAt-a.createdAt));
            item.replaceChildren(node("p",label+" 已複製到帳號，請按「重新讀取雲端紀錄」核對。"));
          }));
        }
        panel.append(item);
      }
    }),panel);
  }
  async function sharing(box, ticket, allowNew=true) {
    const db = store.getClient();
    const clock = store.syncSharingClock().catch(()=>null);
    const links = await result(
      db
        .from("care_links")
        .select("*")
        .eq("patient", user.id)
        .eq("member", member()),
    );
    if (ticket !== epoch) return;
    const sampled = await clock;
    if (ticket!==epoch) return;
    box.append(node("h2", "跨裝置分享 · " + member()),
      node("p",sampled ? "伺服器時間（台灣）"+shareDate(sampled) : "目前使用裝置時間。請確認日期、時間與下方授權期限正確。"));
    if (sampled && Math.abs(Date.now()-store.sharingNow())>120000)
      box.append(node("p","裝置時間與伺服器不一致。授權以伺服器時間計算，請將裝置日期與時間設為自動。"));
    const log = node("details");
    log.append(node("summary", "授權與查看歷程（最近 50 筆）"));
    const events = await result(db.from("care_events")
      .select("clinician,label,action,occurred_at,record_ids,link_id")
      .eq("patient",user.id).eq("member",member())
      .order("occurred_at",{ascending:false}).limit(50)).catch(()=>null);
    if (ticket !== epoch) return;
    const names = new Map();
    if (events) {
      if (!events.length) log.append(node("p","尚無歷程。"));
      for (const event of events) {
        if (!names.has(event.clinician)) names.set(event.clinician,event.label);
        const action = {grant:"同意分享",revoke:"撤銷授權",
          read:"讀取 " + event.record_ids.length + " 筆紀錄"}[event.action];
        const entry = node("div");
        entry.append(node("p",shareDate(event.occurred_at)+" · "+event.label+"（"+
          event.clinician.slice(0,8)+"） · "+action+" · 授權 "+event.link_id.slice(0,8)));
        if (event.record_ids.length) {
          const dates = node("details");
          dates.append(node("summary","查看紀錄日期"));
          const ids = new Set(event.record_ids);
          for (const r of rows) if (ids.delete(r.id)) dates.append(node("p",date(r.createdAt)));
          if (ids.size) dates.append(node("p",ids.size+" 筆已刪除或未載入"));
          entry.append(dates);
        }
        log.append(entry);
      }
      box.append(log);
    } else box.append(node("p","歷程無法載入。請重新整理或請管理員更新 care-sharing.sql。"));
    box.append(button("更新授權與歷程",()=>page("review")));
    for (const link of links) {
      const item = node("article",null,"box");
      const who = (names.get(link.clinician)||"醫療帳號")+"（"+link.clinician.slice(0,8)+"）";
      const active = !sampled || Date.parse(link.expires)>store.sharingNow();
      item.append(node("h3",who+" · "+(!sampled?"期限待確認":active?"授權中":"已到期")),
        node("p","授權 "+link.id.slice(0,8)+" · 紀錄範圍 "+(Date.parse(link.since)===0?"最早紀錄":shareDate(link.since))+" 至 "+
          shareDate(link.until_at)+"，授權到 "+shareDate(link.expires)));
      if (active) item.append(button("撤銷授權",async()=>{
        if(ticket!==epoch || !confirm("撤銷 "+who+" 對「"+member()+"」的這筆授權？其他授權與已下載的副本會保留。"))return;
        const removed = await result(db.from("care_links").delete().eq("id",link.id)
          .eq("patient",user.id).select("id").single());
        if (ticket===epoch && removed.id===link.id) page("review");
      }));
      box.append(item);
    }
    if (!events || !allowNew) return;
    box.append(node("h3","新增醫師授權"),
      node("p","請先取得本人同意。預設只分享已建立的紀錄，可在下方「顯示範圍」縮小日期範圍。"));
    const code = node("input");
    code.value = invite;
    code.placeholder = "貼上醫師邀請碼";
    code.setAttribute("aria-label", code.placeholder);
    const panel = node("div");
    code.oninput = () => panel.replaceChildren();
    box.append(
      code,
      button("確認醫師", async () => {
        panel.replaceChildren();
        const token = code.value.trim().split("#invite=").pop();
        const doctor = await result(
          db.rpc("care_lookup_code", { token }).maybeSingle(),
        );
        if (code.value.trim().split("#invite=").pop() !== token) return;
        if (ticket !== epoch || !doctor || doctor.id === user.id) {
          panel.textContent = "查無可連結的醫師。";
          return;
        }
        const duration = select("授權期限", [
          [15, "本次看診（15 分鐘）"],
          ...[1,2,3,4].map(week => [week*10080,week*7+" 天（"+week+" 週）"]),
        ]);
        const outcome = node("p","尚未分享。請按「同意分享所選範圍」並在彈出視窗確認。");
        outcome.setAttribute("role","status");
        const future = node("input");
        future.type = "checkbox";
        const consent = node("label");
        consent.append(future," 另同意分享期限內的新增紀錄（受所選結束日限制）");
        panel.append(
          node("h2", doctor.label + " · " + doctor.id.slice(0, 8)),
          node(
            "p",
            "請先核對身分與下方日期範圍。分享包含照片、量測與日記。醫師可下載副本，撤回後已發出的圖片網址可能短暫有效。",
          ),
          node("p","授權期限"), duration, consent, outcome,
          button("同意分享所選範圍", async () => {
            if (ticket !== epoch) return;
            outcome.textContent = "正在核對伺服器時間…";
            const serverTime = await store.syncSharingClock().catch(()=>null);
            const now = serverTime ?? Date.now();
            if (ticket!==epoch || !outcome.isConnected) return;
            const [start, end] = bounds(now);
            const expires = now + Number(duration.value) * 60000;
            const until = Math.min(
              end,
              future.checked ? expires : now,
            );
            if (
              !Number.isFinite(start) ||
              !Number.isFinite(until) ||
              start > until
            )
              return void (outcome.textContent="請確認日期範圍，尚未送出。");
            const count = rows.filter(r=>r.createdAt>=start && r.createdAt<=until).length;
            if (
              !confirm(
                (serverTime ? "" : "未取得伺服器時間，改用裝置時間。請核對目前台灣時間 "+shareDate(now)+" 及到期時間；若不正確請取消。\n")+
                (count ? "目前有 "+count+" 筆雲端紀錄。" : "目前範圍內沒有雲端紀錄，醫師暫時看不到照片。")+
                "\n同意將「" +
                  member() +
                  "」的照片、量測與日記分享給 " +
                  doctor.label +
                  "？\n" +
                  (start ? shareDate(start) : "最早紀錄") +
                  " 至 " +
                  shareDate(until) +
                  (until>now?"（含新增紀錄）":"（僅已建立的紀錄）") +
                  "\n授權到（台灣時間）" +
                  shareDate(expires),
              )
            )
              return void (outcome.textContent="已取消，未送出授權。");
            if ((serverTime ? store.sharingNow() : Date.now()) >= expires)
              return void (outcome.textContent="確認時間過長，授權未送出，請重新確認。");
            outcome.textContent = "正在儲存授權…";
            try {
              const created = await result(db.from("care_links").insert({
                patient: user.id, member: member(), clinician: doctor.id,
                since: new Date(start).toISOString(),
                until_at: new Date(until).toISOString(),
                expires: new Date(expires).toISOString(),
              }).select("id,patient,clinician,member,expires").single());
              if (ticket !== epoch) return;
              if (!created?.id || created.patient!==user.id || created.clinician!==doctor.id ||
                  created.member!==member()) throw new Error("Missing receipt");
              invite = "";
              const receipt = node("p","分享成功 · 授權中 · 授權 "+created.id.slice(0,8)+
                " · "+doctor.label+"（"+created.clinician.slice(0,8)+"） · "+created.member+
                " · 至 "+shareDate(created.expires)+"（台灣時間）"+"。目前範圍內有 "+count+" 筆雲端紀錄。"+
                (count ? "請醫師核對授權編號。" : "尚無可查看的照片，請確認成員、日期及照片是否已上傳。"));
              receipt.setAttribute("role","status");
              page("review");
              $("access").prepend(receipt);
              receipt.scrollIntoView({block:"center"});
            } catch (error) {
              if (ticket !== epoch) return;
              outcome.textContent = error?.code==="42501" ?
                "授權被拒絕（42501）。請先確認裝置日期與時間為自動設定，再檢查登入帳號及資料庫權限。" :
                "未能確認授權"+(error?.code?"（"+error.code+"）":"")+"。請先按「更新授權與歷程」確認，再決定是否重試。";
              outcome.scrollIntoView({block:"center"});
            }
          }),
        );
      }),
      panel,
    );
  }
  function bounds(now = mode==="personal" ? Date.now() : store.sharingNow()) {
    const n = Number($("period").value);
    const zone = mode==="personal" ? "" : "+08:00";
    if (n === -1)
      return [
        Date.parse($("from").value + "T00:00:00"+zone),
        Date.parse($("to").value + "T23:59:59.999"+zone),
      ];
    return [n ? now - n * day : 0, Infinity];
  }
  function show(data) {
    rows = data;
    $("tools").hidden = false;
    $("csv").hidden = mode === "personal";
    filter();
  }
  const fmt = (v) => (Number.isFinite(v) ? v.toFixed(2) : "—");
  function validColor(r) {
    return typeof r.quality === "string" && r.quality.startsWith("通過") &&
      Number.isFinite(r.measurements?.scleraRed) && Number.isFinite(r.measurements?.scleraYellow);
  }
  function conditions(r) {
    return [
      "裝置　"+(r.device || "未記錄"),
      "光線與畫質　"+(r.captureConditions || "未記錄"),
      "校色　"+(r.calibration || "未記錄"),
      "演算法　"+(r.algorithmVersion || "未記錄"),
    ].join("\n");
  }
  function details(r) {
    const m = r.measurements || {};
    const lines = [
      r.quality,
      conditions(r),
    ];
    for (const [key, title] of [
      ["left", "影像左側"],
      ["right", "影像右側"],
    ]) {
      const eye = m[key + "Eye"];
      const region = m.regionRGB?.[key];
      const rgb = region?.rgb,
        hsv = m.regionHSV?.[key];
      lines.push(
        title +
          " 眼白 L* / a* / b*　" +
          (eye?.reliable
            ? [eye.lStar, eye.aStar, eye.bStar].map(fmt).join(" / ")
            : "無可靠數值"),
      );
      if (rgb && hsv)
        lines.push(
          "眼周 RGB " +
            [rgb.r, rgb.g, rgb.b].map(fmt).join(" / ") +
            "　HSV " +
            [hsv.h, hsv.s, hsv.v].map(fmt).join(" / "),
        );
    }
    lines.push(
      "瞳孔亮度 " +
        fmt(m.pupilBrightness) +
        "　虹膜周邊梯度 " +
        fmt(m.periIrisColor),
    );
    return lines.filter(Boolean).join("\n");
  }
  function setPhoto(img,r) {
    const unavailable = () => {
      img.alt = "照片暫時無法載入，請重新整理。";
      img.removeAttribute("src");
    };
    img.onerror = unavailable;
    img.alt = date(r.createdAt) + " 眼部裁切照片";
    if (r.imageUrl || r.imageData) img.src = r.imageUrl || r.imageData;
    else unavailable();
  }
  function photo(r, full) {
    const card = node("article", null, "box");
    const img = node("img");
    setPhoto(img,r);
    const frame = node("figure");
    const layer = node("div");
    layer.className = "photo-layer";
    layer.append(img);
    frame.append(layer);
    card.append(node("h2", date(r.createdAt)), frame, node("p", summary(r)));
    if (full) {
      const data = node("details");
      data.open = mode !== "personal" || full === "compare";
      data.className="measurement-details";
      const values=trendMeasurement(r);
      data.append(node("summary",values
        ? seriesLabel(r)+" · 眼白 a* "+fmt(values.scleraRed)+" ／ b* "+fmt(values.scleraYellow)
        : "量測不足，未納入趨勢"),
        node("p",mode==="personal" ? conditions(r) : details(r),"small-data"));
      card.append(data);
    }
    if (full && mode !== "personal") {
      if (
        typeof r.overlay === "string" &&
        r.overlay.startsWith("data:image/png;base64,")
      ) {
        const overlay = node("img");
        overlay.alt = "眼部定位線";
        overlay.src = r.overlay;
        overlay.hidden = true;
        layer.append(overlay);
        card.append(
          button("顯示 / 隱藏定位線", () => {
            overlay.hidden = !overlay.hidden;
          }),
        );
      }

    }
    return card;
  }
  function seriesLabel(r){
    const kind=r.visual?.balance?.kind;
    if(kind==="rgbw")return r.visual.balance.reference==="template"?"RGBW 校色（範本估算）":"RGBW 校色";
    if(kind==="temperature"||kind==="white")return "白平衡調整（未做 RGBW 校色）";
    if(!kind && r.calibration==="未校色")return "未校色（手機原色）";
    return "校色狀態未記錄（原始數值）";
  }
  function trendMeasurement(r){
    if(r.visual?.manual || r.located===false || typeof r.quality!=="string" || !r.quality.startsWith("通過"))return null;
    const v=r.visual;
    const m=v?.balance?.kind
      ? v.processed && {scleraRed:v.adjusted?.a,scleraYellow:v.adjusted?.b}
      : r.measurements;
    return Number.isFinite(m?.scleraRed)&&Number.isFinite(m?.scleraYellow)?m:null;
  }
  function trend(host, samples=visible) {
    const groups=new Map();
    let count=0;
    for(const r of samples){
      const measurements=trendMeasurement(r);
      if(!measurements)continue;
      const label=seriesLabel(r);
      if(!groups.has(label))groups.set(label,[]);
      groups.get(label).push({...r,measurements});
      count++;
    }
    host.append(node("h2","個人影像趨勢"),
      node("p","有效量測 "+count+" / "+samples.length+" 筆。未校色也會納入。各組分開繪圖與計算平均，只使用品質通過且眼白 a*、b* 齊全的紀錄。"));
    if(!count)host.append(node("p","目前沒有可繪圖的有效數值。"));
    for(const [label,records] of groups){
      const section=node("section",null,"box");
      section.append(node("h3",label+" · "+records.length+" 筆"));
      drawTrend(section,records.sort((a,b)=>a.createdAt-b.createdAt),label);
      host.append(section);
    }
  }
  function drawTrend(host,records,label){
    if(records.length===1)host.append(node("p","目前僅一筆，先顯示數值點。同組累積兩筆就會連線。"));
    const latestValues=records.at(-1).measurements;
    host.append(node("p","最近一次　a* "+fmt(latestValues.scleraRed)+" ／ b* "+fmt(latestValues.scleraYellow)));
    const contexts = new Set(records.map(r => JSON.stringify([r.device,r.visual?.balance?.kind,r.visual?.balance?.targets,r.visual?.balance?.value,r.algorithmVersion])));
    if (contexts.size>1) host.append(node("p","裝置、校色或演算法資訊不一致，請先比對拍攝條件。"));
    const earlier = records.slice(0, -1).slice(-14);
    if (earlier.length >= 7 && contexts.size===1) {
      const latest = records.at(-1).measurements;
      const diff = (key) =>
        fmt(
          latest[key] -
            earlier.reduce((sum, r) => sum + r.measurements[key], 0) /
              earlier.length,
        );
      host.append(
        node(
          "p",
          "相較前 " +
            earlier.length +
            " 筆個人平均，最新 a* 差 " +
            diff("scleraRed") +
            "，b* 差 " +
            diff("scleraYellow") +
            "。僅供影像比較。",
        ),
      );
    }
    const graph = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    graph.setAttribute("viewBox", "0 0 600 150");
    graph.setAttribute("aria-label", label+"，按時間排列的眼白 a* 和 b* 變化");
    const values = records.flatMap((r) => [
      r.measurements.scleraRed,
      r.measurements.scleraYellow,
    ]);
    const min = Math.min(...values) - (records.length===1 ? 0.5 : 0),
      range = Math.max(1, Math.max(...values) - min);
    graph.setAttribute("role","img");
    for (const y of [10,75,140]) {
      const grid = document.createElementNS(graph.namespaceURI,"path");
      grid.setAttribute("d","M8 "+y+"h584");
      grid.setAttribute("stroke","#c9d9d4");
      graph.append(grid);
    }
    for (const [key, color] of [
      ["scleraRed", "#356965"],
      ["scleraYellow", "#947046"],
    ]) {
      const line = document.createElementNS(graph.namespaceURI, "polyline");
      line.setAttribute("stroke", color);
      line.setAttribute("stroke-width", 4);
      line.setAttribute("fill", "none");
      if (key === "scleraYellow") line.setAttribute("stroke-dasharray", "10 5");
      line.setAttribute(
        "points",
        records
          .map((r, i) =>
            [
              records.length===1 ? 300 : 8 + (i * 584) / (records.length - 1),
              140 - (r.measurements[key] - min) * 130 / range,
            ].join(","),
          )
          .join(" "),
      );
      if(records.length>1)graph.append(line);
      for (let i=0; i<line.points.numberOfItems; i++) {
        const point=line.points.getItem(i);
        const circle=document.createElementNS(graph.namespaceURI,"circle");
        circle.setAttribute("cx",point.x);
        circle.setAttribute("cy",point.y);
        circle.setAttribute("r",records.length>40 ? 2 : 5);
        circle.setAttribute("fill",color);
        const title=document.createElementNS(graph.namespaceURI,"title");
        title.textContent=date(records[i].createdAt)+" · "+fmt(records[i].measurements[key]);
        circle.append(title);
        graph.append(circle);
      }
    }
    host.append(
      node("p",date(records[0].createdAt)+" 至 "+date(records.at(-1).createdAt)),
      node(
        "p",
        "實線 a* ／ 虛線 b*　由舊到新，等距排列。範圍 " +
          fmt(min) +
          " 至 " +
          fmt(min + range),
      ),
      graph,
    );
    const data=node("details",null,"trend-data");
    data.append(node("summary","按日期查看數值與拍攝條件"));
    for(const r of records.slice().reverse()) {
      const entry=node("details");
      entry.append(node("summary",date(r.createdAt)+" · a* "+fmt(r.measurements.scleraRed)+
        " ／ b* "+fmt(r.measurements.scleraYellow)),node("p",conditions(r),"small-data"));
      data.append(entry);
    }
    host.append(data);
  }
  function filter() {
    $("dates").hidden = $("period").value !== "-1";
    const [a, b] = bounds();
    visible = rows.filter((r) => r.createdAt >= a && r.createdAt <= b).sort((x,y)=>y.createdAt-x.createdAt);
    const host = $("comparison"),
      list = $("timeline");
    host.replaceChildren();
    list.replaceChildren();
    $("print").disabled = $("csv").disabled = !visible.length;
    status(
      visible.length
        ? visible.length +
            " 筆 · 依建立時間排列。光線與裝置會影響顏色，請勿據此判斷疾病。"
        : "此範圍沒有紀錄，請檢查日期或先拍照。",
    );
    if (!visible.length) {
      const empty=node("div",null,"empty-state");
      empty.append(node("h2","目前沒有可比較的照片"),node("p","可調整日期範圍，或確認選擇的成員。"));
      if(mode==="personal") empty.append(button("回到眼睛日記",()=>api.go("family")));
      host.append(empty);
      return;
    }
    const charts=node("div",null,"review-charts");
    trend(charts);
    host.append(charts);
    if (visible.length > 1) {
      const choices = visible.map((r, i) => [i, date(r.createdAt)]);
      const left = select("第一張照片", choices),
        right = select("第二張照片", choices);
      const dayOf = r => new Date(r.createdAt).toDateString();
      right.selectedIndex = Math.max(1,visible.findIndex(r=>dayOf(r)!==dayOf(visible[0])));
      const pair = node("div", null, "pair");
      const draw = () =>
        pair.replaceChildren(
          ...[left, right].map((el) => photo(visible[el.selectedIndex], "compare")),
        );
      left.onchange = right.onchange = draw;
      host.append(
        node("h2", "選兩張照片比較"),
        left,
        right,
        button("同步放大 / 還原", () => pair.classList.toggle("zoom")),
        pair,
      );
      draw();

    }
    for (const r of visible) {
      const card = photo(r, true);
      card.querySelector("figure").classList.add("thumb");
      if(mode==="personal") card.append(button("查看分析報告",()=>api.updateReport(r,visible)));
      list.append(card);
    }
  }
  function download() {
    const lines = [
      "created_at,sclera_a,sclera_b,pupil_brightness,peri_iris,trend_group,trend_a,trend_b",
      ...visible.map((r) => {
        const m = r.measurements || {}, trendValues=trendMeasurement(r);
        return [
          new Date(r.createdAt).toISOString(),
          ...[
            validColor(r) ? m.scleraRed : null,
            validColor(r) ? m.scleraYellow : null,
            m.pupilBrightness,
            m.periIrisColor,
          ].map((v) => (Number.isFinite(v) ? v : "")),
          seriesLabel(r), trendValues?.scleraRed??"",trendValues?.scleraYellow??"",
        ].join(",");
      }),
    ];
    const a = node("a");
    a.href = URL.createObjectURL(
      new Blob([lines.join("\r\n")], { type: "text/csv" }),
    );
    a.download = "ColorSafe.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  return {
    init,
    page,
    initial,
    afterLogin,
    account,
    members,
    setPhoto,
    trend,seriesLabel,trendMeasurement,advice,renderAdvice,
    member,
    diary,
    summary,
    clearDiary,
    saved,
    guests,
    saveGuest,
    removeGuest,
    track,
    stop,
    speak,
    prompt: promptHint,
  };
})();
