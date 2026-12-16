// Device-local reminder. No photos, account identifiers or remote push service.
(() => {
  const $ = (id) => document.getElementById(id);
  const key = "colorsafe.daily.v1";
  const dialog = $("reminder-dialog");
  const time = $("reminder-time");
  const status = $("reminder-status");
  const openers = document.querySelectorAll(".reminder-open");
  const supported =
    window.isSecureContext && typeof Notification === "function";
  let timer;
  function read() {
    try {
      const v = JSON.parse(localStorage.getItem(key));
      return /^([01]\d|2[0-3]):[0-5]\d$/.test(v?.time) &&
        Number.isFinite(v.next)
        ? v
        : null;
    } catch {
      return null;
    }
  }
  function nextAt(hhmm, now) {
    const [h, m] = hhmm.split(":").map(Number);
    const next = new Date(now);
    next.setHours(h, m, 0, 0);
    if (next.getTime() <= now) next.setDate(next.getDate() + 1);
    return next.getTime();
  }
  function render(message) {
    const setting = read();
    for (const b of openers)
      b.textContent = setting ? "每日提醒 · " + setting.time : "設定每日提醒";
    $("reminder-off").hidden = !setting;
    $("reminder-enable").textContent = setting
      ? "更新提醒時間"
      : "開啟每日通知";
    status.textContent =
      message ||
      (setting ? "每天 " + setting.time + " 提醒。" : "每日提醒尚未開啟。");
    if (!supported || Notification.permission === "denied") {
      status.textContent += supported
        ? " 瀏覽器已封鎖通知，請在網站設定中允許通知。"
        : " 此瀏覽器不支援桌面通知。";
      status.textContent += " 可使用網頁內提醒。";
    }
  }
  function deliver(test = false) {
    if (supported && Notification.permission === "granted") {
      try {
        const notice = new Notification("ColorSafe EYE-AI", {
          body: test ? "測試通知已送達。" : "到了今天的紀錄時間。",
          icon: new URL("colorsafe-logo.webp", document.baseURI).href,
          tag: test ? "colorsafe-test" : "colorsafe-daily",
        });
        notice.onclick = () => {
          window.focus();
          notice.close();
        };
        notice.onerror = () => {
          if (test) render("桌面通知未送達，請檢查系統通知權限。");
        };
        return true;
      } catch {}
    }
    return false;
  }
  function schedule() {
    clearTimeout(timer);
    const setting = read();
    if (!setting) return;
    // Periodic recheck also handles foregrounding a suspended tab.
    timer = setTimeout(
      check,
      Math.max(250, Math.min(60000, setting.next - Date.now())),
    );
  }
  function tick() {
    const setting = read(),
      now = Date.now();
    if (setting && setting.next <= now) {
      const late = now - setting.next;
      setting.next = nextAt(setting.time, now);
      try {
        localStorage.setItem(key, JSON.stringify(setting));
      } catch {
        render("無法保存設定，請允許此網站使用本機儲存空間。");
        return;
      }
      if (late < 3600000) {
        $("reminder-banner").hidden = false;
        deliver();
      }
    }
    schedule();
  }
  function check() {
    if (navigator.locks) navigator.locks.request(key, tick).catch(tick);
    else tick();
  }
  async function enable(test) {
    if (!test && !time.reportValidity()) return;
    const chosen = time.value;
    const controls = dialog.querySelectorAll("button,input");
    controls.forEach((el) => (el.disabled = true));
    try {
      if (supported && Notification.permission === "default") {
        try {
          await Notification.requestPermission();
        } catch {}
      }
      if (test) {
        render(
          deliver(true)
            ? "已試送，請查看電腦通知中心。"
            : "無法試送桌面通知，請檢查瀏覽器與電腦的通知權限。",
        );
        return;
      }
      const next = nextAt(chosen, Date.now());
      localStorage.setItem(key, JSON.stringify({ time: chosen, next }));
      schedule();
      const kind =
        supported && Notification.permission === "granted"
          ? "桌面通知"
          : "網頁內提醒";
      render(
        "已開啟" +
          kind +
          "。下次提醒為 " +
          new Date(next).toLocaleString("zh-TW", {
            month: "numeric",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
            hour12: false,
          }) +
          "。",
      );
    } catch {
      render("無法保存設定，請確認瀏覽器允許本機儲存。");
    } finally {
      controls.forEach((el) => (el.disabled = false));
    }
  }
  for (const b of openers)
    b.onclick = () => {
      time.value = read()?.time || "20:00";
      render();
      dialog.showModal();
    };
  $("reminder-enable").onclick = () => enable(false);
  $("reminder-test").onclick = () => enable(true);
  $("reminder-close").onclick = () => dialog.close();
  $("reminder-dismiss").onclick = () => ($("reminder-banner").hidden = true);
  $("reminder-off").onclick = () => {
    try {
      localStorage.removeItem(key);
    } catch {
      render("無法關閉，請檢查瀏覽器設定。");
      return;
    }
    $("reminder-banner").hidden = true;
    schedule();
    render("已關閉每日提醒。");
  };
  window.addEventListener("storage", (e) => {
    if (e.key === key || e.key === null) {
      render();
      schedule();
    }
  });
  window.addEventListener("pageshow", check);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) check();
  });
  render();
  check();
})();
