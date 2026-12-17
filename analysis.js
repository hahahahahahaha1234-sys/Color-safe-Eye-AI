/* Local experimental screening; no image upload. */
(function(){
// Quality limits control trend eligibility and guidance, never the save action.
const qualityLimits=Object.freeze({openRatio:.10,minWidth:100,minSharpness:20,maxClipped:.35});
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
async function createRecord(imageData,sourceName,options={}){
 const {balance,manual}=options;
 const image=new Image();image.src=imageData;await image.decode();
 const scale=Math.min(1,1600/Math.max(image.width,image.height)), raw=canvas(Math.round(image.width*scale),Math.round(image.height*scale));raw.getContext("2d").drawImage(image,0,0,raw.width,raw.height);
 const record={createdAt:Date.now(),sourceName:sourceName||"相機拍攝",imageData:null,quality:"無法判讀",calibration:"未校色",captureConditions:"未取得",algorithmVersion:"local-0.4",measurements:{},screening:{},risk:"灰色｜無法可靠判讀"};
 const labels=["黃疸","急性結膜炎","針眼","白內障","角膜老年環"];
 labels.forEach(k=>record.screening[k]="無法可靠判讀");
 const visual=record.visual={};
 function saveCrop(x,y,w,h) {
   const crop=canvas(w,h);
   crop.getContext("2d").drawImage(raw,x,y,w,h,0,0,w,h);
   record.imageData=crop.toDataURL("image/jpeg",.94);
   if(balance){
     visual.balance=balance;
     record.calibration=balance.label;
     visual.processed=ColorBalance.apply(crop,balance.matrix).toDataURL("image/jpeg",.94);
   }
   return crop;
 }
 if(manual) {
   const [a,b]=manual;
   const x=Math.floor(Math.min(a.x,b.x)*raw.width),y=Math.floor(Math.min(a.y,b.y)*raw.height);
   const w=Math.ceil(Math.abs(a.x-b.x)*raw.width),h=Math.ceil(Math.abs(a.y-b.y)*raw.height);
   if(w<8 || h<8) throw Error("手動範圍太小，請重新框選。");
   saveCrop(x,y,Math.min(w,raw.width-x),Math.min(h,raw.height-y));
   record.located=false;
   record.quality="手動裁切，未量測";
   visual.manual=true;
   return record;
 }
 let result;
 try {
   const mesh=new FaceMesh({locateFile:f=>"https://cdn.jsdelivr.net/npm/@mediapipe/face_mesh/"+f});
   try{
     mesh.setOptions({maxNumFaces:1,refineLandmarks:true,minDetectionConfidence:.5});
     mesh.onResults(r=>{result=r;});
     await mesh.send({image:raw});
   } finally {await mesh.close();}
 } catch {
   visual.failure="定位模型未能執行，請確認網路連線。";
   return record;
 }
 const lm=result?.multiFaceLandmarks?.[0];
 if(!lm||lm.length<478) return record;
 const analyzer=new EyeAnalyzer(raw,canvas(raw.width,raw.height));
 analyzer.frozenFrame=raw;
 analyzer.latestResults=result;
 const pts=[...analyzer.eyeIndices.left.contour,...analyzer.eyeIndices.right.contour].map(i=>lm[i]);
 const xs=pts.map(p=>p.x*raw.width),ys=pts.map(p=>p.y*raw.height);
 const x=Math.max(0,Math.floor(Math.min(...xs)-20)),y=Math.max(0,Math.floor(Math.min(...ys)-30));
 const w=Math.min(raw.width-x,Math.ceil(Math.max(...xs)-x+20));
 const h=Math.min(raw.height-y,Math.ceil(Math.max(...ys)-y+30));
 if(!(w>0 && h>0)) return record;
 const crop=saveCrop(x,y,w,h),ctx=crop.getContext("2d");
 const roi=canvas(w,h);
 let sampled=false;
 analyzer.onROI=(mask,sx,sy,sw,sh)=>{
   const layer=canvas(mask.width,mask.height);
   layer.getContext("2d").putImageData(mask,0,0);
   roi.getContext("2d").drawImage(layer,sx-x,sy-y,sw,sh);
   sampled=true;
 };
 const features=analyzer.getAnalysisReport(),s=features.color.sclera;
 if(sampled) visual.roi=roi.toDataURL("image/png");
 // Keep the primary measurements and flags on the original, as for older records.
 if(balance) {
   const adjusted=new EyeAnalyzer(raw,canvas(1,1));
   adjusted.frozenFrame=ColorBalance.apply(raw,balance.matrix);
   adjusted.latestResults=result;
   const c=adjusted.getAnalysisReport().color;
   visual.adjusted={
     a:c.sclera.reliable?c.sclera.aStar:null,b:c.sclera.reliable?c.sclera.bStar:null,
     pupil:c.optics.pupilCenterLStar,ring:c.optics.cornealRingGradient
   };
 }
 const d=ctx.getImageData(0,0,w,h).data;let n=0,sum=0,sq=0,clip=0,brightness=0;const gray=i=>(d[i]+d[i+1]+d[i+2])/3;
 for(let j=1;j<h-1;j++)for(let i=1;i<w-1;i++){const k=(j*w+i)*4,v=gray(k),lap=4*v-gray(k-4)-gray(k+4)-gray(k-w*4)-gray(k+w*4);brightness+=v;sum+=lap;sq+=lap*lap;n++;if(v<10||v>245)clip++;}
 const blur=n?sq/n-(sum/n)**2:0;const exposure=n?clip/n:1;
 const open=[ [159,145,33,133],[386,374,263,362] ].every(([t,b,l,r])=>Math.hypot((lm[t].x-lm[b].x)*raw.width,(lm[t].y-lm[b].y)*raw.height)>qualityLimits.openRatio*Math.hypot((lm[l].x-lm[r].x)*raw.width,(lm[l].y-lm[r].y)*raw.height));
 const wide=w>=qualityLimits.minWidth;
 const sharp=blur>=qualityLimits.minSharpness;
 const exposed=exposure<qualityLimits.maxClipped;
 const good=s.reliable&&open&&wide&&sharp&&exposed;
 visual.issues=[];
 if(!s.reliable) visual.issues.push("眼白取樣不足，請讓兩側眼白清楚入鏡");
 if(!open) visual.issues.push("眼睛開度偏小，請自然睜眼平視鏡頭");
 if(!wide) visual.issues.push("眼部範圍太小，請將手機靠近一些");
 if(!sharp) visual.issues.push("清晰度指標偏低，請穩住手機並對焦");
 if(!exposed) visual.issues.push("過亮或過暗區域偏多，請改用均勻光線");
 visual.sharp=sharp;
 record.quality=good?"通過初步品質檢查":"部分條件未達，不納入趨勢";
 record.captureConditions="眼部影像平均亮度 "+(n?(brightness/n).toFixed(0)+"/255":"未取得")+"；清晰度指標 "+blur.toFixed(1)+"；極端曝光 "+(exposure*100).toFixed(1)+"%";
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