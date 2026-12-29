import test, { before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { defaultReportSheet, defaultSchoolSettings, validateSettingsSection } from "../server/central-settings.js";
import { registerSchoolSettingsRoutes } from "../server/settings-routes.js";

const state = { revision: 1, config: defaultSchoolSettings(), audits: [] };
let server, origin;
const signatureBytes=Buffer.from([137,80,78,71,13,10,26,10,0]);
let storedSignatureFiles=0, storedSignatureArgs=[], signatureStoreFailure=null;
const uploadTools={imageUpload:{single:()=> (req,_res,done)=>{req.body ||= {reason:"Approved signature replacement"};req.file={buffer:signatureBytes,mimetype:"image/png",path:"/tmp/signature.png"};done();}},storeUploadedImage:async(file,folder,access)=>{storedSignatureFiles++;storedSignatureArgs.push({file,folder,access});if(signatureStoreFailure)throw signatureStoreFailure;return {photoUrl:`https://blob.example.test/principal-signature-${storedSignatureFiles}.png`,blobPathname:`content/principal-signature-${storedSignatureFiles}.png`,access};},cleanupNewImage:async()=>{}};
const auth = (req,res,next) => { const role=req.get("x-role"); if(!role)return res.status(401).json({error:"Authentication required"}); req.user={role,sub:"admin-1"}; next(); };
const allow = (...roles) => (req,res,next) => roles.includes(req.user.role) ? next() : res.status(403).json({error:"Forbidden"});
const permission = key => (req,res,next) => (req.get("x-permission")===key) ? next() : res.status(403).json({error:"Forbidden"});
const prisma = {
  $transaction: async fn => fn(prisma),
  session: { findMany: async () => [{id:"session-1",name:"2026/2027",isCurrent:true}] },
  subject: { findMany: async () => [{id:"math",name:"Mathematics"}] },
  schoolSettingsCurrent: { findUnique: async () => ({id:"default",versionId:"version-"+state.revision,version:{id:"version-"+state.revision,revision:state.revision,config:structuredClone(state.config)}}), update: async ({data}) => { state.revision++; state.config=structuredClone(state.nextConfig||state.config); return data; }, create: async () => ({}) },
  schoolSettingsVersion: { create: async ({data}) => { state.nextConfig=structuredClone(data.config); return {id:"version-"+(state.revision+1),revision:state.revision+1,...data}; } },
  schoolSettingsAudit: { create: async ({data}) => {state.audits.push(data);return data;}, findMany: async () => state.audits.map((row,i)=>({...row,createdAt:new Date("2026-12-01T00:00:00Z"),actor:{email:"admin@example.test"},version:{revision:i+1}})) },
  resultCardSettings: { findUnique: async () => null }, promotionPolicy: { findUnique: async () => null }
};

before(async()=>{const app=express();app.use(express.json());registerSchoolSettingsRoutes(app,prisma,auth,allow,permission,uploadTools);server=createServer(app);await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));origin="http://127.0.0.1:"+server.address().port;});
after(async()=>{if(server)await new Promise(resolve=>server.close(resolve));});
beforeEach(()=>{state.revision=1;state.config=defaultSchoolSettings();state.audits=[];state.nextConfig=null;storedSignatureFiles=0;storedSignatureArgs=[];signatureStoreFailure=null;});
const request=(path,{role="ADMIN",permitted=true,method="GET",body}={})=>fetch(origin+path,{method,headers:{...(role?{"x-role":role}:{}),...(permitted?{"x-permission":"SYSTEM_MANAGE"}:{}),...(body?{"content-type":"application/json"}:{})},...(body?{body:JSON.stringify(body)}:{})});

test("central settings routes require an authorized Admin",async()=>{
  assert.equal((await request("/api/admin/settings",{role:null})).status,401);
  assert.equal((await request("/api/admin/settings",{role:"STAFF"})).status,403);
  assert.equal((await request("/api/admin/settings",{permitted:false})).status,403);
  assert.equal((await request("/api/admin/settings")).status,200);
});

