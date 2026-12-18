"""Offline database consent, member isolation and chart checks."""
import http.server
import os
import threading
from playwright.sync_api import sync_playwright, expect

server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), http.server.SimpleHTTPRequestHandler)
threading.Thread(target=server.serve_forever, daemon=True).start()

with sync_playwright() as w:
    browser = w.chromium.launch(executable_path=os.getenv("CHROMIUM"))
    for width in (390, 768, 1440):
        page = browser.new_page(viewport={"width":width, "height":900})
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.route("**/*", lambda r: r.continue_() if r.request.url.startswith("http://127.0.0.1:") else r.abort())
        page.set_default_timeout(5000)
        page.goto("http://127.0.0.1:" + str(server.server_port))
        page.check("#consent-check")
        page.click("#enter-site")

        page.click('#choice [data-go="database"]')
        expect(page.locator("#page-database")).to_be_visible()
        page.reload()
        expect(page.locator("#page-database")).to_be_visible()
        page.click("#back-home")
        page.click('#family [data-go="database"]')
        expect(page.locator("#page-database")).to_be_visible()
        page.click("#back-home")
        requests=[]
        def reference(route):
            requests.append(route.request.url)
            route.fulfill(json={"schema":"colorsafe-reference/1","source":"conjunctiva","version":"yxwjgcndg2.1","count":5,"metrics":{"brightness":{"n":5,"median":115,"q25":100,"q75":132}}})
        page.route("**/references/conjunctiva.json",reference)
        def visit(key):
            if page.is_visible("#menu-toggle"):
                page.click("#menu-toggle")
            page.click(f'.nav-link[data-page="{key}"]')
        visit("database")
        expect(page.locator("#reference-state")).to_contain_text("尚無紀錄")
        expect(page.locator("#compare-references")).to_be_disabled()
        page.evaluate("""async () => {
          for (let i=0;i<10;i++) await ColorCare.saveGuest({member:i===0?'其他':'我自己',
            createdAt:Date.now()-i*86400000,located:true,quality:'通過',visual:{brightness:110+i},measurements:{}})
        }""")
        visit("history")
        page.locator(".history-item h3").nth(1).click()
        page.click("#open-database")
        expect(page.locator("#reference-record")).to_have_value("1")
        expect(page.locator("#reference-record option")).to_have_count(9)
        consent=page.locator("#reference-consent")
        run=page.locator("#compare-references")
        expect(run).to_be_disabled()
        consent.check()
        assert not requests
        run.click()
        expect(page.locator("#reference-cards circle")).to_have_count(7)
        expect(page.locator("#reference-cards polyline")).to_have_count(1)
        assert page.evaluate("document.body.scrollWidth <= innerWidth"),width
        consent.uncheck()
        expect(page.locator("#reference-cards svg")).to_have_count(0)
        expect(run).to_be_disabled()
        consent.check()
        page.select_option("#reference-record","8")
        expect(consent).not_to_be_checked()
        consent.check()
        run.click()
        expect(page.locator("#reference-cards circle")).to_have_count(1)
        visit("history")
        expect(page.locator("#reference-cards")).to_be_empty()
        assert len(requests)==2 and not errors,(requests,errors)
        print(width,"OK")
        page.close()
