/* Local experimental screening; no image upload. */
(function(){
const fileToDataURL=file=>new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(file);});
const canvas=(w,h)=>Object.assign(document.createElement("canvas"),{width:w,height:h});
async function markImage(src){
 const img=new Image();img.src=src;await img.decode();
 const ratio=Math.min(1,960/Math.max(img.width,img.height)), c=canvas(Math.round(img.width*ratio),Math.round(img.height*ratio));
 c.getContext("2d").drawImage(img,0,0,c.width,c.height);
 const mesh=new FaceMesh({locateFile:f=>"https://cdn.jsdelivr.net/npm/@mediapipe/face_mesh/"+f});let result;
 try{mesh.setOptions({maxNumFaces:1,refineLandmarks:true});mesh.onResults(r=>result=r);await mesh.send({image:c});}finally{await mesh.close();}
 const lm=result?.multiFaceLandmarks?.[0];if(!lm)return src;
 const overlay=canvas(c.width,c.height);new EyeAnalyzer(c,overlay).drawEyeRegions(lm);c.getContext("2d").drawImage(overlay,0,0);return c.toDataURL("image/jpeg",.9);
}
async function createRecord(imageData,sourceName){
 const image=new Image();image.src=imageData;await image.decode();
 const scale=Math.min(1,1600/Math.max(image.width,image.height)), raw=canvas(Math.round(image.width*scale),Math.round(image.height*scale));raw.getContext("2d").drawImage(image,0,0,raw.width,raw.height);
 const record={createdAt:Date.now(),sourceName:sourceName||"相機拍攝",imageData:null,quality:"無法判讀",calibration:"未校色（尚無實測色卡參考值）",captureConditions:"未取得",algorithmVersion:"local-0.3",measurements:{},screening:{},risk:"灰色｜無法可靠判讀"};
 const labels=["黃疸","急性結膜炎","針眼","白內障","角膜老年環"];
 labels.forEach(k=>record.screening[k]="無法可靠判讀");
 const mesh=new FaceMesh({locateFile:f=>"https://cdn.jsdelivr.net/npm/@mediapipe/face_mesh/"+f});
 let result;try{mesh.setOptions({maxNumFaces:1,refineLandmarks:true,minDetectionConfidence:.5});mesh.onResults(r=>{result=r;});await mesh.send({image:raw});}finally{await mesh.close();}
 const lm=result?.multiFaceLandmarks?.[0];if(!lm||lm.length<478)return record;
 const analyzer=new EyeAnalyzer(raw,canvas(raw.width,raw.height));analyzer.frozenFrame=raw;analyzer.latestResults=result;
 const features=analyzer.getAnalysisReport();const s=features.color.sclera;
 const pts=[...analyzer.eyeIndices.left.contour,...analyzer.eyeIndices.right.contour].map(i=>lm[i]);
 const x=Math.max(0,Math.floor(Math.min(...pts.map(p=>p.x))*raw.width-20)),y=Math.max(0,Math.floor(Math.min(...pts.map(p=>p.y))*raw.height-30)),w=Math.min(raw.width-x,Math.ceil(Math.max(...pts.map(p=>p.x))*raw.width-x+20)),h=Math.min(raw.height-y,Math.ceil(Math.max(...pts.map(p=>p.y))*raw.height-y+30));
 const crop=canvas(w,h);const ctx=crop.getContext("2d");ctx.drawImage(raw,x,y,w,h,0,0,w,h);record.imageData=crop.toDataURL("image/jpeg",.9);
 const d=ctx.getImageData(0,0,w,h).data;let n=0,sum=0,sq=0,clip=0,brightness=0;const gray=i=>(d[i]+d[i+1]+d[i+2])/3;
 for(let j=1;j<h-1;j++)for(let i=1;i<w-1;i++){const k=(j*w+i)*4,v=gray(k),lap=4*v-gray(k-4)-gray(k+4)-gray(k-w*4)-gray(k+w*4);brightness+=v;sum+=lap;sq+=lap*lap;n++;if(v<10||v>245)clip++;}
 const blur=n?sq/n-(sum/n)**2:0;const exposure=n?clip/n:1;
 const open=[ [159,145,33,133],[386,374,263,362] ].every(([t,b,l,r])=>Math.hypot((lm[t].x-lm[b].x)*raw.width,(lm[t].y-lm[b].y)*raw.height)>0.10*Math.hypot((lm[l].x-lm[r].x)*raw.width,(lm[l].y-lm[r].y)*raw.height));
 const good=s.reliable&&open&&w>=100&&blur>=20&&exposure<.35;
 record.quality=good?"通過初步品質檢查":"品質不足，建議重拍";record.captureConditions="眼部影像平均亮度 "+(n?(brightness/n).toFixed(0)+"/255":"未取得")+"；清晰度指標 "+blur.toFixed(1)+"；極端曝光 "+(exposure*100).toFixed(1)+"%";
 record.measurements={regionRGB:features.color.rgb,regionHSV:features.color.hsv,leftEye:s.left,rightEye:s.right,scleraYellow:s.reliable?s.bStar:null,scleraRed:s.reliable?s.aStar:null,pupilBrightness:features.color.optics.pupilCenterLStar,periIrisColor:features.color.optics.cornealRingGradient,optics:features.color.optics};
 const overlay=canvas(w,h);
 const mapped=lm.map(p=>({...p,x:(p.x*raw.width-x)/w,y:(p.y*raw.height-y)/h}));
 new EyeAnalyzer(crop,overlay).drawEyeRegions(mapped);
 record.overlay=overlay.toDataURL("image/png");
 record.located=true;
 if(good){if(s.bStar>12)record.screening["黃疸"]="未校色黃色特徵超過實驗門檻，需重拍確認";if(s.aStar>42)record.screening["急性結膜炎"]="未校色紅色特徵超過實驗門檻，需重拍確認";if(s.bStar>12||s.aStar>42)record.risk="黃色｜色彩特徵提示，尚未校色";}
 return record;
}
window.ColorSafeAnalysis={fileToDataURL,createRecord,markImage};
})();