test("disabled production image uploads return 503 without changing settings", async () => {
  uploadTools.imageUploadsAvailable = false;
  try {
    const logo = await fetch(origin + "/api/admin/settings/profile/logo", { method: "POST", headers: { "x-role": "ADMIN", "x-permission": "SYSTEM_MANAGE" }, body: new FormData() });
    const signature = await fetch(origin + "/api/admin/settings/profile/principal-signature", { method: "POST", headers: { "x-role": "ADMIN", "x-permission": "SYSTEM_MANAGE" }, body: new FormData() });
    assert.equal(logo.status, 503);
    assert.match((await logo.json()).error, /logo uploads are temporarily unavailable/i);
    assert.equal(signature.status, 503);
    assert.match((await signature.json()).error, /signature uploads are temporarily unavailable/i);
    assert.equal(storedSignatureFiles, 0);
    assert.equal(state.revision, 1);
  } finally {
    delete uploadTools.imageUploadsAvailable;
  }
});

test("settings validation rejects invalid schemes and leaves unspecified result policies unset",async()=>{
  const config=defaultSchoolSettings();
  assert.deepEqual(config.resultPolicies,{absent:null,exempt:null,incomplete:null,retake:null});
  assert.match(await validateSettingsSection(prisma,"assessment",{...config.assessment,caMaxima:[10,10,10,9]}),/Total maximum/);
  assert.match(await validateSettingsSection(prisma,"schoolProfile",{...config.schoolProfile,colours:{navy:"red",accent:"#0057b8",gold:"#f7c900"}}),/hex values/);
  assert.match(await validateSettingsSection(prisma,"resultPolicies",{absent:"AUTO_FAIL",exempt:null,incomplete:null,retake:null}),/Unsupported absent/);
});

test("new central settings defaults match the handbook assessment and promotion policy",()=>{
  const settings=defaultSchoolSettings();
  assert.deepEqual(settings.assessment.caMaxima,[10,10,10,10]);
  assert.equal(settings.assessment.examinationMaximum,60);
  assert.equal(settings.assessment.totalMaximum,100);
  assert.deepEqual(settings.assessment.gradeBoundaries,[{grade:"A",minimum:75},{grade:"B",minimum:65},{grade:"C",minimum:55},{grade:"D",minimum:45},{grade:"E",minimum:40},{grade:"F",minimum:0}]);
  assert.equal(settings.promotion.minimumAverage,45);
});

test("principal settings validate signature assets and upload/removal persist with audited versions",async()=>{
  const profile={...defaultSchoolSettings().schoolProfile,principalSignatureUrl:"https://blob.example.test/sign.png"};
  assert.equal(await validateSettingsSection(prisma,"schoolProfile",profile),null);
  assert.match(await validateSettingsSection(prisma,"schoolProfile",{...profile,principalSignatureUrl:"javascript:alert(1)"}),/Principal signature/);
  const uploaded=await request("/api/admin/settings/profile/principal-signature",{method:"POST",body:{reason:"Approved signature replacement"}});
  assert.equal(uploaded.status,200); assert.equal(state.config.schoolProfile.principalSignatureUrl,"https://blob.example.test/principal-signature-1.png");
  assert.equal(state.audits.at(-1).section,"schoolProfile");
  const removed=await request("/api/admin/settings/profile/principal-signature/remove",{method:"POST",body:{reason:"Principal departed"}});
  assert.equal(removed.status,200); assert.equal(state.config.schoolProfile.principalSignatureUrl,"");
  assert.equal(state.audits.length,2);
});

test("principal signature upload reports rejected multipart files with explicit 4xx status and body",async()=>{
  const originalSingle=uploadTools.imageUpload.single;
  const signatureRequest=()=>{const form=new FormData();form.append("image",new Blob(["oversized"],{type:"image/png"}),"signature.png");form.append("reason","Replace signature image");return fetch(origin+"/api/admin/settings/profile/principal-signature",{method:"POST",headers:{"x-role":"ADMIN","x-permission":"SYSTEM_MANAGE"},body:form});};
  try {
    uploadTools.imageUpload.single=()=> (_req,_res,done)=>done(Object.assign(new Error("File too large"),{code:"LIMIT_FILE_SIZE"}));
    const oversized=await signatureRequest();
    assert.equal(oversized.status,413);
    assert.match((await oversized.json()).error,/4 MB upload limit/);
    assert.equal(state.revision,1,"a rejected upload never writes settings");
    uploadTools.imageUpload.single=()=> (_req,_res,done)=>done(Object.assign(new Error("Only JPG, PNG and WebP images are allowed."),{code:"LIMIT_UNEXPECTED_FILE"}));
    const invalid=await signatureRequest();
    assert.equal(invalid.status,400);
    assert.match((await invalid.json()).error,/Upload one JPG, PNG or WebP image/);
    assert.equal(state.revision,1);
  } finally { uploadTools.imageUpload.single=originalSingle; }
});

