// Offline contract and report lifecycle tests. Fixtures are never served by the site.
const assert=require("node:assert/strict");
const {readings,compare,fetchSummary}=require("../modules/references.js");
const record={createdAt:1700000000000,located:true,quality:"通過",visual:{brightness:122,clipped:0},
  measurements:{scleraRed:0,scleraYellow:8,leftEye:{reliable:true},rightEye:{reliable:true}},
  imageData:"PRIVATE_IMAGE",member:"PRIVATE_MEMBER"};
const profile=(source)=>({schema:"colorsafe-reference/1",source,version:source==="conjunctiva"?"yxwjgcndg2.1":"v1",
  count:5,colorRegion:"sclera-srgb-d65",metrics:{brightness:{n:5,q25:110,median:120,q75:130},
    clipped:{n:5,q25:0,median:1,q75:2},aStar:{n:4,q25:-2,median:1,q75:2},bStar:{n:4,q25:0,median:6,q75:8}}});
const values=readings(record);
assert.deepEqual(compare("sbvpi",values,profile("sbvpi")).map(r=>r.diff),[2,-1,-1,2]);
assert.equal(compare("conjunctiva",values,profile("conjunctiva")).length,2);
assert.equal(compare("eyehealer",readings({...record,quality:"不足"}),profile("eyehealer")).length,2);
assert.deepEqual(readings({...record,located:false}),{});
assert.throws(()=>compare("sbvpi",values,profile("eyehealer")),/format/);
const malformed=profile("sbvpi");
malformed.metrics.bStar.median=null;
assert.throws(()=>compare("sbvpi",values,malformed),/format/);
class Element {
  constructor(){this.children=[];this.isConnected=true}
  append(...items){this.children.push(...items)}
  replaceChildren(){this.children.forEach(c=>c.isConnected=false);this.children=[]}
  setAttribute(){}
}
const consent=new Element(),button=new Element(),host=new Element();
global.document={baseURI:"https://app.example/",getElementById:key=>key==="reference-cards"?host:key==="reference-consent"?consent:button,
  createElementNS:()=>new Element(),createElement:()=>new Element()};
global.ColorSafeReferenceURLs={sbvpi:"https://ref.example/sbvpi.json",eyehealer:null,conjunctiva:"./references/conjunctiva.json"};
const calls=[];
global.fetch=async(url,opts)=>{
  calls.push([url,opts]);
  if(url.includes("sbvpi"))return new Response("",{status:403});
  return Response.json(profile("conjunctiva"));
};
async function run(){
  ColorSafeReferences.mount(record,[{...record,createdAt:1699900000000},record]);
  await button.onclick();
  assert.equal(calls.length,0);
  consent.checked=true;consent.onchange();
  await button.onclick();
  assert.equal(calls.length,2);
  for(const [url,options] of calls){
    assert.equal(options.method,"GET");assert.equal(options.credentials,"omit");
    assert.equal(options.referrerPolicy,"no-referrer");
    assert(!options.body && !url.includes("PRIVATE") && !url.includes("?"));
  }
  const status=i=>host.children[i].children[2].textContent;
  assert.match(status(0),/待授權/);
  assert.match(status(1),/未獲授權/);
  assert.match(status(2),/5 張/);
  assert.equal(host.children[2].children[3].children.length,2);
  const graph=host.children[2].children[3].children[0].children[3];
  assert.equal(graph.children.length,6); // median, polyline, two points and two date labels
  await assert.rejects(fetchSummary("http://bad.example/file"),/config/);
  global.fetch=async()=>new Response("",{status:404});
  await assert.rejects(fetchSummary("/missing"),/pending/);
  global.fetch=async()=>new Response("<html>not json</html>");
  await assert.rejects(fetchSummary("/bad"),/format/);
  global.fetch=async()=>{throw Error("offline")};
  await button.onclick();
  assert.match(status(2),/無法連線/);
  assert.equal(host.children[2].children[3].children.length,0);
  const signals=[];
  global.fetch=(_,opts)=>new Promise((_,reject)=>{
    signals.push(opts.signal);
    opts.signal.addEventListener("abort",()=>reject(Error("stopped")));
  });
  const task=button.onclick();
  ColorSafeReferences.clear();
  await task;
  assert(signals.every(s=>s.aborted));
  assert.equal(host.children.length,0);
  console.log("Three-source comparison, privacy, access failures, retry and cancellation passed.");
}
run().catch(err=>{console.error(err);process.exitCode=1});
