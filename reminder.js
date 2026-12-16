// Only the time and opt-in flag sync with the user's Supabase account.
// A browser-local delivery stamp suppresses duplicate reminders in other tabs.
(() => {
  const $ = (id) => document.getElementById(id);
  const dialog = $("reminder-dialog"),
    time = $("reminder-time"),
    toggle = $("reminder-enabled");
  const save = $("reminder-save"),
    test = $("reminder-test"),
    status = $("reminder-status");
  const supported =
    window.isSecureContext && typeof Notification === "function";
  const defaults = () => ({ enabled: false, time: "20:00" });
  const client = () => ColorSafeStorage.getClient().auth;
  let owner = null,
    settings = defaults(),
    timer,
    next,
    revision = 0,
    dirty = false,
    busy = false;
  let notice, lastDelivery;
  // Do not assign an old shared-device reminder to whoever signs in first.
  try {
    localStorage.removeItem("colorsafe.daily.v1");
  } catch {}

  function fromUser(user) {
    const pref = user?.user_metadata?.colorsafe_daily;
    return typeof pref?.enabled === "boolean" &&
      /^([01]\d|2[0-3]):[0-5]\d$/.test(pref.time)
      ? { time: pref.time, enabled: pref.enabled }
      : defaults();
  }
  function nextAt(hhmm, now) {
    const [h, m] = hhmm.split(":").map(Number);
    const next = new Date(now);
    next.setHours(h, m, 0, 0);
    if (next.getTime() <= now) next.setDate(next.getDate() + 1);
    return next.getTime();
  }
  function render() {
    $("account-reminder").hidden = !owner;
    for (const b of document.querySelectorAll(".reminder-open")) {
      b.textContent = !owner
        ? "設定每日提醒"
        : settings.enabled
          ? "每日提醒 · " + settings.time
          : "每日提醒 · 已關閉";
    }
    $("reminder-form").hidden = save.hidden = test.hidden = !owner;
    $("reminder-login").hidden = !!owner;
    $("reminder-owner").textContent = owner
      ? "目前帳號 · " + (owner.email || "已登入")
      : "登入後即可儲存自己的提醒時間和開關。";
    $("reminder-toggle-text").textContent = toggle.checked
      ? "每日提醒已開啟"
      : "每日提醒已關閉";
    for (const el of [toggle, time, save, test]) el.disabled = busy;
  }
  function loadForm() {
    dirty = false;
    toggle.checked = settings.enabled;
    time.value = settings.time;
    render();
    status.textContent = !owner
      ? "訪客不會收到每日提醒。"
      : settings.enabled
        ? "每天 " + settings.time + " 提醒。" + permissionNote()
        : "目前未開啟提醒，已選時間為 " + settings.time + "。";
  }
  function permissionNote() {
    return supported && Notification.permission === "granted"
      ? "已允許桌面通知。"
      : "目前只會在網頁內提醒。請允許瀏覽器通知以開啟桌面提醒。";
  }
  function dismiss() {
    $("reminder-banner").hidden = true;
    notice?.close?.();
    notice = null;
  }
  function schedule() {
    clearTimeout(timer);
    if (!owner) return;
    // Refresh other devices' changes periodically, including a remote opt-in.
    timer = setTimeout(
      check,
      settings.enabled
        ? Math.max(250, Math.min(300000, next - Date.now()))
        : 300000,
    );
  }
  function setAccount(user) {
    const changed = owner?.id !== user?.id;
    const pref = fromUser(user);
    if (
      !changed &&
      settings.time === pref.time &&
      settings.enabled === pref.enabled
    )
      return;
    revision++;
    if (changed) {
      dialog.close();
      dirty = busy = false;
      lastDelivery = null;
    }
    owner = user;
    settings = pref;
    dismiss();
    next = nextAt(settings.time, Date.now());
    schedule();
    if (!dirty) loadForm();
    else render();
  }
  async function sync() {
    const token = revision;
    const { data, error } = await client().getUser();
    if (token !== revision || busy) return false;
    if (error || !data.user || data.user.id !== owner?.id)
      throw Error("session");
    setAccount(data.user);
    return token === revision;
  }
  function deliver(isTest) {
    if (!supported || Notification.permission !== "granted") return false;
    try {
      const item = new Notification("ColorSafe EYE-AI", {
        body: isTest ? "測試通知已送達。" : "到了今天的紀錄時間。",
        icon: new URL("colorsafe-logo.webp", document.baseURI).href,
        tag: isTest ? "colorsafe-test" : "colorsafe-daily",
      });
      notice = item;
      item.onclick = () => {
        window.focus();
        item.close();
      };
      item.onerror = () => {
        if (isTest && item === notice)
          status.textContent = "未能試送，請檢查電腦的通知權限。";
      };
      return true;
    } catch {
      return false;
    }
  }
  async function check() {
    if (!owner || busy) return;
    const token = revision;
    let retry = false;
    try {
      if (
        !(await sync()) ||
        token !== revision ||
        !settings.enabled ||
        Date.now() < next
      )
        return;
      const key = "colorsafe.daily.sent." + owner.id;
      const tick = () => {
        if (token !== revision || busy || Date.now() < next) return;
        const stamp = String(next),
          late = Date.now() - next;
        next = nextAt(settings.time, Date.now());
        if (late >= 3600000 || lastDelivery === stamp) return;
        try {
          if (localStorage.getItem(key) === stamp) return;
          localStorage.setItem(key, stamp);
        } catch {}
        lastDelivery = stamp;
        $("reminder-banner").hidden = false;
        deliver(false);
      };
      if (navigator.locks) await navigator.locks.request(key, tick);
      else tick();
    } catch {
      if (token === revision && dialog.open && !dirty)
        status.textContent = "無法同步提醒，請檢查網路與登入狀態。";
      retry = true;
    } finally {
      if (token === revision && !busy) {
        clearTimeout(timer);
        if (retry) timer = setTimeout(check, 60000);
        else schedule();
      }
    }
  }
  async function apply(isTest) {
    if (!owner || busy || (!isTest && !time.reportValidity())) return;
    const id = owner.id,
      pref = { time: time.value, enabled: toggle.checked };
    busy = true;
    render();
    status.textContent = isTest ? "正在試送…" : "正在儲存到帳號…";
    try {
      if (
        (isTest || pref.enabled) &&
        supported &&
        Notification.permission === "default"
      ) {
        try {
          await Notification.requestPermission();
        } catch {}
      }
      if (owner?.id !== id) return;
      if (isTest) {
        status.textContent = deliver(true)
          ? "已試送。試送不會更改每日提醒設定。"
          : "無法試送桌面通知，請檢查瀏覽器與電腦的通知權限。";
        return;
      }
      const auth = client();
      const before = await auth.getUser();
      if (owner?.id !== id || before.error || before.data.user?.id !== id)
        throw Error("session");
      const { data, error } = await auth.updateUser({
        data: { colorsafe_daily: pref },
      });
      if (owner?.id !== id) return;
      if (error || data.user?.id !== id) throw Error("save");
      const stored = fromUser(data.user);
      if (stored.time !== pref.time || stored.enabled !== pref.enabled)
        throw Error("save");
      setAccount(data.user);
      loadForm();
      status.textContent = pref.enabled
        ? "已儲存，每天 " + pref.time + " 提醒。" + permissionNote()
        : "已儲存並關閉提醒。下次可沿用 " + pref.time + "。";
    } catch {
      if (owner?.id === id)
        status.textContent = "無法確認設定已儲存。請檢查網路或重新登入後再試。";
    } finally {
      if (owner?.id === id) {
        busy = false;
        render();
        schedule();
      }
    }
  }
  for (const b of document.querySelectorAll(".reminder-open"))
    b.onclick = () => {
      if (!busy) loadForm();
      dialog.showModal();
      if (owner) check();
    };
  function edit() {
    dirty = true;
    render();
    status.textContent = "尚未儲存，請按「儲存設定」套用變更。";
  }
  toggle.onchange = edit;
  time.oninput = edit;
  save.onclick = () => apply(false);
  test.onclick = () => apply(true);
  $("reminder-login").onclick = () => {
    dialog.close();
    document.querySelector('.nav-link[data-page="account"]').click();
  };
  $("reminder-close").onclick = () => dialog.close();
  $("reminder-dismiss").onclick = dismiss;
  window.addEventListener("pageshow", check);
  window.addEventListener("online", check);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) check();
  });
  window.ColorSafeReminder = { setAccount };
  loadForm();
})();
