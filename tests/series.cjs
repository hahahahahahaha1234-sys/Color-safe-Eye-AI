const assert=require("node:assert/strict");
global.window=global;
global.location={hash:""};
class Element {
  constructor(tag){this.tag=tag;this.children=[];this.attrs={};}
  append(...children){this.children.push(...children);}
  setAttribute(k,v){
    this.attrs[k]=v;
    if(k==="points"){
      const items=v.split(" ").map(p=>{const [x,y]=p.split(",").map(Number);return {x,y}});
      this.points={numberOfItems:items.length,getItem:i=>items[i]};
    }
  }
  all(tag){return [...(this.tag===tag?[this]:[]),...this.children.flatMap(c=>c.all(tag))]}
}
const voice={checked:true};
global.document={createElement:t=>new Element(t),createElementNS:(_,t)=>new Element(t),getElementById:()=>voice};
require("../care.js");
const raw={quality:"通過",calibration:"未校色",located:true,measurements:{scleraRed:0,scleraYellow:5},createdAt:1};
const corrected={...raw,visual:{processed:"data:image",balance:{kind:"rgbw"},adjusted:{a:-3,b:9}},createdAt:2};
const white={...corrected,visual:{...corrected.visual,balance:{kind:"white"}}};
const template={...corrected,visual:{...corrected.visual,balance:{kind:"rgbw",reference:"template"}}};
const missing={...corrected,visual:{...corrected.visual,adjusted:{a:null,b:10}}};
const host=new Element("div");
ColorCare.trend(host,[raw,corrected,white,template,missing,{...raw,createdAt:3},{...corrected,createdAt:4},{...raw,quality:"不足"}]);
const groups=host.all("section");
assert.deepEqual(groups.map(g=>g.all("polyline").length),[2,2,0,0]);
assert.deepEqual(groups.map(g=>g.all("circle").length),[4,4,2,2]);
assert.match(groups[0].all("title")[0].textContent,/ · 0.00$/);
assert.match(groups[1].all("title")[0].textContent,/ · -3.00$/);
assert.equal(corrected.measurements.scleraRed,0);
assert.equal(ColorCare.trendMeasurement(missing),null);
assert.equal(ColorCare.trendMeasurement({...raw,located:false}),null);
assert.equal(ColorCare.trendMeasurement({...raw,visual:{manual:true}}),null);
const {readings}=require("../modules/references.js");
const measurements={...raw.measurements,leftEye:{reliable:true},rightEye:{reliable:true}};
assert.equal(readings({...corrected,measurements}).aStar,-3);
assert.equal(readings({...raw,measurements}).aStar,0);
let selected;
global.SpeechSynthesisUtterance=class{};
const voices=[{name:"Microsoft YunJhe",lang:"zh-TW",voiceURI:"1"},{name:"Microsoft HsiaoChen Natural",lang:"zh-TW",voiceURI:"2"}];
global.speechSynthesis={getVoices:()=>voices,cancel(){},speak:u=>selected=u};
ColorCare.speak("測試");
assert.equal(selected.voice,voices[1]);
global.localStorage={getItem:()=>"1"};
ColorCare.speak("測試");
assert.equal(selected.voice,voices[0]);
voices.length=0;
ColorCare.speak("測試");
assert.equal(selected.lang,"zh-TW");
assert(!selected.voice);
console.log("Separate trend series, raw/adjusted values, singleton, consent-free local trends and voice selection passed.");
