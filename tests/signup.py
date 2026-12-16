"""Mobile signup regression. Set SUPABASE_JS to a local Supabase JS v2 UMD bundle."""
import http.server
import os
import threading
from playwright.sync_api import sync_playwright, expect

server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), http.server.SimpleHTTPRequestHandler)
threading.Thread(target=server.serve_forever, daemon=True).start()
with sync_playwright() as w:
    browser = w.chromium.launch(executable_path=os.getenv("CHROMIUM"))
    page = browser.new_page(viewport={"width": 375, "height": 740}, has_touch=True)
    page.set_default_timeout(3500)
    errors, attempts = [], []
    page.on("pageerror", lambda e: errors.append(e))

    settings = [False, None, True]

    def handle(route):
        url = route.request.url
        if url.startswith("http://127.0.0.1:"): return route.continue_()
        if "supabase-js@2" in url:
            route.fulfill(path=os.environ["SUPABASE_JS"], content_type="application/javascript")
        elif "/auth/v1/settings" in url:
            enabled = settings.pop(0)
            if enabled is None:
                route.abort()
            else:
                route.fulfill(json={"external": {"google": enabled}}, headers={"Access-Control-Allow-Origin": "*"})
        elif "/auth/v1/signup" in url:
            attempts.append(route)
        else:
            route.abort()

    page.route("**/*", handle)
    page.goto("http://127.0.0.1:"+str(server.server_port))
    page.check("#consent-check")
    page.tap("#enter-site")
    page.tap("#personal")
    page.tap('#family a[href="#account"]')
    msg = page.locator("#auth-message")
    page.tap("#auth-google")
    expect(msg).to_contain_text("尚未啟用 Google")
    expect(page.locator("#auth-sign-up")).to_be_enabled()
    page.tap("#auth-google")
    expect(msg).to_contain_text("暫時無法連線")
    expect(page.locator("#auth-google")).to_be_enabled()
    page.tap("#auth-sign-up")
    expect(msg).to_contain_text("電子郵件")
    page.fill("#auth-email", "test@example.com")
    page.fill("#auth-password", "123")
    page.tap("#auth-sign-up")
    expect(msg).to_contain_text("8 個字元")
    assert not attempts
    page.fill("#auth-password", "example-only")
    page.tap("#auth-sign-up")
    expect(msg).to_contain_text("正在建立")
    expect(page.locator("#auth-sign-up")).to_be_disabled()
    page.wait_for_timeout(200)
    attempts[0].fulfill(status=429, json={"message":"rate limit"}, headers={"Access-Control-Allow-Origin":"*"})
    expect(msg).to_contain_text("要求次數過多")
    page.tap("#auth-sign-up")
    page.wait_for_timeout(200)
    attempts[1].fulfill(json={"id":"test","email":"test@example.com","identities":[]}, headers={"Access-Control-Allow-Origin":"*"})
    expect(msg).to_contain_text("驗證信")
    expect(msg).to_be_in_viewport()
    expect(page.locator("#auth-password")).to_have_value("")
    assert not errors and len(attempts)==2
    page.evaluate("""() => {
        ColorSafeStorage.getClient().auth.signInWithOAuth = async args => {
            window.oauthArgs = args;
            return {data:{provider:args.provider}};
        };
    }""")
    page.tap("#auth-google")
    expect(msg).to_contain_text("正在開啟 Google")
    assert page.evaluate("window.oauthArgs.provider === 'google' && window.oauthArgs.options.redirectTo === location.origin + location.pathname")
    assert not settings and not errors
    print("Signup and Google OAuth checks passed")
    browser.close()
