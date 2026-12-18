/* Local experimental screening; no image upload. */
(function(){
// Quality limits control trend eligibility and guidance, never the save action.
const qualityLimits=Object.freeze({minWidth:100,maxClipped:.35});
// Require both eyelid outlines and both sets of iris landmarks in frame.
function bothInFrame(analyzer,points){
 return ["left","right"].every(side=>{
   const eye=analyzer.eyeIndices[side];
   const ids=[...eye.contour,...analyzer.irisIndices[side]];
   return ids.every(id=>{
     const p=points?.[id];
     return Number.isFinite(p?.x)&&Number.isFinite(p?.y)&&p.x>=0&&p.x<1&&p.y>=0&&p.y<1;
   }) && points[eye.outer].x!==points[eye.inner].x;
 });
}
const fileToDataURL=file=>new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(file);});
const canvas=(w,h)=>Object.assign(document.createElement("canvas"),{width:w,height:h});
async function markImage(src){
 const img=new Image();img.src=src;await img.decode();
 const ratio=Math.min(1,960/Math.max(img.width,img.height)), c=canvas(Math.round(img.width*ratio),Math.round(img.height*ratio));
 c.getContext("2d").drawImage(img,0,0,c.width,c.height);
 const mesh=new FaceMesh({locateFile:f=>"https://cdn.jsdelivr.net/npm/@mediapipe/face_mesh/"+f});let result;
 try{mesh.setOptions({maxNumFaces:1,refineLandmarks:true});mesh.onResults(r=>result=r);await mesh.send({image:c});}finally{await mesh.close();}
 const lm=result?.multiFaceLandmarks?.[0];if(!lm)return src;
 const overlay=canvas(c.width,c.height),analyzer=new EyeAnalyzer(c,overlay);
 if(!bothInFrame(analyzer,lm))return src;
 analyzer.drawEyeRegions(lm);c.getContext("2d").drawImage(overlay,0,0);return c.toDataURL("image/jpeg",.9);
}
function colourFlags(a,b){
 return {red:Number.isFinite(a)&&a>42,yellow:Number.isFinite(b)&&b>12};
}
async function createRecord(imageData,sourceName,options={}){
 const {balance,manual}=options;
 const image=new Image();image.src=imageData;await image.decode();
 const scale=Math.min(1,1600/Math.max(image.width,image.height)), raw=canvas(Math.round(image.width*scale),Math.round(image.height*scale));raw.getContext("2d").drawImage(image,0,0,raw.width,raw.height);
 const record={createdAt:Date.now(),sourceName:sourceName||"相機拍攝",imageData:null,quality:"無法判讀",calibration:"未校色",captureConditions:"未取得",algorithmVersion:"local-0.5",measurements:{},screening:{},risk:"灰色｜無法可靠判讀"};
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
 if(!bothInFrame(analyzer,lm)){
   visual.failure="雙眼未完整入鏡，請讓兩側眼角都留在畫面內。";
   return record;
 }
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
     a:c.sclera.left.reliable&&c.sclera.right.reliable?c.sclera.aStar:null,b:c.sclera.left.reliable&&c.sclera.right.reliable?c.sclera.bStar:null,
     pupil:c.optics.pupilCenterLStar,ring:c.optics.cornealRingGradient
   };
 }
 const d=ctx.getImageData(0,0,w,h).data;let n=0,sum=0,sq=0,clip=0,brightness=0;const gray=i=>(d[i]+d[i+1]+d[i+2])/3;
 for(let j=1;j<h-1;j++)for(let i=1;i<w-1;i++){const k=(j*w+i)*4,v=gray(k),lap=4*v-gray(k-4)-gray(k+4)-gray(k-w*4)-gray(k+w*4);brightness+=v;sum+=lap;sq+=lap*lap;n++;if(v<10||v>245)clip++;}
 const blur=n?sq/n-(sum/n)**2:0;const exposure=n?clip/n:1;
 // Exclude crop padding from the resolution check. A single reliable eye
 // must not stand in for the pair, even if it has many usable samples.
 const span=Math.floor(Math.max(...xs)-Math.min(...xs));
 const wide=span>=qualityLimits.minWidth;
 const exposed=exposure<qualityLimits.maxClipped;
 const paired=s.left.reliable && s.right.reliable;
 const good=paired && wide && exposed;
 visual.pixels={span,left:s.left.validPixels,right:s.right.validPixels,
   minimum:EyeAnalyzer.minScleraPixels,adequate:wide&&paired};
 visual.exposed=exposed;
 visual.brightness=n?brightness/n:null;
 visual.clipped=100*exposure;
 visual.issues=[];
 if(!wide) visual.issues.push("雙眼影像像素不足，請稍微靠近手機，讓兩側眼角都入鏡");
 for(const [side,eye] of [["左",s.left],["右",s.right]]){
   if(!eye.reliable) visual.issues.push("影像"+side+"側眼白有效取樣不足，請確認鏡頭對焦並避開反光");
 }
 if(!exposed) visual.issues.push("過亮或過暗區域偏多，請改用均勻光線");
 record.quality=good?"通過初步品質檢查":"部分條件未達，不納入趨勢";
 record.captureConditions="眼部影像平均亮度 "+(n?(brightness/n).toFixed(0)+"/255":"未取得")+"；清晰度指標 "+blur.toFixed(1)+"；極端曝光 "+(exposure*100).toFixed(1)+"%";
 record.measurements={regionRGB:features.color.rgb,regionHSV:features.color.hsv,leftEye:s.left,rightEye:s.right,scleraYellow:paired?s.bStar:null,scleraRed:paired?s.aStar:null,pupilBrightness:features.color.optics.pupilCenterLStar,periIrisColor:features.color.optics.cornealRingGradient,optics:features.color.optics};
 const overlay=canvas(w,h);
 const mapped=lm.map(p=>({...p,x:(p.x*raw.width-x)/w,y:(p.y*raw.height-y)/h}));
 new EyeAnalyzer(crop,overlay).drawEyeRegions(mapped);
 record.overlay=overlay.toDataURL("image/png");
 record.located=true;
 if(good){const flags=colourFlags(s.aStar,s.bStar);if(flags.yellow)record.screening["黃疸"]="未校色黃色特徵超過實驗門檻，需重拍確認";if(flags.red)record.screening["急性結膜炎"]="未校色紅色特徵超過實驗門檻，需重拍確認";if(flags.yellow||flags.red)record.risk="黃色｜色彩特徵提示，尚未校色";}
 return record;
}
window.ColorSafeAnalysis={colourFlags,bothInFrame,fileToDataURL,createRecord,markImage};
})();