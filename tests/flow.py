import http.server,threading
server=http.server.ThreadingHTTPServer(("127.0.0.1",0),http.server.SimpleHTTPRequestHandler)
threading.Thread(target=server.serve_forever,daemon=True).start()
from playwright.sync_api import sync_playwright
with sync_playwright() as w:
 b=w.chromium.launch(executable_path=__import__('os').getenv('CHROMIUM'),args=['--no-sandbox','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'])
 p=b.new_page(viewport={'width':390,'height':844})
 p.set_default_timeout(3000)
 err=[]
 p.on('pageerror',lambda e:(err.append(e),print(e)))
 p.route('**/*',lambda r:r.continue_() if r.request.url.startswith('http://127.0.0.1:') else r.abort())
 p.on('dialog',lambda d:d.accept('阿公') if d.type=='prompt' else d.accept())
 p.add_init_script("""window.readings=[];
 Object.defineProperty(window, 'speechSynthesis',{value:{speak:u=>readings.push(u.text),cancel:()=>{}}});
 window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};""")
 p.goto('http://127.0.0.1:'+str(server.server_port))
 p.check('#consent-check')
 p.click('#enter-site')
 def check():
  p.wait_for_timeout(280)
  print(p.locator('.tab-page:visible').get_attribute('id'),p.evaluate('document.body.scrollWidth'))
  assert p.evaluate('document.body.scrollWidth<=innerWidth')

 check()
 p.click('#personal');check()
 p.click('#keep')
 p.click('#add-member');p.click('#capture');check()
 assert p.is_disabled('#start-camera')
 p.check('#voice')
 assert '第1題' in p.evaluate('readings.at(-1)')
 p.check('[name=triage-0][value=yes]')
 p.click('#triage-form button[type=submit]')
 assert p.is_disabled('#start-camera') and '停止拍攝' in p.evaluate('readings.at(-1)')
 for i in range(3):
  p.check(f'[name=triage-{i}][value=no]')
  if i<2:assert f'第{i+2}題' in p.evaluate('readings.at(-1)')
 assert '確認並開始檢測' in p.evaluate('readings.at(-1)')
 p.click('#triage-form button[type=submit]')
 p.wait_for_timeout(350)
 assert '開啟相機' in p.evaluate('readings.at(-1)')
 header=p.locator('.site-header').bounding_box()
 assert header['y']==0
 assert 0 <= p.locator('#camera-frame').bounding_box()['y']-header['height'] <= 25
 assert p.locator('#start-camera').bounding_box()['y'] < 700
 assert p.evaluate('document.activeElement.id')=='start-camera'
 assert p.locator('#triage-form').bounding_box()['y'] < 0
 p.click('#start-camera');p.wait_for_function('document.querySelector("video").videoWidth>0')
 p.click('#take-photo')
 p.click('#diary summary');p.click('#symptoms label:nth-child(2)')
 p.fill('#memo','test<script>')
 p.evaluate("""ColorSafeAnalysis.createRecord=async imageData=>({createdAt:Date.now(),imageData,quality:'通過測試',calibration:'未校色',measurements:{scleraRed:5,scleraYellow:6}})""")
 p.click('#analyze-image');p.wait_for_selector('#page-saved:visible');check()
 p.click('#see-last');p.wait_for_selector('#timeline img');check()
 assert 'test<script>' in p.inner_text('#timeline')
 p.reload();p.wait_for_selector('#member option:nth-child(2)',state='attached')
 p.click('#past');p.wait_for_timeout(100);assert not p.locator('#timeline img').count()
 p.click('#back-home');p.select_option('#member','阿公')
 p.evaluate("""async()=>ColorCare.saveGuest({...((await ColorCare.guests())[0]), createdAt:Date.now()})""")
 p.evaluate("""async()=>{
    const sample=(await ColorCare.guests())[0];
    await ColorCare.saveGuest({...sample,createdAt:Date.now()-86400000,device:"後鏡頭",
      algorithmVersion:"v1",calibration:"未校色",captureConditions:"亮度 120/255",
      measurements:{scleraRed:-15,scleraYellow:35}});
    await ColorCare.saveGuest({...sample,createdAt:Date.now()-172800000,quality:"品質不足"});
 }""")
 p.click('#past');p.wait_for_selector('#comparison svg');check()
 assert "有效量測 3 / 4" in p.inner_text('#comparison')
 assert "後鏡頭" in p.inner_text('#comparison') and "亮度 120" in p.inner_text('#comparison')
 assert p.evaluate("""[...document.querySelectorAll('#comparison polyline')].every(l=>
  l.points.length===3 && [...l.points].every(p=>p.y>=0 && p.y<=150))""")
 p.click('#back-home')
 p.click('#visit');p.wait_for_selector('#comparison img');check()
 assert p.locator('#timeline img').count()==4
 p.select_option('#period','-1');assert not p.locator('#timeline img').count()
 p.click('[data-go=choice]');p.click('#professional');check()
 p.click('#access button');check()
 assert not err
