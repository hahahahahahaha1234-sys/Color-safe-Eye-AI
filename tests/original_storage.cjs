// In-memory Supabase interface. No network or account is used.
const assert=require("node:assert/strict");
global.window=global;
const objects=new Map(),rows=[];
let fail=false;
const bucket={
  upload:async(path,file)=>{objects.set(path,file);return {}},
  remove:async paths=>{paths.forEach(path=>objects.delete(path));return {}},
  createSignedUrl:async path=>({data:{signedUrl:path}})
};
const db={
  auth:{getUser:async()=>({data:{user:{id:"owner"}}})},
  storage:{from:()=>bucket},
  from(){
    return {
      insert(row){this.row=row;return this},
      select(){return this},
      delete(){this.deleting=true;return this},
      eq(key,id){if(this.deleting) rows.splice(rows.findIndex(r=>r.id===id),1);return this},
      order(){return {data:rows}},
      single(){
        if(fail)return {error:new Error("insert failed")};
        if(this.row)rows.push({...this.row,id:"test"});
        return {data:{...rows[0],originalExt:rows[0].analysis_report.originalExt}};
      }
    };
  }
};
global.COLORSAFE_SUPABASE_URL=global.COLORSAFE_SUPABASE_ANON_KEY="test";
global.supabase={createClient:()=>db};
require("../storage.js");
async function run(){
  const storage=ColorSafeStorage;
  const record={createdAt:Date.now(),imageData:"data:image/jpeg;base64,YQ==",
    originalData:"data:image/png;base64,Yg==",visual:{sharp:true}};
  await storage.addRecord(record,"owner",true);
  assert.equal(objects.size,2);
  assert(!JSON.stringify(rows).includes(record.originalData));
  const [saved]=await storage.getRecords();
  assert(saved.visual.sharp);
  const path=await storage.originalURL(saved.originalPath);
  assert.equal(await objects.get(path).text(),"b");
  await assert.rejects(storage.originalURL("other/a.original.png"));
  await storage.deleteRecord(saved.id);
  assert.equal(objects.size,0);
  assert.equal(rows.length,0);
  await storage.addRecord(record,"owner");
  assert.equal(objects.size,1);
  assert.equal((await storage.getRecords())[0].originalPath,null);
  await storage.deleteRecord("test");
  fail=true;
  await assert.rejects(storage.addRecord(record,"owner",true));
  assert.equal(objects.size,0);
  console.log("Original-file opt-in, ownership, history, deletion and failed-insert cleanup passed.");
}
run().catch(e=>{console.error(e);process.exitCode=1});
