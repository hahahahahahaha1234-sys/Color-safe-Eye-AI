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
  assert(a.quality.startsWith("通過"));
  assert(a.visual.pixels.adequate && a.visual.exposed);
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
  // Both vertical openings are below the previous 10% cutoff.
  for(const side of ["left","right"]){
    analyzer.scleraContours[side].forEach(id=>{lm[id].y=.5+(lm[id].y-.5)*.22;});
  }
  const narrow=await analyze(src,"narrow");
  assert(narrow.quality.startsWith("通過"),JSON.stringify(narrow.visual.issues));
  const tiny=createCanvas(120,68);
  tiny.getContext("2d").drawImage(c,0,0,120,68);
  const low=await analyze(tiny.toDataURL(),"low resolution");
  assert(!low.visual.pixels.adequate && !low.quality.startsWith("通過"));
  const savedX=lm[263].x;
  lm[263].x=1.01;
  const partial=await analyze(src,"out of frame");
  assert(!partial.located && !partial.imageData);
  lm[263].x=savedX;
  ctx.fillStyle="black";
  ctx.fillRect(320,0,320,360);
  const one=await analyze(c.toDataURL(),"one eye insufficient");
  assert(one.measurements.leftEye.reliable && !one.measurements.rightEye.reliable);
  assert(!one.visual.pixels.adequate && one.measurements.scleraYellow===null);
  ctx.fillStyle="white";
  ctx.fillRect(0,0,640,360);
  const bright=await analyze(c.toDataURL(),"exposure");
  assert(!bright.visual.exposed && !bright.quality.startsWith("通過"));
  console.log("Narrow opening, incomplete framing, one-sided sampling and exposure checks passed.");
  console.log("Canvas checks passed: white balance, RGBW, manual fallback, ROI, identical crop dimensions, original measurements.");
}
test().catch(e=>{console.error(e);process.exitCode=1});