test("principal signature upload validates image bytes as well as the declared MIME type",async()=>{
  const originalSingle=uploadTools.imageUpload.single;
  try {
    uploadTools.imageUpload.single=()=> (req,_res,done)=>{req.body={reason:"Reject invalid image"};req.file={buffer:Buffer.from("not an image"),mimetype:"image/png",path:"/tmp/not-image.png"};done();};
    const response=await fetch(origin+"/api/admin/settings/profile/principal-signature",{method:"POST",headers:{"x-role":"ADMIN","x-permission":"SYSTEM_MANAGE"},body:new FormData()});
    assert.equal(response.status,400);
    assert.match((await response.json()).error,/valid JPG, PNG or WebP/);
    assert.equal(storedSignatureFiles,0);
    assert.equal(state.revision,1);
  } finally { uploadTools.imageUpload.single=originalSingle; }
});

test("principal signature upload persists once and safely treats a retry as the existing signature",async()=>{
  const form=new FormData();form.append("image",new Blob([signatureBytes],{type:"image/png"}),"principal.png");form.append("reason","Approved signature upload");
  const first=await fetch(origin+"/api/admin/settings/profile/principal-signature",{method:"POST",headers:{"x-role":"ADMIN","x-permission":"SYSTEM_MANAGE"},body:form});
  assert.equal(first.status,200);
  const saved=await first.json();
  assert.equal(saved.unchanged,false);
  assert.equal(storedSignatureFiles,1);
  assert.deepEqual([storedSignatureArgs[0].folder,storedSignatureArgs[0].access],["content","public"]);
  assert.equal(state.revision,2);
  assert.match(state.config.schoolProfile.principalSignatureSha256,/^[a-f0-9]{64}$/);

  // Simulate the client losing the successful response, then retrying the same upload.
  const retryForm=new FormData();retryForm.append("image",new Blob([signatureBytes],{type:"image/png"}),"principal.png");retryForm.append("reason","Retry after response loss");
  const retry=await fetch(origin+"/api/admin/settings/profile/principal-signature",{method:"POST",headers:{"x-role":"ADMIN","x-permission":"SYSTEM_MANAGE"},body:retryForm});
  assert.equal(retry.status,200);
  const replay=await retry.json();
  assert.equal(replay.unchanged,true);
  assert.equal(replay.settings.principalSignatureUrl,saved.settings.principalSignatureUrl);
  assert.equal(storedSignatureFiles,1,"same bytes do not create another local/blob asset");
  assert.equal(state.revision,2,"same bytes do not create another settings version/audit record");

  const refreshed=await (await request("/api/admin/settings")).json();
  assert.equal(refreshed.settings.schoolProfile.principalSignatureUrl,saved.settings.principalSignatureUrl,"the saved signature is present after loading settings again");
});

test("principal signature failure returns useful JSON and does not change the saved signature",async()=>{
  state.config.schoolProfile.principalSignatureUrl="https://blob.example.test/previous.png";
  signatureStoreFailure=new Error("storage temporarily unavailable");
  const form=new FormData();form.append("image",new Blob([signatureBytes],{type:"image/png"}),"principal.png");form.append("reason","Replace principal signature");
  const response=await fetch(origin+"/api/admin/settings/profile/principal-signature",{method:"POST",headers:{"x-role":"ADMIN","x-permission":"SYSTEM_MANAGE"},body:form});
  assert.equal(response.status,500);
  assert.match((await response.json()).error,/Unable to save the principal signature/);
  assert.equal(state.config.schoolProfile.principalSignatureUrl,"https://blob.example.test/previous.png");
  assert.equal(state.revision,1);
});

test("principal signature authorization is checked before file storage",async()=>{
  const form=new FormData();form.append("image",new Blob([signatureBytes],{type:"image/png"}),"principal.png");form.append("reason","Unauthorized attempt");
  const response=await fetch(origin+"/api/admin/settings/profile/principal-signature",{method:"POST",headers:{"x-role":"STAFF","x-permission":"SYSTEM_MANAGE"},body:form});
  assert.equal(response.status,403);
  assert.equal(storedSignatureFiles,0);
});

