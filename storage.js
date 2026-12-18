/* Supabase 私人雲端影像紀錄。必須啟用 Auth、RLS 與 private Storage bucket。 */
(function () {
  let client = null;
  let currentUser = null;
  function getClient() {
    if (client) return client;
    if (!window.supabase || !window.COLORSAFE_SUPABASE_URL || !window.COLORSAFE_SUPABASE_ANON_KEY) {
      throw new Error("尚未設定 Supabase。請先完成 supabase-config.js 與資料庫設定。");
    }
    client = window.supabase.createClient(window.COLORSAFE_SUPABASE_URL, window.COLORSAFE_SUPABASE_ANON_KEY, {
      global: {fetch: async (input, init={})=>{
        if(!String(input).includes("/auth/v1/") || init.signal)return fetch(input,init);
        const controller=new AbortController();
        const timer=setTimeout(()=>controller.abort(),15000);
        try{return await fetch(input,{...init,signal:controller.signal});}
        finally{clearTimeout(timer);}
      }}
    });
    return client;
  }
  async function getUser() {
    const { data, error } = await getClient().auth.getUser();
    if (error) throw error;
    currentUser = data.user;
    return currentUser;
  }
  async function addRecord(record, expectedOwner, allowOriginal=false) {
    const user = await getUser();
    if (!user || user.id !== expectedOwner) throw new Error("請先登入，才能將紀錄同步到帳號。");
    const db = getClient();
    const path = user.id + "/" + crypto.randomUUID() + ".jpg";
    // The optional full file is a separate owner object. Never put its bytes or
    // signed URL in analysis_report, which can be read through care_open.
    const bucket=db.storage.from("eye-images"), uploaded=[];
    async function upload(key,src){
      const file=await (await fetch(src)).blob();
      const {error}=await bucket.upload(key,file,{contentType:file.type||"image/jpeg",upsert:false});
      if(error) throw error;
      uploaded.push(key);
    }
    let data,originalExt;
    try {
      await upload(path,record.imageData);
      if(allowOriginal && record.originalData){
        originalExt=/^data:image\/(jpeg|webp|png);base64,/i.exec(record.originalData)?.[1]?.toLowerCase();
        if(!originalExt) throw Error("原檔格式不支援。");
        await upload(path+".original."+originalExt,record.originalData);
      }
      const result=await db.from("eye_records").insert({
        user_id:user.id,source_name:record.sourceName,quality:record.quality,
        calibration:record.calibration,device:record.device,
        capture_conditions:record.captureConditions,algorithm_version:record.algorithmVersion,
        analysis_report:{member:record.member,diary:record.diary,overlay:record.overlay,
          measurements:record.measurements,screening:record.screening,risk:record.risk,
          located:record.located,visual:record.visual,originalExt},
        image_path:path,created_at:new Date(record.createdAt).toISOString()
      }).select().single();
      if(result.error)throw result.error;
      data=result.data;
    } catch(error) {
      if(uploaded.length)await bucket.remove(uploaded);
      throw error;
    }
    return { ...record, id: data.id, userId: user.id };
  }
  // Clock estimates are for the confirmation UI. Supabase checks access and expiry.
  let clockSample;
  function sharingNow() {
    if (clockSample) {
      const elapsed = performance.now()-clockSample.tick;
      // Sleep may pause the monotonic clock on some platforms.
      if (Math.abs(Date.now()-clockSample.local-elapsed)<5000)
        return clockSample.time+Math.floor(elapsed);
      clockSample = null;
    }
    return Date.now();
  }
  async function syncSharingClock() {
    const estimate = sharingNow();
    if (clockSample && performance.now()-clockSample.tick<60000) return estimate;
    const controller = new AbortController();
    const timeout = setTimeout(()=>controller.abort(),4000);
    try {
      // GET a small same-origin asset. Some proxies drop HEAD or send a cached Age.
      const response = await fetch("./ocean.css?clock="+Date.now()+"-"+Math.random(),{
        cache:"no-store",signal:controller.signal,credentials:"omit",referrerPolicy:"no-referrer"
      });
      const date = Date.parse(response.headers.get("date"));
      const age = Number(response.headers.get("age")||0);
      if(response.ok && Number.isFinite(date) && Number.isSafeInteger(age) && age>=0 && age<=300) {
        clockSample = {time:date+age*1000,tick:performance.now(),local:Date.now()};
        return clockSample.time;
      }
    } catch { /* An unavailable HTTP Date must not prevent a database request. */ }
    finally { clearTimeout(timeout); }
    return clockSample && performance.now()-clockSample.tick<300000 ? sharingNow() : null;
  }
  async function getRecords(link) {
    const user = await getUser();
    const db = getClient();
    if (link && link.clinician !== user.id) throw new Error("授權帳號不符");
    const clock = link ? syncSharingClock() : null;
    const query = link ? db.rpc("care_open", {link_key:link.id})
                       : db.from("eye_records").select("*").eq("user_id",user.id);
    const { data, error } = await query.order("created_at", { ascending: false });
    if (error) throw error;
    if (clock) await clock;
    return await Promise.all((data || []).filter(row=>!link || (row.analysis_report?.member??"我自己")===link.member).map(async row => {
      // A missing file must not hide the other records or their member names.
      let imageUrl = null;
      try {
        const ttl = link ? Math.max(1,Math.min(60,Math.floor((Date.parse(link.expires)-sharingNow())/1000))) : 300;
        const signed = await db.storage.from("eye-images").createSignedUrl(row.image_path,ttl);
        if (!signed.error) imageUrl = signed.data?.signedUrl;
      } catch { /* keep the dated record available for retry */ }
      return {
        id: row.id, createdAt: new Date(row.created_at).getTime(), sourceName: row.source_name,
        quality: row.quality, calibration: row.calibration, imageUrl,
        device:row.device, algorithmVersion:row.algorithm_version,
        imagePath: row.image_path, captureConditions:row.capture_conditions,
        member: row.analysis_report?.member ?? "我自己", diary: row.analysis_report?.diary,
        visual:row.analysis_report?.visual,
        originalPath:!link && ["png","jpeg","webp"].includes(row.analysis_report?.originalExt)
          ? row.image_path+".original."+row.analysis_report.originalExt : null,
        overlay: row.analysis_report?.overlay, measurements: row.analysis_report?.measurements,
        screening: row.analysis_report?.screening, risk: row.analysis_report?.risk, located:row.analysis_report?.located
      };
    }));
  }
  async function originalURL(path) {
    const user=await getUser();
    if(!user || !path.startsWith(user.id+"/") || !/\.original\.(jpeg|png|webp)$/.test(path))throw Error("無法讀取原檔");
    const {data,error}=await getClient().storage.from("eye-images").createSignedUrl(path,60);
    if(error)throw error;
    return data.signedUrl;
  }
  async function deleteRecord(id) {
    const db = getClient();
    const { data, error } = await db.from("eye_records").select("image_path, originalExt:analysis_report->>originalExt").eq("id", id).single();
    if (error) throw error;
    const paths=[data.image_path];
    if(["jpeg","png","webp"].includes(data.originalExt))paths.push(data.image_path+".original."+data.originalExt);
    const { error: removeError } = await db.storage.from("eye-images").remove(paths);
    if (removeError) throw removeError;
    const { error: deleteError } = await db.from("eye_records").delete().eq("id", id);
    if (deleteError) throw deleteError;
  }
  async function clearRecords() {
    const records = await getRecords();
    for (const record of records) await deleteRecord(record.id);
  }
  async function signUp(email, password) {
    const { data, error } = await getClient().auth.signUp({ email, password });
    if (error) throw error;
    return data;
  }
  async function signIn(email, password) {
    const { data, error } = await getClient().auth.signInWithPassword({ email, password });
    if (error) throw error;
    return data;
  }
  async function signInGoogle() {
    if (!isConfigured()) throw new Error("帳號服務尚未載入，請重新整理。");
    // Supabase redirects the browser to a raw error page for disabled providers.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(new URL("/auth/v1/settings", window.COLORSAFE_SUPABASE_URL), {
        headers: { apikey: window.COLORSAFE_SUPABASE_ANON_KEY },
        cache: "no-store",
        signal: controller.signal
      });
      if (!response.ok) throw new Error("無法確認登入設定");
      const settings = await response.json();
      if (settings.external?.google === false) return { disabled: true };
      if (settings.external?.google !== true) throw new Error("無法確認 Google 登入狀態");
    } finally {
      clearTimeout(timer);
    }
    const {data,error}=await getClient().auth.signInWithOAuth({provider:"google",options:{redirectTo:location.origin+location.pathname}});
    if(error)throw error;
    return data;
  }
  async function signOut() {
    const { error } = await getClient().auth.signOut({scope:"local"});
    if (error) throw error;
    currentUser = null;
  }
  async function onAuthStateChange(callback) {
    const db = getClient();
    const { data } = db.auth.onAuthStateChange((event, session) => {
      currentUser = session?.user || null;
      callback(event, currentUser);
    });
    // Supabase Auth emits INITIAL_SESSION, including when signed out.
    return () => data.subscription.unsubscribe();
  }
  function isConfigured() {
    return Boolean(window.supabase && window.COLORSAFE_SUPABASE_URL && window.COLORSAFE_SUPABASE_ANON_KEY);
  }
  window.ColorSafeStorage = { originalURL, sharingNow, syncSharingClock, getClient, addRecord, getRecords, deleteRecord, clearRecords, signUp, signIn, signInGoogle, signOut, onAuthStateChange, isConfigured };
})();
