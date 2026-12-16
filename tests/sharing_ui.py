"""Exercise consent and audit screens with a synthetic signed-in family account."""
import http.server, os, threading
from playwright.sync_api import sync_playwright, expect

server = http.server.ThreadingHTTPServer(("127.0.0.1",0),http.server.SimpleHTTPRequestHandler)
threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as w:
    browser=w.chromium.launch(executable_path=os.getenv("CHROMIUM"))
    p=browser.new_page(viewport={"width":390,"height":844})
    p.set_default_timeout(3500)
    p.route("**/*",lambda r:r.continue_() if r.request.url.startswith("http://127.0.0.1:") else r.abort())
    prompts=[]
    p.on("dialog",lambda d:(prompts.append(d.message),d.accept()))
    p.add_init_script("window.realNow=Date.now; Date.now=()=>realNow()-15*3600000")
    p.add_init_script("""const user={id:"patient",email:"test@example.org",user_metadata:{}};
    window.links=[];window.events=[];
    window.log=function log(action){
      events.unshift({action,clinician:"doctor",label:"測試醫師",occurred_at:new Date().toISOString(),
        link_id:"link-id",record_ids:action==="read"?["sample"]:[]})
    }
    window.supabase={createClient:()=>({
      auth:{onAuthStateChange(cb){cb("INITIAL_SESSION",{user});return {}},
        getUser(){return {data:{user}}}},
      rpc(){return {maybeSingle(){return {data:{id:"doctor",label:"測試醫師"}}}}},
      from(table){return {
        select(){return this},eq(){return this},order(){return this},limit(){return this},
        then(ok){ok({data:table==="care_events"?events:table==="care_links"?links:[]})},
        insert(l){this.pending=l;return this},
        delete(){return this},single(){
          if(this.pending){
            if(window.fail)return {error:{code:"42501"}};
            links.push({...this.pending,id:"link-id"});log("grant");return {data:links[0]}
          }
          log("revoke");return {data:links.pop()}}
      }}
    })};""")
    p.goto("http://127.0.0.1:"+str(server.server_port))
    p.check("#consent-check")
    p.click("#enter-site")
    p.click("#personal")
    p.click("#visit")
    expect(p.locator("#access")).to_contain_text("裝置時間與伺服器不一致")
    p.fill("#access input","token")
    p.get_by_text("確認醫師",exact=True).click()
    assert p.locator("#period option").evaluate_all("opts=>opts.map(o=>o.value)")[:4]==["7","14","21","28"]
    assert p.get_by_label("授權期限",exact=True).locator("option").evaluate_all("opts=>opts.map(o=>o.value)")==["15","10080","20160","30240","40320"]

    assert not p.is_checked("#access input[type=checkbox]")
    p.evaluate("window.fail=true")
    p.get_by_role("button", name="同意分享所選範圍").click()
    expect(p.locator("#access")).to_contain_text("42501")
    assert not p.evaluate("links.length")
    p.evaluate("window.fail=false")
    p.get_by_role("button", name="同意分享所選範圍").click()
    expect(p.locator("#access")).to_contain_text("分享成功 · 授權中 · 授權 link-id")
    expect(p.locator("#access")).to_contain_text("尚無可查看的照片")
    expect(p.locator("#access")).to_contain_text("授權中")
    assert "最早紀錄" in prompts[-1] and "1970" not in prompts[-1] and "台灣時間" in prompts[-1]
    assert p.evaluate("Date.parse(links[0].expires)-Date.parse(links[0].until_at)===900000")
    assert p.evaluate("Math.abs(Date.parse(links[0].expires)-realNow()-900000)<5000")
    p.evaluate('log("read")')
    p.get_by_text("更新授權與歷程").click()
    p.locator("#access summary").first.click()
    expect(p.locator("#access")).to_contain_text("讀取 1 筆紀錄")
    p.get_by_role("button",name="撤銷授權").click()
    expect(p.locator("#access button",has_text="撤銷授權")).to_have_count(0)
    assert p.evaluate("events.map(e=>e.action).join()")== "revoke,read,grant"
    assert p.evaluate("document.body.scrollWidth<=innerWidth")
    # Restore the normal device time, then simulate an unavailable server clock.
    p.evaluate("Date.now=window.realNow")
    p.route("**/ocean.css?clock=*",lambda r:r.abort())
    p.get_by_text("更新授權與歷程").click()
    expect(p.locator("#access")).to_contain_text("目前使用裝置時間")
    p.fill("#access input","token")
    p.get_by_text("確認醫師",exact=True).click()
    p.get_by_label("授權期限",exact=True).select_option("10080")
    p.check("#access input[type=checkbox]")
    p.get_by_role("button", name="同意分享所選範圍").click()
    expect(p.locator("#access")).to_contain_text("分享成功 · 授權中")
    assert "改用裝置時間" in prompts[-1] and "含新增紀錄" in prompts[-1]
    assert p.evaluate("links[0].expires===links[0].until_at")
    assert p.evaluate("Math.abs(Date.parse(links[0].expires)-Date.now()-604800000)<5000")
    browser.close()
