window.ImageReview=(()=>{
  const $=id=>document.getElementById(id);
  const element=(tag,text,cls)=>{
    const el=document.createElement(tag);
    if(text) el.textContent=text;
    if(cls) el.className=cls;
    return el;
  };
  const names=["紅","綠","藍","白"];
  const picker=$("pick-image"), mode=$("balance-mode"), viewer=$("photo-viewer");
  const inputs=names.map(name=>{
    const label=element("label",name);
    const input=element("input");
    input.placeholder="#RRGGBB";
    input.maxLength=7;
    input.autocomplete="off";
    input.spellcheck=false;
    input.oninput=invalidate;
    label.append(input);
    $("reference-colors").append(label);
    return input;
  });
  let revision=0,source=null,points=[],corners=null,cursor=null,balance=null,error="";
  const confirm=$("rgbw-confirm"), profile=$("sticker-type");
  const design=["#C43C40","#38AA57","#395BC5","#E8E8E8"];
  let automatic=false,custom=inputs.map(()=>"");
  function invalidate(){
    confirm.checked=false;
    refresh();
  }
  const selecting=()=>corners && corners.length<2;
  const amount=()=>mode.value==="rgbw"?4:mode.value==="white"?1:0;

  function clear(){
    revision++;
    source=null;
    points=[];
    corners=cursor=balance=null;
    error="";
    mode.value="none";
    automatic=confirm.checked=false;
    $("keep-original").checked=false;
    $("warmth").value="0";
    $("image-tools").hidden=true;
    $("download-original").removeAttribute("href");
    picker.width=$("adjusted-image").width=1;
    $("analyze-image").textContent="分析並儲存照片";
  }

  async function load(src,owner,keep) {
    clear();
    const token=revision;
    const img=new Image();
    img.src=src;
    try {await img.decode();} catch {return;}
    if(token!==revision)return;
    source=document.createElement("canvas");
    const factor=Math.min(1,1600/Math.max(img.naturalWidth,img.naturalHeight));
    source.width=picker.width=Math.max(1,Math.round(img.naturalWidth*factor));
    source.height=picker.height=Math.max(1,Math.round(img.naturalHeight*factor));
    source.getContext("2d",{willReadFrequently:true}).drawImage(img,0,0,source.width,source.height);
    $("download-original").href=src;
    $("download-original").download="ColorSafe-original."+(src.match(/^data:image\/(png|webp)/)?.[1]||"jpg");
    $("original-note").textContent="未勾選時，完整原檔僅暫存於本頁，報告保留原色眼部裁切圖。"+
      (owner?"勾選後會另存至個人雲端，醫師分享不包含此原檔。":keep?"勾選後會另存至這台裝置。":"訪客目前僅暫存，請下載原檔以便日後查看。");
    $("image-tools").hidden=false;
    refresh();
    return true;
  }

  function compute(){
    const kind=mode.value;
    if(kind==="none")return null;
    if(kind==="temperature"){
      const value=Number($("warmth").value);
      return value ? {kind,value,label:"手動白平衡（未做 RGBW 校色）",matrix:ColorBalance.warmth(value)} : null;
    }
    if(points.length<amount())throw Error(kind==="white"?
      "請點選同一光線下的白紙或中性灰色，請勿取樣眼白或皮膚。":
      "請點選"+names[points.length]+"色區域中央（"+(points.length+1)+"/4）。");
    const samples=points.map(p=>p.rgb);
    if(kind==="white")return {kind,samples,label:"中性色白平衡（未做 RGBW 校色）",matrix:ColorBalance.white(samples[0])};
    const targets=inputs.map((el,i)=>{
      const value=el.value.trim().replace(/^#/,"");
      if(!/^[0-9a-f]{6}$/i.test(value))throw Error("請填寫"+names[i]+"色塊的六位參考色碼。");
      return value.match(/../g).map(v=>parseInt(v,16));
    });
    const matrix=ColorBalance.rgbw(samples,targets);
    if(!confirm.checked)throw Error("請核對照片上的四色位置，再勾選下方確認框。");
    const reference=profile.value==="template"?"template":"custom";
    const label="RGBW 四點校色（"+(automatic?"自動取樣":"手動取樣")+"，"+
      (reference==="template"?"範本估算":"自訂參考值")+"）";
    return {kind,samples,targets,label,matrix,automatic,reference};
  }

  function draw(){
    if(!source)return;
    const ctx=picker.getContext("2d"),w=picker.width,h=picker.height;
    ctx.clearRect(0,0,w,h);
    ctx.drawImage(source,0,0);
    ctx.lineWidth=Math.max(2,w/360);
    if(corners?.length===2){
      const [a,b]=corners;
      ctx.strokeStyle="#64efc6";
      ctx.strokeRect(a.x*w,a.y*h,(b.x-a.x)*w,(b.y-a.y)*h);
    }
    for(const p of [...points,...(corners||[]),...(cursor?[cursor]:[])]){
      ctx.beginPath();
      ctx.arc(p.x*w,p.y*h,Math.max(5,w/65),0,2*Math.PI);
      ctx.strokeStyle="#203533";ctx.stroke();
      ctx.strokeStyle=p===cursor?"#ffd063":"white";
      ctx.lineWidth/=2;ctx.stroke();ctx.lineWidth*=2;
      if(mode.value==="rgbw" && points.includes(p)){
        const size=Math.max(10,Math.min(w/30,h/24));
        ctx.font="bold "+size+"px sans-serif";
        ctx.textAlign="center";
        const x=Math.min(w-size/2,Math.max(size/2,p.x*w));
        const y=p.y*h>2*size?p.y*h-size*.65:p.y*h+size*1.6;
        ctx.strokeStyle="#203533";ctx.fillStyle="white";
        ctx.strokeText("RGBW"[points.indexOf(p)],x,y);
        ctx.fillText("RGBW"[points.indexOf(p)],x,y);
      }
    }
  }

  function refresh(){
    revision++;
    if(!source)return;
    $("temperature-tools").hidden=mode.value!=="temperature";
    $("warmth-value").textContent=$("warmth").value;
    $("reference-tools").hidden=mode.value!=="rgbw";
    const sticker=mode.value==="rgbw";
    $("use-rgbw").hidden=sticker;
    $("confirm-samples").hidden=!sticker||points.length!==4;
    $("find-rgbw").disabled=!!selecting();
    $("sample-list").textContent=sticker?points.map((p,i)=>names[i]+" ("+p.rgb.join(", ")+")").join(" · "):"";
    picker.hidden=!corners&&!amount();
    $("undo-point").hidden=!(corners?.length||points.length);
    $("manual-crop").textContent=corners?"取消框選，使用自動定位":"手動框選眼部，僅保存照片";
    $("analyze-image").textContent=corners?"儲存手動框選照片":"分析並儲存照片";
    $("crop-hint").textContent=corners?(selecting()?"請在原圖點選眼部範圍的"+(corners.length?"右下角。":"左上角。"):"請確認只框入眼部，框內照片會隨紀錄分享。手動裁切不產生定位、ROI 或量測。"):"";
    balance=null;
    error="";
    try {balance=compute();} catch(e){error=e.message;}
    $("pick-hint").textContent=selecting()?"請只框入眼部。"+$("crop-hint").textContent:error||balance?.label||"";
    if(!picker.hidden)draw();
    $("adjusted-preview").hidden=!balance;
    if(balance){
      const preview=$("adjusted-image");
      const f=Math.min(1,640/source.width,640/source.height);
      preview.width=Math.max(1,Math.round(source.width*f));
      preview.height=Math.max(1,Math.round(source.height*f));
      const ctx=preview.getContext("2d");
      ctx.drawImage(source,0,0,preview.width,preview.height);
      ctx.drawImage(ColorBalance.apply(preview,balance.matrix),0,0);
    }
  }

  function pick(p) {
    if(!source)return;
    cursor=null;
    if(selecting())corners.push(p);
    else if(points.length<amount()) {
      try{
        const rgb=ColorBalance.sample(source.getContext("2d"),Math.floor(p.x*source.width),
          Math.floor(p.y*source.height),mode.value==="white"?3:points.length);
        automatic=confirm.checked=false;
        points.push({...p,rgb});
      }catch(e){$("pick-hint").textContent=e.message;return;}
    }
    refresh();
  }
  picker.onclick=e=>{
    const r=picker.getBoundingClientRect();
    pick({x:(e.clientX-r.left)/r.width,y:(e.clientY-r.top)/r.height});
  };
  picker.onkeydown=e=>{
    if(!["ArrowUp","ArrowDown","ArrowLeft","ArrowRight","Enter"].includes(e.key))return;
    e.preventDefault();
    cursor ||= {x:.5,y:.5};
    if(e.key==="Enter")return pick(cursor);
    const axis=/Left|Right/.test(e.key)?"x":"y";
    const step=e.shiftKey ? .05 : .005;
    cursor[axis]=Math.min(1,Math.max(0,cursor[axis]+(/Left|Up/.test(e.key)?-step:step)));
    draw();
  };
  mode.onchange=()=>{points=[];automatic=false;cursor=null;invalidate();};
  $("use-rgbw").onclick=()=>{
    mode.value="rgbw";mode.onchange();profile.focus();
  };
  profile.onchange=()=>{
    const template=profile.value==="template";
    if(template)custom=inputs.map(el=>el.value);
    inputs.forEach((el,i)=>{
      el.readOnly=template;
      el.value=template?design[i]:custom[i];
    });
    invalidate();
  };
  $("reset-rgbw").onclick=mode.onchange;
  $("find-rgbw").onclick=()=>{
    if(!source || mode.value!=="rgbw" || selecting())return;
    mode.onchange();
    try{
      points=ColorBalance.findSticker(source.getContext("2d"));
      automatic=true;
      refresh();
    }catch(e){$("pick-hint").textContent=e.message;}
  };
  confirm.onchange=refresh;
  $("warmth").oninput=refresh;
  $("manual-crop").onclick=()=>{corners=corners?null:[];refresh();};
  $("undo-point").onclick=()=>{
    if(corners?.length){corners.pop();refresh();}
    else {points.pop();automatic=false;invalidate();}
  };
  $("keep-original").onchange=()=>revision++;
  function options(){
    if(selecting())throw Error("請完成兩個角的框選，或取消框選。");
    if(error)throw Error(error+" 也可選「保留手機原色」直接儲存。");
    return {balance,manual:corners?.slice(),keepOriginal:$("keep-original").checked,revision};
  }

  function close(){
    if(viewer.open)viewer.close();
    $("photo-scroll").replaceChildren();
  }
  $("photo-close").onclick=close;
  viewer.onclose=()=>$("photo-scroll").replaceChildren();
  $("photo-zoom").onclick=()=>{
    const large=$("photo-scroll").classList.toggle("large");
    $("photo-zoom").textContent=large?"還原":"放大兩倍";
  };

  function render(panel,r,fmt){
    const v=r.visual||{},src=r.imageData||r.imageUrl;
    const grid=element("div",null,"image-pair");
    panel.append(grid);
    function tile(title,url,layer,container=grid){
      const fig=element("figure"),button=element("button"),frame=element("span",null,"image-stack");
      button.type="button";
      button.setAttribute("aria-label","放大檢視"+title);
      const caption=element("figcaption",title);
      for(const path of [url,layer].filter(Boolean)){
        const img=element("img");
        img.alt="";
        img.onerror=()=>{
          caption.textContent=title+"（影像載入失敗，請重新開啟紀錄）";
          button.hidden=true;
        };
        img.src=path;
        frame.append(img);
      }
      button.append(frame);
      button.onclick=()=>{
        $("photo-label").textContent=title;
        $("photo-scroll").classList.remove("large");
        $("photo-zoom").textContent="放大兩倍";
        $("photo-scroll").replaceChildren(frame.cloneNode(true));
        viewer.showModal();
      };
      fig.append(button,caption);
      container.append(fig);
    }
    if(src){
      tile(v.manual?"手動框選原圖":"原始眼部影像（未調色裁切）",src);
      if(v.processed && v.balance)tile(v.balance.label,v.processed);
      if(r.located && r.overlay)tile("雙眼定位｜輪廓與虹膜中心",src,r.overlay);
      if(r.located && v.roi)tile("ROI｜實際取樣區域",src,v.roi);
    }else panel.append(element("p","本筆眼部影像無法載入。"));
    if(v.manual)panel.append(element("p","此筆為手動框選紀錄，未執行雙眼定位與 ROI 量測。"));
    if(v.roi && r.located && src)panel.append(element("p","綠色為鞏膜取樣，金色為瞳孔中心估計區，藍色為虹膜內外圈。取樣範圍不代表量測一定有效。"));
    if(v.adjusted && v.processed && v.balance){
      const a=v.adjusted;
      panel.append(element("p","調整後重新量測（僅供對照）｜鞏膜 b* "+fmt(a.b)+"、a* "+fmt(a.a)+"，瞳孔 L* "+fmt(a.pupil)+"，虹膜 ΔL* "+fmt(a.ring)+"。符合品質條件的眼白數值會加入對應的趨勢圖。"));
    }
    if(v.balance?.kind==="rgbw"){
      const info=element("details");
      info.append(element("summary","RGBW 取樣值與參考值（sRGB）"));
      names.forEach((name,i)=>info.append(element("p",name+"　"+v.balance.samples[i].join(", ")+" → "+v.balance.targets[i].join(", "))));
      panel.append(info);
    }
    if(r.originalData || r.originalPath) {
      const original=element("details");
      original.append(element("summary","查看完整原始影像（可能含臉部）"));
      const host=element("div",null,"image-pair");
      original.append(host);
      panel.append(original);
      original.ontoggle=async()=>{
        if(original.open && !host.childElementCount){
          host.textContent="讀取中…";
          try{
            const url=r.originalData||await ColorSafeStorage.originalURL(r.originalPath);
            if(!host.isConnected)return;
            host.replaceChildren();
            tile("完整原始影像",url,null,host);
          }catch{host.textContent="原檔無法載入，請重新展開。";}
        }
      };
    }
  }
  return {clear,load,options,render,close,revision:()=>revision};
})();
