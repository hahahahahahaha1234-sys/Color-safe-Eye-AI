// Offline canvas tests. Run from project root with @napi-rs/canvas installed.
const assert=require("node:assert/strict");
const {Image,createCanvas,loadImage}=require("@napi-rs/canvas");
global.window=global;
global.Image=Image;
global.document={createElement:()=>createCanvas(1,1)};
require("../modules/color-balance.js");
require("../modules/eye-analyzer.js");
require("../analysis.js");

async function test(){
  const c=createCanvas(640,360),ctx=c.getContext("2d");
  ctx.fillStyle="rgb(195,178,145)";
  ctx.fillRect(0,0,640,360);
  const src=c.toDataURL();
  const rgb=ColorBalance.sample(ctx,20,20,3);
  const matrix=ColorBalance.white(rgb);
  const out=ColorBalance.apply(c,matrix);
  const pixel=out.getContext("2d").getImageData(20,20,1,1).data;
  assert.equal(pixel[0],pixel[1]);
  assert.equal(pixel[0],pixel[2]);
  assert.equal(src,c.toDataURL());
  const patches=[[180,40,45],[35,190,60],[30,44,175],[210,210,210]];
  const identity=ColorBalance.rgbw(patches,patches);
  assert.deepEqual(ColorBalance.apply(c,identity).getContext("2d").getImageData(20,20,1,1).data,
    ctx.getImageData(20,20,1,1).data);
  const convert=ColorBalance.rgbw(patches,patches.map(([r,g,b])=>[r-10,g,b+8]));
  const corrected=ColorBalance.apply(c,convert).getContext("2d").getImageData(20,20,1,1).data;
  assert(corrected[0]<195 && corrected[2]>145);
  assert.throws(()=>ColorBalance.rgbw(patches.slice().reverse(),patches));
  assert.throws(()=>ColorBalance.rgbw(patches,[]));
  assert.throws(()=>ColorBalance.sample(ctx,0,0,0));
  assert.throws(()=>ColorBalance.white([255,60,10]));
  const analyze=ColorSafeAnalysis.createRecord;
  const missing=await analyze(src,"offline");
  assert(!missing.imageData && missing.visual.failure);
  const balance={matrix,kind:"white",label:"白平衡"};
  const manual=await analyze(src,"manual",{manual:[{x:.1,y:.25},{x:.9,y:.75}],balance});
  assert(!manual.located && !manual.visual.roi && !manual.overlay && manual.visual.processed);
  assert.deepEqual(manual.measurements,{});

  // Controlled landmarks isolate ROI and rendering from model accuracy.
  const analyzer=new EyeAnalyzer(c,createCanvas(1,1));
  const lm=Array.from({length:478},()=>({x:.5,y:.5}));
  for(const side of ["left","right"]){
    const x=side==="left" ? .33 : .67;
    analyzer.scleraContours[side].forEach((id,i)=>{
      const t=i*Math.PI/8;
      lm[id]={x:x-.11*Math.cos(t),y:.5+.065*Math.sin(t)};
    });
    analyzer.irisIndices[side].forEach((id,i)=>{
      const t=i*Math.PI/2;
      lm[id]={x:x+(i ? .022*Math.cos(t):0),y:.5+(i ? .022*Math.sin(t):0)};
    });
  }
  global.FaceMesh=class {
    setOptions(){}
    onResults(fn){this.cb=fn}
    send(){this.cb({multiFaceLandmarks:[lm]})}
    close(){}
  };
  const a=await analyze(src,"raw"),b=await analyze(src,"balanced",{balance});
  assert(a.located && a.visual.roi && a.overlay);
  assert(!a.visual.processed && !a.visual.adjusted);
  assert(a.visual.issues.length>0 && !a.visual.sharp);
  assert.equal(a.imageData,b.imageData);
  assert.deepEqual(a.measurements,b.measurements);
  assert.deepEqual(a.screening,b.screening);
  assert.notEqual(b.visual.processed,b.imageData);
  assert.notEqual(b.measurements.scleraYellow,b.visual.adjusted.b);
  const images=await Promise.all([b.imageData,b.visual.processed,b.overlay,b.visual.roi].map(s=>loadImage(s)));
  assert(images.every(i=>i.width===images[0].width && i.height===images[0].height));
  const mask=createCanvas(images[3].width,images[3].height).getContext("2d");
  mask.drawImage(images[3],0,0);
  const d=mask.getImageData(0,0,images[3].width,images[3].height).data;
  const colors=new Set();
  for(let i=0;i<d.length;i+=4)if(d[i+3]>120)colors.add(d[i]>220?"center":d[i+2]>220?"ring":"sclera");
  assert.equal(colors.size,3);
  console.log("Canvas checks passed: white balance, RGBW, manual fallback, ROI, identical crop dimensions, original measurements.");
}
test().catch(e=>{console.error(e);process.exitCode=1});
