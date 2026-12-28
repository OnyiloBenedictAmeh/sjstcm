import test, { before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { assessPromotion, registerPhase5Routes } from "../server/phase5-routes.js";
import { defaultSchoolSettings } from "../server/central-settings.js";

const state = { staffStatus: "CURRENT", payments: [], audits: [], settingsAudits: [], decisions: [], enrollments: [], departmentAssignments: [], departmentAudits: [], armAudits: [], registrations: [], resultRows: [], targetClassName: "JSS 2", requirements: [{ subjectId: "math", term: "FIRST", departmentId: null, scopeKey: "FIRST:COMMON", subject: { id: "math", name: "Math" } }], notOfferedSubjectIds: [], className: "JSS 1", settings: { id: "default", price: 25, scope: "PER_TERM", paymentRequired: true, schoolAddress: "Makurdi" }, central: defaultSchoolSettings(), snapshotConfig: null, periodVersionId: null, revision: 1, studentId: "student-db-1", studentCode: "ST-100", sessionId: "session-1", term: "FIRST", promotionPolicyQuery: null };
let server, origin;
const middlewareAuth = (req, res, next) => { const role = req.get("x-role"); if (!role) return res.status(401).json({ error: "Authentication required" }); req.user = { role, sub: req.get("x-user") || "staff-1" }; next(); };
const allow = (...roles) => (req, res, next) => roles.includes(req.user.role) ? next() : res.status(403).json({ error: "Forbidden" });
const permission = key => (req, res, next) => req.user.role === "ADMIN" || (req.get("x-permissions") || "").split(",").includes(key) ? next() : res.status(403).json({ error: "Forbidden" });
const prisma = {
  $transaction: async callback => { const snapshot = structuredClone({ decisions: state.decisions, enrollments: state.enrollments, departmentAssignments: state.departmentAssignments, departmentAudits: state.departmentAudits, armAudits: state.armAudits }); try { return await callback(prisma); } catch (error) { state.decisions = snapshot.decisions; state.enrollments = snapshot.enrollments; state.departmentAssignments = snapshot.departmentAssignments; state.departmentAudits = snapshot.departmentAudits; state.armAudits = snapshot.armAudits; throw error; } },
  staffProfile: { findUnique: async () => ({ employmentStatus: state.staffStatus }) },
  student: {
    findFirst: async ({ where }) => (where.OR ? (where.OR.some(part => part.id === state.studentId || part.studentId === state.studentCode) ? { id: state.studentId } : null) : where.studentId === state.studentCode ? { id: state.studentId, studentId: state.studentCode, firstName: "Ada", middleName: null, lastName: "Example", enrollments: [{ ...state.enrollments[0], class: { id: "class-1", name: state.className }, departmentAssignments: state.departmentAssignments.map(row => ({ ...row, department: row.department || { id: row.departmentId, name: "Computer Department" } })) }] } : null),
    findUnique: async ({ where }) => where.userId === "student-user" ? { id: state.studentId, studentId: state.studentCode, firstName: "Ada", middleName: null, lastName: "Example", enrollments: [{ ...state.enrollments[0], class: { id: "class-1", name: state.className }, departmentAssignments: state.departmentAssignments.map(row => ({ ...row, department: row.department || { id: row.departmentId, name: "Computer Department" } })) }] } : null
  },
  session: { findUnique: async ({ where }) => [state.sessionId, "session-2"].includes(where.id) ? { id: where.id, name: where.id === state.sessionId ? "2026/2027" : "2027/2028" } : null },
  resultCardSettings: {
    upsert: async () => ({ ...state.settings }), findUnique: async () => ({ ...state.settings }),
    update: async ({ data }) => Object.assign(state.settings, data)
  },
  schoolSettingsCurrent: { findUnique: async () => ({ id: "default", versionId: "central-"+state.revision, version: { id: "central-"+state.revision, revision: state.revision, config: structuredClone(state.central) } }), update: async ({data}) => { state.revision++; return data; } },
  schoolSettingsVersion: { create: async ({data}) => { state.central=structuredClone(data.config); return { id: "central-"+(state.revision+1), revision: state.revision+1, ...data }; }, findUnique: async () => state.snapshotConfig ? { config: structuredClone(state.snapshotConfig) } : null },
  schoolSettingsAudit: { create: async () => ({}) },
  resultCardPayment: {
    create: async ({ data }) => { const row = { id: `payment-${state.payments.length + 1}`, status: "CONFIRMED", ...data }; state.payments.push(row); return { ...row }; },
    findUnique: async ({ where }) => { const row = state.payments.find(item => item.id === where.id); return row ? { ...row } : null; },
    findFirst: async ({ where }) => state.payments.find(row => row.studentId === where.studentId && row.sessionId === where.sessionId && row.status === where.status && (!where.term || row.term === where.term)) || null,
    findMany: async () => state.payments.map(row => ({ ...row })),
    update: async ({ where, data }) => Object.assign(state.payments.find(row => row.id === where.id), data)
  },
  resultCardPaymentAudit: { create: async ({ data }) => { state.audits.push(data); return data; } },
  resultCardSettingsAudit: { create: async ({ data }) => { state.settingsAudits.push(data); return data; } },
  promotionPolicy: { upsert: async args => { state.promotionPolicyQuery = args; return { id: "default", minimumAverage: 45, subjectRequirements: [] }; }, update: async ({data}) => ({id:"default",...data}), findUnique: async () => ({id:"default",minimumAverage:state.central.promotion.minimumAverage,subjectRequirements:state.central.promotion.subjectRequirements}) },
  promotionSubjectRequirement: { deleteMany: async () => ({count:0}), create: async ({data}) => data },
  promotionPolicyAudit: { create: async ({data}) => data },
  classSubjectRequirement: { findMany: async () => structuredClone(state.requirements) },
  studentSubjectRegistration: { findMany: async () => structuredClone(state.registrations) },
  tc1CurriculumSubjectAvailability: { findMany: async ({ where }) => state.notOfferedSubjectIds.filter(subjectId => where.subjectId.in.includes(subjectId)).map(subjectId => ({ subjectId })) },
  subject: { findMany: async ({where}) => [{id:"math"}].filter(row => !where?.id?.in || where.id.in.includes(row.id)) },
  resultSubmission: { findMany: async () => [{ results: [{ studentId: state.studentId, subjectId: "math", attendance: "PRESENT", totalScore: 70 }] }] },
  class: { findUnique: async ({ where }) => ({ id: where.id, name: where.id === "class-1" ? state.className : state.targetClassName }) },
  department: { findUnique: async ({ where }) => where.id === "dept-1" ? { id: "dept-1", name: "Computer Department" } : where.id === "dept-2" ? { id: "dept-2", name: "Carpentry Department" } : null },
  enrollment: {
    findMany: async () => state.enrollments.map(row => ({ ...row, departmentAssignments: state.departmentAssignments.filter(item => item.enrollmentId === row.id).map(item => ({ ...item, department: item.department || { id: item.departmentId, name: "Computer Department" } })), student: { id: row.studentId, studentId: state.studentCode, firstName: "Ada", middleName: null, lastName: "Example", status: "ACTIVE" } })),
    findUnique: async ({ where }) => { const row = state.enrollments.find(item => item.id === where.id); return row ? { ...row, departmentAssignments: state.departmentAssignments.filter(item => item.enrollmentId === row.id), student: { id: row.studentId }, class: { id: row.classId }, session: { id: row.sessionId } } : null; },
    create: async ({ data }) => { const row = { id: `enrollment-${state.enrollments.length + 1}`, ...data }; state.enrollments.push(row); return row; },
    update: async ({ where, data }) => Object.assign(state.enrollments.find(item => item.id === where.id), data)
  },
  studentDepartmentAssignment: {
    findUnique: async ({ where }) => state.departmentAssignments.find(row => row.enrollmentId === where.enrollmentId_term.enrollmentId && row.term === where.enrollmentId_term.term) || null,
    create: async ({ data }) => { const row = { id: `assignment-${state.departmentAssignments.length + 1}`, ...data }; state.departmentAssignments.push(row); return row; },
    update: async ({ where, data }) => Object.assign(state.departmentAssignments.find(row => row.id === where.id), data)
  },
  studentDepartmentAssignmentAudit: { create: async ({ data }) => { state.departmentAudits.push(data); return data; } },
  enrollmentArmAudit: { create: async ({ data }) => { state.armAudits.push(data); return data; } },
  promotionDecision: { findFirst: async () => null, create: async ({ data }) => { const row = { id: `decision-${state.decisions.length + 1}`, ...data }; state.decisions.push(row); return row; } },
  resultPeriod: { findUnique: async () => ({ id: "period-1", sessionId: state.sessionId, term: state.term, settingsVersionId: state.periodVersionId, session: { id: state.sessionId, name: "2026/2027" } }) },
  classResultPublication: { findFirst: async () => ({ id: "pub-1" }) },
  studentSubjectResult: { findMany: async () => structuredClone(state.resultRows) }
  ,resultSubjectExemption: { findMany: async () => [] }
};

before(async () => {
  const app = express(); app.use(express.json());
  registerPhase5Routes(app, prisma, middlewareAuth, allow, permission);
  server = createServer(app); await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { if (server) await new Promise(resolve => server.close(resolve)); });
beforeEach(() => { state.staffStatus = "CURRENT"; state.payments = []; state.audits = []; state.settingsAudits = []; state.decisions = []; state.departmentAssignments = []; state.departmentAudits = []; state.registrations = []; state.targetClassName = "JSS 2"; state.revision = 1; state.periodVersionId = null; state.snapshotConfig = null; state.className = "JSS 1"; state.requirements = [{ subjectId: "math", term: "FIRST", departmentId: null, scopeKey: "FIRST:COMMON", subject: { id: "math", name: "Math" } }]; state.notOfferedSubjectIds = []; state.central = defaultSchoolSettings(); state.central.finance = { ...state.central.finance, price: 25, scope: "PER_TERM", paymentRequired: true, schoolAddress: "Makurdi" }; state.enrollments = [{ id: "enrollment-source", studentId: state.studentId, classId: "class-1", sessionId: state.sessionId, status: "ENROLLED" }]; state.resultRows = [{ enrollmentId: "enrollment-source", studentId: state.studentId, subjectId: "math", subject: { name: "Math" }, ca1Score: 8, ca2Score: 8, ca3Score: 8, ca4Score: 8, caScore: 32, examScore: 50, totalScore: 82, grade: "A", position: 1, attendance: "PRESENT" }]; state.settings = { id: "default", price: 25, scope: "PER_TERM", paymentRequired: true, schoolAddress: "Makurdi" }; });

function request(path, { role = "STAFF", user = "staff-1", permissions = "BURSARY_PAYMENTS_MANAGE", method = "GET", body, headers = {} } = {}) {
  return fetch(`${origin}${path}`, { method, headers: { ...(role ? { "x-role": role } : {}), "x-user": user, "x-permissions": permissions, ...(body ? { "content-type": "application/json" } : {}), ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) });
}

test("promotion eligibility uses the handbook default of 45% and configured subject-pass rules", () => {
  const result = [{ subjectId: "math", attendance: "PRESENT", totalScore: 65 }, { subjectId: "eng", attendance: "PRESENT", totalScore: 55 }];
  assert.equal(assessPromotion({ results: result, requiredSubjectIds: ["math", "eng"] }).eligibility, "ELIGIBLE");
  assert.equal(assessPromotion({ results: [{ subjectId: "math", attendance: "PRESENT", totalScore: 44 }], requiredSubjectIds: ["math"] }).eligibility, "INELIGIBLE");
  assert.equal(assessPromotion({ results: [{ subjectId: "math", attendance: "PRESENT", totalScore: 45 }], requiredSubjectIds: ["math"] }).eligibility, "ELIGIBLE");
  assert.equal(assessPromotion({ results: result, requiredSubjectIds: ["math", "eng"], minimumAverage: 70 }).eligibility, "INELIGIBLE");
  assert.equal(assessPromotion({ results: result, requiredSubjectIds: ["math", "eng"], subjectRequirements: [{ subjectId: "math", minimumScore: 70 }] }).eligibility, "INELIGIBLE");
});

test("missing and absent promotion results are sent for review rather than treated as a pass", () => {
  const complete = [{ subjectId: "math", attendance: "PRESENT", totalScore: 80 }];
  assert.equal(assessPromotion({ results: complete, requiredSubjectIds: ["math", "english"] }).eligibility, "REVIEW_REQUIRED");
  assert.equal(assessPromotion({ results: [{ subjectId: "math", attendance: "ABSENT", totalScore: null }], requiredSubjectIds: ["math"] }).eligibility, "REVIEW_REQUIRED");
});

test("payment records require current authorized bursary staff and configured amount", async () => {
  const body = { studentId: "ST-100", sessionId: "session-1", term: "FIRST", amount: 25, method: "CASH", referenceNumber: "R-1", paidAt: "2026-12-01" };
  assert.equal((await request("/api/admin/result-card/payments", { role: null, method: "POST", body })).status, 401);
  assert.equal((await request("/api/admin/result-card/payments", { method: "POST", body, permissions: "" })).status, 403);
  state.staffStatus = "FORMER";
  assert.equal((await request("/api/admin/result-card/payments", { method: "POST", body })).status, 403);
  state.staffStatus = "CURRENT";
  assert.equal((await request("/api/admin/result-card/payments", { method: "POST", body: { ...body, amount: 20 } })).status, 409);
  assert.equal((await request("/api/admin/result-card/payments", { method: "POST", body })).status, 201);
  assert.equal(state.payments[0].studentId, state.studentId);
  assert.equal(state.audits[0].action, "RECORDED");
  assert.equal(state.payments[0].status, "CONFIRMED");
  assert.equal(state.payments[0].recordedByUserId, "staff-1");
  assert.equal(state.audits[0].actorUserId, "staff-1");
});

test("payment settings are configurable and their change is audited", async () => {
  assert.equal((await request("/api/admin/result-card/settings", { role: "STAFF", permissions: "RESULT_CARD_SETTINGS_MANAGE", method: "PUT", body: { price: 42, scope: "PER_TERM", paymentRequired: false, reason: "Change price" } })).status, 403, "staff cannot edit central settings");
  const response = await request("/api/admin/result-card/settings", { role: "ADMIN", permissions: "", method: "PUT", body: { price: 42.5, scope: "PER_SESSION", paymentRequired: true, schoolAddress: "Makurdi, Benue State", reason: "Fee approved by management" } });
  assert.equal(response.status, 200);
  assert.equal(state.settings.price, 42.5);
  assert.equal(state.settings.scope, "PER_SESSION");
  assert.equal(state.settingsAudits.length, 1);
  assert.equal((await request("/api/admin/result-card/settings", { role: "ADMIN", permissions: "", method: "PUT", body: { price: 0, scope: "PER_TERM", paymentRequired: true, reason: "Invalid free required fee" } })).status, 400);
});

test("promotion settings save centrally, synchronize legacy policy tables, and retain an audit", async () => {
  const response = await request("/api/admin/promotions/policy", { role: "ADMIN", permissions: "", method: "PUT", body: { minimumAverage: 65, subjectRequirements: [{subjectId:"math",minimumScore:55}], reason: "Policy approved by school board" } });
  assert.equal(response.status, 200);
  assert.equal(state.central.promotion.minimumAverage, 65);
  assert.deepEqual(state.central.promotion.subjectRequirements, [{subjectId:"math",minimumScore:55}]);
  assert.equal(state.revision, 2);
});

test("promotion policy loads for authorized admins with the expected structure", async () => {
  const response = await request("/api/admin/promotions/policy", { role: "ADMIN", permissions: "" });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { id: "default", minimumAverage: 45, subjectRequirements: [] });
  assert.deepEqual(state.promotionPolicyQuery, { where: { id: "default" }, create: { id: "default" }, update: {}, include: { subjectRequirements: true } });
  assert.equal((await request("/api/admin/promotions/policy", { role: "STAFF", permissions: "PROMOTIONS_MANAGE" })).status, 403);
});

test("reversal requires a reason and writes an immutable audit event", async () => {
  state.payments.push({ id: "payment-1", studentId: state.studentId, sessionId: state.sessionId, term: "FIRST", status: "CONFIRMED" });
  assert.equal((await request("/api/admin/result-card/payments/payment-1/reverse", { method: "POST", body: { reason: "no" } })).status, 400);
  assert.equal((await request("/api/admin/result-card/payments/payment-1/reverse", { method: "POST", body: { reason: "Receipt entered in error" } })).status, 200);
  assert.equal(state.payments[0].status, "REVERSED");
  assert.equal(state.audits[0].action, "REVERSED");
});

test("payment corrections are reasoned and preserve before-and-after audit snapshots", async () => {
  state.payments.push({ id: "payment-1", studentId: state.studentId, sessionId: state.sessionId, term: "FIRST", amount: 25, referenceNumber: "OLD", status: "CONFIRMED" });
  const response = await request("/api/admin/result-card/payments/payment-1", { method: "PATCH", body: { amount: 25, referenceNumber: "NEW", reason: "Corrected receipt entry" } });
  assert.equal(response.status, 200);
  assert.equal(state.payments[0].referenceNumber, "NEW");
  assert.equal(state.audits[0].action, "CORRECTED");
  assert.equal(state.audits[0].before.referenceNumber, "OLD");
  assert.equal(state.audits[0].after.referenceNumber, "NEW");
});

test("official result card is identity-scoped and payment scope is enforced server-side", async () => {
  let response = await request("/api/student/results/card?sessionId=session-1&term=FIRST&studentId=someone-else", { role: "STUDENT", user: "student-user", permissions: "" });
  assert.equal(response.status, 402);
  state.payments.push({ id: "payment-session", studentId: state.studentId, sessionId: state.sessionId, term: "SECOND", status: "CONFIRMED" });
  state.settings.scope = "PER_SESSION";
  response = await request("/api/student/results/card?sessionId=session-1&term=FIRST", { role: "STUDENT", user: "student-user", permissions: "" });
  assert.equal(response.status, 200);
  const card = await response.json();
  assert.equal(card.student.studentId, "ST-100");
  assert.equal(card.results[0].totalScore, 82);
  assert.equal(card.department, null);
  assert.deepEqual(card.template.columns.map(column => column.id), ["subject", "caScore", "examScore", "totalScore", "grade"], "JSS keeps the existing result-card columns");
});

test("TC result cards show the term department and only its registered curriculum subjects", async () => {
  state.className = "TC1";
  state.settings.paymentRequired = false;
  state.requirements = [
    { subjectId: "computer", term: "FIRST", departmentId: null, scopeKey: "FIRST:COMMON", subject: { id: "computer", name: "Computer Craft Practice" } },
    { subjectId: "welding", term: "FIRST", departmentId: null, scopeKey: "FIRST:COMMON", subject: { id: "welding", name: "Welding and Fabrication" } }
  ];
  state.departmentAssignments = [{ id: "assignment-1", enrollmentId: "enrollment-source", term: "FIRST", departmentId: "dept-1", department: { id: "dept-1", name: "Computer Department" } }];
  state.registrations = [
    { id: "registration-computer", enrollmentId: "enrollment-source", classId: "class-1", sessionId: state.sessionId, term: "FIRST", status: "REGISTERED", departmentId: "dept-1", subjectId: "computer", subject: { id: "computer", name: "Computer Craft Practice" } },
    { id: "registration-welding", enrollmentId: "enrollment-source", classId: "class-1", sessionId: state.sessionId, term: "FIRST", status: "REGISTERED", departmentId: "dept-2", subjectId: "welding", subject: { id: "welding", name: "Welding and Fabrication" } }
  ];
  state.resultRows = [
    { id: "result-computer", enrollmentId: "enrollment-source", studentId: state.studentId, subjectId: "computer", subject: { name: "Computer Craft Practice" }, ca1Score: 8, ca2Score: 9, ca3Score: 8, ca4Score: 9, caScore: 34, examScore: 52, totalScore: 86, grade: "A", position: 1, attendance: "PRESENT" },
    { id: "result-welding", enrollmentId: "enrollment-source", studentId: state.studentId, subjectId: "welding", subject: { name: "Welding and Fabrication" }, ca1Score: 7, ca2Score: 7, ca3Score: 7, ca4Score: 7, caScore: 28, examScore: 42, totalScore: 70, grade: "B", position: 1, attendance: "PRESENT" }
  ];

  const studentResponse = await request("/api/student/results/card?sessionId=session-1&term=FIRST", { role: "STUDENT", user: "student-user", permissions: "" });
  const adminResponse = await request("/api/admin/results/card?studentId=ST-100&sessionId=session-1&term=FIRST", { role: "ADMIN", permissions: "" });
  for (const response of [studentResponse, adminResponse]) {
    assert.equal(response.status, 200);
    const card = await response.json();
    assert.equal(card.class.name, "TC1");
    assert.equal(card.department.name, "Computer Department");
    assert.deepEqual(card.results.map(row => row.subject), ["Computer Craft Practice"]);
    assert.equal(card.results[0].ca1Score, 8);
    assert.equal(card.results[0].totalScore, 86);
    assert.equal(card.summary.average, 86);
    assert.equal(card.summary.overallPosition, "1st of 1");
    assert.deepEqual(card.template.columns.map(column => column.id), ["subject", "ca1Score", "ca2Score", "ca3Score", "ca4Score", "caScore", "examScore", "totalScore", "grade"]);
  }
});

test("Not Offered TC1 First Term subjects are omitted from official cards and promotion requirements", async () => {
  state.className = "TC1";
  state.settings.paymentRequired = false;
  state.requirements = [
    { subjectId: "math", term: "FIRST", departmentId: null, scopeKey: "FIRST:COMMON", subject: { id: "math", name: "Math" } },
    { subjectId: "english", term: "FIRST", departmentId: null, scopeKey: "FIRST:COMMON", subject: { id: "english", name: "English" } }
  ];
  state.notOfferedSubjectIds = ["english"];

  const cardResponse = await request("/api/student/results/card?sessionId=session-1&term=FIRST", { role: "STUDENT", user: "student-user", permissions: "" });
  assert.equal(cardResponse.status, 200);
  const card = await cardResponse.json();
  assert.deepEqual(card.results.map(row => row.subject), ["Math"]);

  const promotionResponse = await request("/api/admin/promotions/candidates?resultPeriodId=period-1&classId=class-1", { role: "ADMIN", permissions: "" });
  assert.equal(promotionResponse.status, 200);
  const [candidate] = await promotionResponse.json();
  assert.equal(candidate.eligibility, "ELIGIBLE");
  assert.equal(candidate.average, 70);
  assert.deepEqual(candidate.missingSubjectIds, []);
});

test("official card uses its result-period template snapshot without bypassing payment authorization",async()=>{
  const config=defaultSchoolSettings();config.finance={...config.finance,price:25,scope:"PER_SESSION",paymentRequired:true,schoolAddress:"Snapshot address"};config.reportSheet.heading="HISTORICAL TEMPLATE";config.reportSheet.pageLayout="A4_LANDSCAPE";config.assessmentDomains=[{type:"AFFECTIVE",name:"Conduct",criteria:["Respect"],scale:[{score:1,label:"Poor"}]}];config.schoolProfile.principalName="Previous Principal";config.schoolProfile.principalSignatureUrl="https://assets.test/previous-signature.png";
  state.periodVersionId="policy-v1";state.snapshotConfig=config;
  state.central.schoolProfile={...state.central.schoolProfile,principalName:"Current Principal",principalSignatureUrl:"https://assets.test/current-signature.png"};
  let response=await request("/api/student/results/card?sessionId=session-1&term=FIRST",{role:"STUDENT",user:"student-user",permissions:""});
  assert.equal(response.status,402,"unpaid students cannot access official print payload");
  state.payments.push({id:"payment-session",studentId:state.studentId,sessionId:state.sessionId,term:"SECOND",status:"CONFIRMED"});
  response=await request("/api/student/results/card?sessionId=session-1&term=FIRST",{role:"STUDENT",user:"student-user",permissions:""});
  assert.equal(response.status,200);const payload=await response.json();
  assert.equal(payload.template.heading,"HISTORICAL TEMPLATE");assert.equal(payload.template.pageLayout,"A4_LANDSCAPE");assert.equal(payload.assessment.caMaxima[0],10);assert.deepEqual(payload.assessmentDomains,config.assessmentDomains);
  assert.equal(payload.school.principalName,"Current Principal");assert.equal(payload.school.principalSignatureUrl,"https://assets.test/current-signature.png","current principal identity overlays the historical period snapshot");
});

test("student and Admin report-card APIs both return the latest principal profile for current and batch printing", async () => {
  state.settings.paymentRequired = false;
  state.periodVersionId = "policy-v1";
  state.snapshotConfig = defaultSchoolSettings();
  state.snapshotConfig.schoolProfile.principalName = "Previous Principal";
  state.snapshotConfig.schoolProfile.principalSignatureUrl = "https://assets.test/old.png";
  state.central.schoolProfile = { ...state.central.schoolProfile, principalName: "Updated Principal", principalSignatureUrl: "https://assets.test/new.png" };

  const student = await request("/api/student/results/card?sessionId=session-1&term=FIRST", { role: "STUDENT", user: "student-user", permissions: "" });
  const admin = await request("/api/admin/results/card?studentId=ST-100&sessionId=session-1&term=FIRST", { role: "ADMIN", permissions: "" });
  assert.equal(student.status, 200);
  assert.equal(admin.status, 200);
  for (const response of [student, admin]) {
    const payload = await response.json();
    assert.equal(payload.school.principalName, "Updated Principal");
    assert.equal(payload.school.principalSignatureUrl, "https://assets.test/new.png");
  }

  const adminSource = await (await import("node:fs/promises")).readFile(new URL("../public/js/admin.js", import.meta.url), "utf8");
  assert.match(adminSource, /api\(`\/api\/admin\/results\/card\?\$\{query\}`\)/, "individual and whole-school batch cards share the live Admin card API");
  assert.match(adminSource, /window\.renderOfficialReport\(payload, doc, \{ actions: false \}\)/, "batch printing renders the same current-settings payload");
});

test("Admin cash recording retains actor and audit, and reprinting does not create another payment", async () => {
  const paymentBody = { studentId: "ST-100", sessionId: "session-1", term: "FIRST", amount: 25, method: "CASH", referenceNumber: "ADMIN-CASH-1", paidAt: "2026-12-01" };
  const recorded = await request("/api/admin/result-card/payments", { role: "ADMIN", user: "admin-7", permissions: "", method: "POST", body: paymentBody });
  assert.equal(recorded.status, 201);
  assert.equal(state.payments.length, 1);
  assert.equal(state.payments[0].status, "CONFIRMED");
  assert.equal(state.payments[0].recordedByUserId, "admin-7");
  assert.equal(state.audits[0].actorUserId, "admin-7");
  assert.match(state.audits[0].reason, /Admin/);
  const url = "/api/admin/results/card?studentId=ST-100&sessionId=session-1&term=FIRST";
  assert.equal((await request(url, { role: "STUDENT", user: "student-user", permissions: "" })).status, 403);
  assert.equal((await request(url, { role: "ADMIN", user: "admin-7", permissions: "" })).status, 200);
  assert.equal((await request(url, { role: "ADMIN", user: "admin-7", permissions: "" })).status, 200);
  assert.equal(state.payments.length, 1, "GET reprints must not create payment records");
});

test("Admin individual printing is blocked until a confirmed payment exists", async () => {
  const url = "/api/admin/results/card?studentId=ST-100&sessionId=session-1&term=FIRST";
  assert.equal((await request(url, { role: "ADMIN", permissions: "" })).status, 402);
});

test("manual promotion approval preserves the old enrollment and creates a new session enrollment", async () => {
  const response = await request("/api/admin/promotions/decisions", { role: "ADMIN", permissions: "", method: "POST", body: { enrollmentId: "enrollment-source", resultPeriodId: "period-1", action: "APPROVE", reason: "Academic review approved", targetClassId: "class-2", targetSessionId: "session-2" } });
  assert.equal(response.status, 201);
  assert.equal(state.enrollments.length, 2);
  assert.equal(state.enrollments[0].status, "PROMOTED");
  assert.equal(state.enrollments[1].studentId, state.studentId);
  assert.equal(state.enrollments[1].sessionId, "session-2");
  assert.equal(state.decisions[0].action, "APPROVE");
});

test("promotion to TC1, TC2 and TC3 assigns the destination department without changing prior enrollment data", async () => {
  for (const [index, className] of ["TC1", "TC2", "TC3"].entries()) {
    state.decisions = []; state.enrollments = [{ id: "enrollment-source", studentId: state.studentId, classId: "class-1", sessionId: state.sessionId, status: "ENROLLED" }]; state.departmentAssignments = []; state.targetClassName = className;
    const response = await request("/api/admin/promotions/decisions", { role: "ADMIN", permissions: "", method: "POST", body: { enrollmentId: "enrollment-source", resultPeriodId: "period-1", action: "APPROVE", reason: "Technical placement approved", targetClassId: `tc-${index + 1}`, targetSessionId: "session-2", targetDepartmentId: "dept-1" } });
    assert.equal(response.status, 201, `${className}: ${await response.clone().text()}`);
    const destination = state.enrollments[1];
    assert.equal(destination.studentId, state.studentId); assert.equal(destination.classId, `tc-${index + 1}`);
    assert.deepEqual(state.departmentAssignments.filter(row => row.enrollmentId === destination.id).map(row => [row.term, row.departmentId]), [["FIRST", "dept-1"], ["SECOND", "dept-1"], ["THIRD", "dept-1"]]);
    assert.equal(state.enrollments[0].status, "PROMOTED");
    assert.equal(destination.arm, className === "TC3" ? null : "B");
  }
});

test("promotion derives a new TC arm from destination department and refuses missing department", async () => {
  state.decisions = []; state.enrollments = [{ id: "enrollment-source", studentId: state.studentId, classId: "class-1", sessionId: state.sessionId, status: "ENROLLED", arm: "B" }]; state.departmentAssignments = []; state.armAudits = []; state.targetClassName = "TC2";
  const moved = await request("/api/admin/promotions/decisions", { role: "ADMIN", permissions: "", method: "POST", body: { enrollmentId: "enrollment-source", resultPeriodId: "period-1", action: "APPROVE", reason: "Department review approved", targetClassId: "tc-2", targetSessionId: "session-2", targetDepartmentId: "dept-2" } });
  assert.equal(moved.status, 201, await moved.clone().text());
  assert.equal(state.enrollments[1].arm, "A", "new department determines the new enrollment arm");
  assert.equal(state.armAudits[0].newArm, "A");
  assert.match(state.armAudits[0].reason, /Carpentry Department/);
  assert.equal(state.enrollments[0].arm, "B", "prior enrollment arm remains unchanged");

  state.decisions = []; state.enrollments = [{ id: "enrollment-source", studentId: state.studentId, classId: "class-1", sessionId: state.sessionId, status: "ENROLLED" }]; state.departmentAssignments = []; state.armAudits = [];
  const missing = await request("/api/admin/promotions/decisions", { role: "ADMIN", permissions: "", method: "POST", body: { enrollmentId: "enrollment-source", resultPeriodId: "period-1", action: "APPROVE", reason: "No destination department", targetClassId: "tc-2", targetSessionId: "session-2" } });
  assert.equal(missing.status, 409);
  assert.equal(state.enrollments.length, 1);
  assert.equal(state.decisions.length, 0);
});

test("technical promotion carries existing term departments and rejects missing required assignments atomically", async () => {
  state.targetClassName = "TC3";
  state.departmentAssignments = ["FIRST", "SECOND", "THIRD"].map(term => ({ id: `source-${term}`, enrollmentId: "enrollment-source", term, departmentId: "dept-1" }));
  const carried = await request("/api/admin/promotions/decisions", { role: "ADMIN", permissions: "", method: "POST", body: { enrollmentId: "enrollment-source", resultPeriodId: "period-1", action: "APPROVE", reason: "Technical placement approved", targetClassId: "tc-3", targetSessionId: "session-2" } });
  assert.equal(carried.status, 201, await carried.clone().text());
  assert.deepEqual(state.departmentAssignments.filter(row => row.enrollmentId === state.enrollments[1].id).map(row => row.departmentId), ["dept-1", "dept-1", "dept-1"]);

  state.decisions = []; state.enrollments = [{ id: "enrollment-source", studentId: state.studentId, classId: "class-1", sessionId: state.sessionId, status: "ENROLLED" }]; state.departmentAssignments = [];
  const rejected = await request("/api/admin/promotions/decisions", { role: "ADMIN", permissions: "", method: "POST", body: { enrollmentId: "enrollment-source", resultPeriodId: "period-1", action: "APPROVE", reason: "Technical placement approved", targetClassId: "tc-3", targetSessionId: "session-2" } });
  assert.equal(rejected.status, 400); assert.equal(state.enrollments.length, 1); assert.equal(state.decisions.length, 0);
});