test("report-sheet templates validate supported fields, layouts and order",async()=>{
  const template=defaultReportSheet();
  assert.equal(await validateSettingsSection(prisma,"reportSheet",template),null);
  assert.match(await validateSettingsSection(prisma,"reportSheet",{...template,pageLayout:"LEGAL"}),/layout is invalid/);
  assert.match(await validateSettingsSection(prisma,"reportSheet",{...template,columns:template.columns.map((column,index)=>({...column,order:index===1?1:column.order}))}),/unique display positions/);
  assert.match(await validateSettingsSection(prisma,"reportSheet",{...template,fields:template.fields.map(field=>field.id==="studentId"?{...field,id:"secretField"}:field)}),/supported IDs/);
});

test("Admin can save and retrieve central settings with previous and new values in audit history",async()=>{
  state.config.schoolProfile.principalSignatureUrl="https://blob.example.test/existing-signature.png";
  state.config.schoolProfile.principalSignatureSha256="a".repeat(64);
  const before=structuredClone(state.config.schoolProfile),after={...before,name:"St Joseph's College"};
  const response=await request("/api/admin/settings/schoolProfile",{method:"PUT",body:{reason:"Approved school name update",settings:after}});
  assert.equal(response.status,200);
  assert.equal((await response.json()).revision,2);
  assert.equal(state.audits.length,1);
  assert.deepEqual(state.audits[0].before.schoolProfile,before);
  assert.deepEqual(state.audits[0].after.schoolProfile,after);
  const fetched=await (await request("/api/admin/settings")).json();
  assert.equal(fetched.settings.schoolProfile.name,after.name);
  assert.equal(fetched.settings.schoolProfile.principalSignatureSha256,"a".repeat(64),"editing unrelated principal/school details preserves the saved signature fingerprint");
  assert.equal((await request("/api/admin/settings/audit")).status,200);
});

test("general school-profile updates cannot inject or replace the signature URL",async()=>{
  const existing="https://blob.example.test/existing-signature.png";
  state.config.schoolProfile.principalSignatureUrl=existing;
  const injected={...state.config.schoolProfile,principalName:"Principal Name",principalSignatureUrl:"https://attacker.example.test/signature.png"};
  const response=await request("/api/admin/settings/schoolProfile",{method:"PUT",body:{reason:"Update principal details",settings:injected}});
  assert.equal(response.status,400);
  assert.match((await response.json()).error,/validated signature upload or removal/);
  assert.equal(state.config.schoolProfile.principalSignatureUrl,existing);
  assert.equal(state.audits.length,0);
});

test("Admin can version, retrieve and audit a report-sheet template",async()=>{
  const template=defaultReportSheet();template.heading="TERM REPORT";template.pageLayout="A4_LANDSCAPE";
  const response=await request("/api/admin/settings/reportSheet",{method:"PUT",body:{reason:"Approved report design",settings:template}});
  assert.equal(response.status,200);
  assert.equal(state.config.reportSheet.heading,"TERM REPORT");
  assert.equal(state.audits[0].section,"reportSheet");
  const current=await (await request("/api/admin/settings")).json();
  assert.equal(current.settings.reportSheet.pageLayout,"A4_LANDSCAPE");
  assert.equal(current.defaultReportSheet.pageLayout,"A4_PORTRAIT");
});

test("invalid updates are rejected and public settings expose only the allowlisted profile",async()=>{
  const invalid=await request("/api/admin/settings/assessment",{method:"PUT",body:{reason:"Update assessment",settings:{caMaxima:[10,10,10,10],examinationMaximum:60,totalMaximum:100,gradeBoundaries:[]}}});
  assert.equal(invalid.status,400);
  const publicResponse=await fetch(origin+"/api/settings/public");
  const publicSettings=await publicResponse.json();
  assert.deepEqual(Object.keys(publicSettings).sort(),["abbreviation","address","colours","email","logoUrl","motto","phone","schoolName"].sort());
  assert.equal("assessment" in publicSettings,false);
  assert.equal("principalName" in publicSettings,false);
});
