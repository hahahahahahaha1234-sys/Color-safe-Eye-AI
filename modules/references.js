(function(root){
  "use strict";
  const sources={
    eyehealer:["EyeHealer","裂隙燈前眼部影像","https://academic.oup.com/pcm/article/4/2/85/6255429"],
    sbvpi:["SBVPI","眼白與虹膜研究影像","https://sclera.fri.uni-lj.si/datasets.html"],
    conjunctiva:["Eye Conjunctiva Segmentation","手機下眼瞼結膜影像，僅比較拍攝條件","https://data.mendeley.com/datasets/yxwjgcndg2/1"]
  };
  const metrics={
    brightness:["平均亮度",0,255,""],
    clipped:["極端曝光比例",0,100,"%"],
    aStar:["眼白 a*",-128,127,""],
    bStar:["眼白 b*",-128,127,""]
  };
  function readings(record){
    const m=record.measurements||{},v=record.visual||{};
    if(!record.located || v.manual)return {};
    const values={brightness:v.brightness,clipped:v.clipped};
    if(record.quality?.startsWith("通過") && m.leftEye?.reliable && m.rightEye?.reliable){
      const color=v.balance?.kind ? v.processed && v.adjusted : {a:m.scleraRed,b:m.scleraYellow};
      values.aStar=color?.a;
      values.bStar=color?.b;
    }
    return values;
  }
  function compare(id,report,data){
    if(!Object.hasOwn(sources,id) || data?.schema!=="colorsafe-reference/1" ||
       data.source!==id || typeof data.version!=="string" || !data.version.trim() ||
       data.version.length>80 || !Number.isSafeInteger(data.count) || data.count<1 ||
       !data.metrics || (id==="conjunctiva" && data.version!=="yxwjgcndg2.1"))
      throw Error("format");
    const rows=[];
    for(const [key,[title,min,max,unit]] of Object.entries(metrics)){
      const ref=data.metrics[key];
      if(!ref)continue;
      const color=key==="aStar" || key==="bStar";
      if(color && (id==="conjunctiva" || data.colorRegion!=="sclera-srgb-d65"))continue;
      if(!Number.isSafeInteger(ref.n) || ref.n<1 || ref.n>data.count ||
         ![ref.q25,ref.median,ref.q75].every(v=>Number.isFinite(v)&&v>=min&&v<=max) ||
         ref.q25>ref.median || ref.median>ref.q75)throw Error("format");
      const value=report[key];
      if(!Number.isFinite(value)||value<min||value>max)continue;
      rows.push({key,title,value,unit,median:ref.median,lo:ref.q25,hi:ref.q75,n:ref.n,diff:value-ref.median});
    }
    return rows;
  }

  // The only network input is a configured reference URL, never a user's record.
  async function fetchSummary(url,signal){
    const target=new URL(url,document.baseURI);
    if(target.username || target.password || target.search || target.hash ||
      (target.protocol!=="https:" && !(target.protocol==="http:" && ["localhost","127.0.0.1"].includes(target.hostname))))
      throw Error("config");
    const res=await fetch(target.href,{method:"GET",credentials:"omit",redirect:"error",
      referrerPolicy:"no-referrer",cache:"no-store",signal});
    if(res.status===401||res.status===403)throw Error("access");
    if(res.status===404)throw Error("pending");
    if(!res.ok)throw Error("network");
    if(!res.headers.get("content-type")?.includes("json"))throw Error("format");
    const reader=res.body.getReader(),decoder=new TextDecoder();
    let size=0,body="";
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>65536){await reader.cancel();throw Error("format");}
      body+=decoder.decode(value,{stream:true});
    }
    try{return JSON.parse(body+decoder.decode());}catch{throw Error("format");}
  }

  function plot(block,row,history,node){
    const [,min,max]=metrics[row.key];
    const points=history.map(record=>{
      const value=readings(record)[row.key];
      return {value,date:new Date(record.createdAt)};
    }).filter(p=>Number.isFinite(p.value)&&p.value>=min&&p.value<=max&&Number.isFinite(+p.date));
    if(!points.length)return;
    const svg=(tag,attrs)=>{
      const el=document.createElementNS("http://www.w3.org/2000/svg",tag);
      for(const [key,value] of Object.entries(attrs))el.setAttribute(key,value);
      return el;
    };
    const graph=svg("svg",{viewBox:"0 0 260 140",role:"img","aria-label":row.title+"，依紀錄順序排列，詳細數值見下方"});
    const values=points.map(p=>p.value);
    const low=Math.min(row.lo,...values),high=Math.max(row.hi,...values);
    const y=v=>high===low?55:94-78*(v-low)/(high-low);
    const x=i=>points.length===1?130:28+204*i/(points.length-1);
    const line=(value)=>svg("line",{x1:8,x2:252,y1:y(value),y2:y(value),stroke:"#886633","stroke-dasharray":"6 4","stroke-width":2});
    graph.append(line(row.median));
    if(points.length>1)graph.append(svg("polyline",{points:values.map((v,i)=>x(i)+","+y(v)).join(" "),stroke:"#477C78",fill:"none","stroke-width":3}));
    const details=node("details","");
    details.append(node("summary","查看各筆數值（"+points.length+" 筆）"));
    points.forEach(({date,value},i)=>{
      graph.append(svg("circle",{cx:x(i),cy:y(value),r:4.5,fill:"#293B3A"}));
      if(!i||i===points.length-1){
        const label=svg("text",{x:x(i),y:124,"text-anchor":"middle",fill:"#293B3A","font-size":15});
        label.textContent=(date.getMonth()+1)+"/"+date.getDate();
        graph.append(label);
      }
      details.append(node("p",date.toLocaleString("zh-TW",{hour12:false})+" · "+value.toFixed(2)+row.unit));
    });
    block.append(graph,details);
  }

  let dispose=()=>{};
  function clear(){dispose();dispose=()=>{};}
  function mount(record,history=[record]){
    clear();
    const host=document.getElementById("reference-cards");
    const button=document.getElementById("compare-references");
    const consent=document.getElementById("reference-consent");
    const values=readings(record),controllers=new Set();
    const links=root.ColorSafeReferenceURLs||{};
    const node=(tag,text)=>{
      const el=document.createElement(tag);
      el.textContent=text;
      return el;
    };
    const jobs=[];
    for(const [id,[name,desc,href]] of Object.entries(sources)){
      const card=document.createElement("article"),status=node("p","");
      status.setAttribute("role","status");
      const link=node("a","查看資料來源 ↗");
      Object.assign(link,{href,target:"_blank",rel:"noopener noreferrer"});
      const output=document.createElement("div");
      card.append(node("h5",name),node("small",desc),status,output,link);
      if(id==="conjunctiva")card.append(node("small","Rahman 等，Mendeley Data V1，CC BY 4.0。統計值由原圖計算。"));
      host.append(card);
      if(!links[id]){
        status.textContent=id==="conjunctiva"?"未設定參考資料":"待授權，尚未啟用";
        continue;
      }
      const available=Object.keys(metrics).some(k=>Number.isFinite(values[k]) &&
        (id!=="conjunctiva" || ["brightness","clipped"].includes(k)));
      if(!available){status.textContent="這筆紀錄沒有可比較的數值。";continue;}
      status.textContent="尚未比對";
      jobs.push(async()=>{
        output.replaceChildren();
        status.textContent="正在讀取參考資料…";
        const controller=new AbortController();
        controllers.add(controller);
        const timer=setTimeout(()=>controller.abort(),12000);
        try{
          const data=await fetchSummary(links[id],controller.signal);
          if(!card.isConnected)return;
          const rows=compare(id,values,data);
          status.textContent=rows.length?"版本 "+data.version+" · "+data.count+" 張影像":"沒有相同部位或可比較的數值。";
          for(const row of rows){
            const f=x=>x.toFixed(2)+row.unit;
            const delta=(row.diff>0?"+":"")+row.diff.toFixed(2)+(row.unit?" 個百分點":"");
            const block=document.createElement("div");
            block.append(node("strong",row.title+"　"+f(row.value)),
              node("p","參考中位數 "+f(row.median)+"，差值 "+delta),
              node("small","中間 50% 範圍 "+f(row.lo)+" 至 "+f(row.hi)+"（"+row.n+" 張）"));
            plot(block,row,history,node);
            output.append(block);
          }
        }catch(e){
          if(!card.isConnected)return;
          const errors={access:"未獲授權，無法讀取。",pending:"尚未匯入參考資料。",format:"資料來源、版本或格式不符，未比對。",config:"參考資料網址設定有誤。"};
          status.textContent=controller.signal.aborted?"連線逾時，請重試。":errors[e.message]||"無法連線，請稍後重試。";
        }finally{clearTimeout(timer);controllers.delete(controller);}
      });
    }
    consent.checked=false;
    consent.disabled=!jobs.length;
    button.disabled=true;
    consent.onchange=()=>{
      if(!consent.checked){mount(record,history);return;}
      button.disabled=!jobs.length;
    };
    const run=async()=>{
      if(button.disabled || !consent.checked || consent.disabled || button.onclick!==run)return;
      button.disabled=true;
      await Promise.allSettled(jobs.map(job=>job()));
      if(button.onclick===run){button.disabled=false;button.textContent="重新比對";}
    };
    button.textContent="開始比對";
    button.onclick=run;
    dispose=()=>{
      consent.onchange=null;
      consent.checked=false;
      consent.disabled=true;
      button.disabled=true;
      button.onclick=null;
      controllers.forEach(c=>c.abort());
      host.replaceChildren();
    };
  }
  root.ColorSafeReferences={mount,clear};
  if(typeof module!=="undefined")module.exports={compare,readings,fetchSummary};
})(typeof window==="undefined"?globalThis:window);
