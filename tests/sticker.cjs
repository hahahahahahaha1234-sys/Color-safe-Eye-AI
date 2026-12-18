// Synthetic test targets only. Run from repository root with @napi-rs/canvas.
const assert=require("node:assert/strict");
const {createCanvas,loadImage,Image}=require("@napi-rs/canvas");
global.window=global;global.Image=Image;
require("../modules/color-balance.js");
const elements={};
const el=id=>elements[id]??=(["pick-image","adjusted-image"].includes(id)?createCanvas(1,1):{
  children:[],append(child){this.children.push(child)},focus(){},removeAttribute(){}
});
global.document={getElementById:el,createElement:name=>name==="canvas"?createCanvas(1,1):{append(){}}};
require("../modules/image-review.js");
require("../analysis.js");
(async()=>{
  const paper=await loadImage("rgbw-sticker.svg");
  const photo=createCanvas(480,300),ctx=photo.getContext("2d");
  ctx.fillStyle="#c4a68a";ctx.fillRect(0,0,480,300);
  assert.throws(()=>ColorBalance.findSticker(ctx),/未找到/);
  ctx.save();ctx.translate(240,100);ctx.rotate(.32);ctx.drawImage(paper,0,0,80,80);ctx.restore();
  const samples=ColorBalance.findSticker(ctx);
  assert.equal(samples.length,4);
  const raw=photo.toDataURL("image/jpeg",.93);
  await ImageReview.load(raw,false,false);
  el("use-rgbw").onclick();
  el("sticker-type").value="template";el("sticker-type").onchange();
  el("find-rgbw").onclick();
  assert.match(el("pick-hint").textContent,/核對/);
  assert.throws(()=>ImageReview.options(),/核對/);
  el("rgbw-confirm").checked=true;el("rgbw-confirm").onchange();
  const {balance}=ImageReview.options();
  assert(balance.automatic && balance.kind==="rgbw" && balance.reference==="template");
  assert(!el("adjusted-preview").hidden);
  const rec=await ColorSafeAnalysis.createRecord(raw,"test",{balance,manual:[{x:.1,y:.1},{x:.5,y:.5}]});
  assert(rec.imageData && rec.visual.processed && rec.visual.balance.automatic);
  assert.match(rec.calibration,/範本估算/);
  el("undo-point").onclick();
  assert(!el("rgbw-confirm").checked);
  assert.throws(()=>ImageReview.options(),/白色/);
  ctx.drawImage(paper,10,10,80,80);
  assert.throws(()=>ColorBalance.findSticker(ctx),/多組/);
  ctx.fillStyle="#242424";ctx.fillRect(0,0,480,300);
  ["#C43C40","#38AA57","#395BC5","#E8E8E8"].forEach((c,i)=>{
    ctx.fillStyle=c;ctx.fillRect(100,20+30*i,25,25);
  });
  assert.equal(ColorBalance.findSticker(ctx).length,4);
  ctx.fillStyle="#ffffff";ctx.fillRect(100,110,25,25);
  assert.throws(()=>ColorBalance.findSticker(ctx),/未找到/);
  console.log("Passed: rotated template, JPEG, confirmation, processing, undo, ambiguity, strip and clipped white");
})().catch(e=>{console.error(e);process.exitCode=1});
