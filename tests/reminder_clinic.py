"""Desktop notification and clinician controls with a test clock and offline services."""
import http.server
import os
import threading
from playwright.sync_api import sync_playwright, expect

server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), http.server.SimpleHTTPRequestHandler)
threading.Thread(target=server.serve_forever, daemon=True).start()
with sync_playwright() as w:
    browser = w.chromium.launch(executable_path=os.getenv("CHROMIUM"))
    p = browser.new_page(viewport={"width": 1280, "height": 800}, timezone_id="Asia/Taipei")
    p.set_default_timeout(3500)
    p.route("**/*", lambda r: r.continue_() if r.request.url.startswith("http://127.0.0.1:") else r.abort())
    errors = []
    p.on("pageerror", lambda e: errors.append(e))
    p.clock.install(time="2026-12-16T19:49:30+08:00")
    p.add_init_script("""window.sent=[];
      window.Notification=class {
        static permission="default";
        static async requestPermission(){return this.permission="granted"}
        constructor(title,opts){sent.push(opts.tag)}
      };
      const users={}; let user;

      let changed;
      window.supabase={createClient:()=>({
        auth:{
          onAuthStateChange(cb){changed=cb;cb("INITIAL_SESSION",null);return {data:{subscription:{}}}},
          async updateUser({data}){
            if(window.failSave)return {error:{message:"Offline"}};
            user.user_metadata={...user.user_metadata,...data};
            changed("USER_UPDATED",{user});return {data:{user}}
          },
          async signInWithPassword({email}){
            user=users[email]??={id:email,email,user_metadata:{}};
            changed("SIGNED_IN",{user});return {data:{user}}},
          async signOut(opts){window.scope=opts.scope;changed("SIGNED_OUT",null);return {}},
          async getUser(){return {data:{user}}}
        },
        from(table){
          return {
            select(){return this},eq(){return this},order(){return {data:[]}},
            maybeSingle(){return window.verified?{data:{code:"test",label:"測試醫師"}}:{error:{code:"PGRST205"}}},
            then(ok){ok({data:window.grants||[]})}
          }
        }
      })};""")
    p.goto("http://127.0.0.1:"+str(server.server_port))
    p.check("#consent-check")
    p.click("#enter-site")
    assert p.evaluate("Array.from(document.querySelectorAll('.site-logo,.intro-logo')).every(el=>el.naturalWidth===587)")
    p.click("#personal")
    p.click("#family .reminder-open")
    expect(p.locator("#reminder-form")).to_be_hidden()
    p.click("#reminder-login")
    def login(email):
        p.fill("#auth-email",email)
        p.fill("#auth-password","example-only")
        p.click("#auth-sign-in")
        p.click("#account-reminder")
    login("one@example.com")
    expect(p.locator("#reminder-enabled")).not_to_be_checked()
    p.fill("#reminder-time","20:01")
    p.click("#reminder-save")
    expect(p.locator("#reminder-status")).to_contain_text("關閉")
    assert p.evaluate("Notification.permission")=="default"
    p.click("#reminder-test")
    p.check("#reminder-enabled")
    p.click("#reminder-save")
    expect(p.locator("#reminder-status")).to_contain_text("每天 20:01")
    p.click("#reminder-close")
    for _ in range(2):
        p.clock.fast_forward(300000)
        p.wait_for_timeout(100)
    p.clock.fast_forward(31000)
    assert p.evaluate("sent")==["colorsafe-test"]
    p.clock.fast_forward(60000)
    expect(p.locator("#reminder-banner")).to_be_visible()
    assert p.evaluate("sent")==["colorsafe-test","colorsafe-daily"]
    p.click("#reminder-dismiss")
    p.click("#auth-sign-out")
    p.clock.fast_forward(86400000)
    assert p.evaluate("sent.length")==2
    login("two@example.com")
    expect(p.locator("#reminder-enabled")).not_to_be_checked()
    expect(p.locator("#reminder-time")).to_have_value("20:00")
    p.click("#reminder-close")
    p.click("#auth-sign-out")
    login("one@example.com")
    expect(p.locator("#reminder-enabled")).to_be_checked()
    expect(p.locator("#reminder-time")).to_have_value("20:01")
    p.fill("#reminder-time","20:05")
    p.click("#reminder-save")
    expect(p.locator("#reminder-status")).to_contain_text("每天 20:05")
    p.uncheck("#reminder-enabled")
    p.evaluate("window.failSave=true")
    p.click("#reminder-save")
    expect(p.locator("#reminder-status")).to_contain_text("無法確認")
    p.evaluate("window.failSave=false")
    p.click("#reminder-save")
    expect(p.locator("#reminder-status")).to_contain_text("關閉")
    p.click("#reminder-close")
    p.clock.fast_forward(240000)
    assert p.evaluate("sent.length")==2
    p.click("#auth-sign-out")
    login("one@example.com")
    expect(p.locator("#reminder-enabled")).not_to_be_checked()
    expect(p.locator("#reminder-time")).to_have_value("20:05")
    p.click("#reminder-close")
    p.click("#auth-sign-out")
    p.click("[data-go=choice]")
    p.click("#professional")
    for verified in (False,True):
        p.evaluate("value=>window.verified=value",verified)
        p.click("#access button")
        p.fill("#auth-email","user@example.com")
        p.fill("#auth-password","example-only")
        p.click("#auth-sign-in")
        expect(p.locator("#access")).to_contain_text("user@example.com")
        if verified:
            expect(p.locator("#access")).to_contain_text("測試醫師")
            expect(p.locator("#access")).to_contain_text("患者授權 · 0 筆")
            p.evaluate("""window.grants=[{id:"link-id",member:"我自己",patient:"patient",expires:new Date(Date.now()+900000).toISOString()}]""")
            p.clock.fast_forward(11000)
            expect(p.locator("#access")).to_contain_text("患者授權 · 1 筆")
            expect(p.locator("#access")).to_contain_text("授權 link-id")
            p.evaluate("window.grants=[]")
            p.clock.fast_forward(11000)
            expect(p.locator("#access")).to_contain_text("患者授權 · 0 筆")
            expect(p.locator("#doctor-invite-code")).to_have_text("test")
            expect(p.get_by_role("button",name="複製醫師邀請碼")).to_be_visible()
        else:
            expect(p.locator("#review-status")).to_contain_text("care-sharing.sql")
        p.click("#clinic-logout")
        expect(p.locator("#access")).to_contain_text("登入帳號")
        assert p.evaluate("window.scope")=="local"
    assert not errors, errors
    print("Logo, daily reminder, clinician login, authorization and logout passed")
    browser.close()
