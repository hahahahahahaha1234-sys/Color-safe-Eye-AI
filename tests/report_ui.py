"""Offline UI regression for report rendering, history and responsive navigation."""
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

        def check(name):
            page.wait_for_timeout(300)
            assert page.evaluate("document.body.scrollWidth <= innerWidth"), (name, width)
            assert not errors, errors
            if os.getenv("SCREEN_DIR"):
                page.screenshot(path=f"{os.environ['SCREEN_DIR']}/{name}-{width}.png", full_page=True)
            print(name, width, "OK")

        check("choice")
        page.click("#personal")
        check("family")
        for key in ("home","health","about","research","feedback","account","guide","analysis","history"):
            if page.is_visible("#menu-toggle"):
                page.click("#menu-toggle")
            page.click(f'.nav-link[data-page="{key}"]')
            check(key)
        expect(page.locator("#history-list .empty-state")).to_be_visible()
        page.evaluate("""async () => {
            for(const i of [2,1,0]) await ColorCare.saveGuest({
              member:"我自己",createdAt:Date.now()-i*86400000,located:true,device:"測試",
              quality:i===2?"品質不足":"通過初步品質檢查",calibration:"未校色",
              captureConditions:"眼部影像平均亮度 120/255；清晰度指標 32.1；極端曝光 2.0%",
              measurements:i===2?{}:{scleraRed:0,scleraYellow:5+i,pupilBrightness:25,
                leftEye:{reliable:true,aStar:0,bStar:5},rightEye:{reliable:false,bStar:90}}})
        }""")
        page.click("#refresh-history")
        expect(page.locator(".history-item")).to_have_count(3)
        page.locator(".history-item h3").first.click()
        expect(page.locator("#sclera-red")).to_have_text("0.00")
        expect(page.locator("#iris-color")).to_have_text("無有效數值")
        expect(page.locator("#side-comparison td.missing")).to_have_count(2)
        expect(page.locator("#report-trend polyline")).to_have_count(2)
        check("report")
        page.click("#easy")
        page.click("#larger")
        check("large")
        page.click("#smaller")
        page.click("#easy")
        page.locator("#report .text-link").first.click()
        expect(page.locator("#report-trend")).to_be_empty()
        page.locator(".history-item .btn-primary").last.click()
        expect(page.locator("#sclera-red")).to_have_text("無有效數值")
        expect(page.locator("#report-trend svg")).to_have_count(0)
        check("missing")
        # Use the project logo as an offline upload fixture. No fake AI results.
        if page.is_visible("#menu-toggle"):
            page.click("#menu-toggle")
        page.click('.nav-link[data-page="analysis"]')
        for i in range(3):
            page.check(f'[name="triage-{i}"][value="no"]')
        page.click('#triage-form button[type="submit"]')
        page.set_input_files("#image-upload","colorsafe-logo.webp")
        expect(page.locator("#image-tools")).to_be_visible()
        page.select_option("#balance-mode","temperature")
        page.focus("#warmth")
        page.keyboard.press("ArrowRight")
        page.click("#manual-crop")
        picker=page.locator("#pick-image")
        size=picker.bounding_box()
        for f in (.1,.9):
            picker.click(position={"x":size["width"]*f,"y":size["height"]*f})
        page.click("#analyze-image")
        page.click("#open-saved")
        photos=page.locator("#local-screening > .image-pair figure")
        expect(photos).to_have_count(2)
        check("comparison")
        first,second=[photos.nth(i).bounding_box() for i in range(2)]
        assert (second["y"]>first["y"]) == (width<=700)
        photos.first.locator("button").click()
        expect(page.locator("#photo-viewer")).to_be_visible()
        page.click("#photo-zoom")
        expect(page.locator("#photo-scroll.large")).to_be_visible()
        page.click("#photo-close")
        page.locator("#local-screening details summary").click()
        expect(page.locator("#local-screening details img")).to_have_count(1)
        assert not errors,errors
        page.close()
