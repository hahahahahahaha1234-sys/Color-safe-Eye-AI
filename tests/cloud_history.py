"""Two isolated browsers with a synthetic account and a missing storage object."""
import http.server, os, threading
from playwright.sync_api import sync_playwright, expect

server = http.server.ThreadingHTTPServer(("127.0.0.1",0),http.server.SimpleHTTPRequestHandler)
threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as w:
    b=w.chromium.launch(executable_path=os.getenv("CHROMIUM"))
    for device in range(2):
        p=b.new_page(viewport={"width":390,"height":844})
        p.set_default_timeout(4000)
        p.route("**/*",lambda r:r.continue_() if r.request.url.startswith("http://127.0.0.1:") else r.abort())
        p.on("dialog",lambda d:d.accept())
        p.add_init_script("""const user={id:"owner",email:"test@example.org",user_metadata:{}};
        const records=["我自己","家人"].map((member,i)=>({id:i,user_id:user.id,
          created_at:"2026-12-16T10:00:00Z",image_path:String(i),analysis_report:{member}}));
        window.supabase={createClient:()=>({
          auth:{onAuthStateChange(cb){cb("INITIAL_SESSION",{user});return {}},getUser(){return {data:{user}}}},
          storage:{from:()=>({createSignedUrl:path=>path==="0"?{error:{message:"missing"}}:
            {data:{signedUrl:"/colorsafe-logo.webp"}}})},
          from(){return {select(){return this},eq(key,id){
            if(key!=="user_id"||id!=="owner")throw Error("Wrong account");return this},
            order(){return {data:records}}}}
        })};""")
        p.goto("http://127.0.0.1:"+str(server.server_port))
        p.check("#consent-check")
        p.click("#enter-site")
        p.click("#personal")
        p.click("#past")
        expect(p.locator("#access")).to_contain_text("共 2 筆")
        expect(p.locator("#timeline img")).to_have_attribute("alt","照片暫時無法載入，請重新整理。")
        p.get_by_label("切換紀錄成員").select_option("家人")
        p.wait_for_function("document.querySelector('#timeline img')?.naturalWidth>0")
        expect(p.locator("#review-title")).to_contain_text("家人")
        if device==0:
            p.evaluate("""async()=>ColorCare.saveGuest({member:"家人",createdAt:Date.now(),imageData:"data:image/jpeg;base64,AA=="})""")
            p.evaluate("""()=>{window.uploaded=[]; ColorSafeStorage.addRecord=async(r,owner)=>{uploaded.push(owner);return r}}""")
            p.get_by_text("找回這台裝置的訪客照片").click()
            assert p.evaluate("uploaded.length")==0
            p.get_by_text("複製到我的帳號").click()
            assert p.evaluate("uploaded")==["owner"]
        p.close()
    b.close()
