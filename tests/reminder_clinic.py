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
    p.clock.install(time="2026-12-16T19:59:30+08:00")
    p.add_init_script("""window.sent=[];
      window.Notification=class {
        static permission="default";
        static async requestPermission(){return this.permission="granted"}
        constructor(title,opts){sent.push(opts.tag)}
      };
      const user={id:"test",email:"user@example.com"};
      let changed;
      window.supabase={createClient:()=>({
        auth:{
          onAuthStateChange(cb){changed=cb;cb("INITIAL_SESSION",null);return {data:{subscription:{}}}},
          async signInWithPassword(){changed("SIGNED_IN",{user});return {data:{user}}},
          async signOut(opts){window.scope=opts.scope;changed("SIGNED_OUT",null);return {}},
          async getUser(){return {data:{user}}}
        },
        from(table){
          return {
            select(){return this},eq(){return this},order(){return {data:[]}},
            maybeSingle(){return window.verified?{data:{code:"test",label:"測試醫師"}}:{error:{code:"PGRST205"}}},
            gt(){return {data:[]}}
          }
        }
      })};""")
    p.goto("http://127.0.0.1:"+str(server.server_port))
    p.check("#consent-check")
    p.click("#enter-site")
    assert p.evaluate("Array.from(document.querySelectorAll('.site-logo,.intro-logo')).every(el=>el.naturalWidth===587)")
    p.click("#personal")
    p.click("#family .reminder-open")
    p.click("#reminder-test")
    p.click("#reminder-enable")
    p.click("#reminder-close")
    p.clock.fast_forward(31000)
    expect(p.locator("#reminder-banner")).to_be_visible()
    assert p.evaluate("sent")==["colorsafe-test","colorsafe-daily"]
    p.click("#reminder-dismiss")
    p.clock.fast_forward(60000)
    assert p.evaluate("sent.length")==2
    p.click("#family .reminder-open")
    p.click("#reminder-off")
    p.click("#reminder-close")
    p.clock.fast_forward(86400000)
    assert p.evaluate("sent.length")==2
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
        else:
            expect(p.locator("#review-status")).to_contain_text("care-sharing.sql")
        p.click("#clinic-logout")
        expect(p.locator("#access")).to_contain_text("登入帳號")
        assert p.evaluate("window.scope")=="local"
    assert not errors, errors
    print("Logo, daily reminder, clinician login, authorization and logout passed")
    browser.close()
