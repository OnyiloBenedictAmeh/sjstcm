import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { calculateTermAverage } from "../public/js/student-results.js";

test("term average counts only complete present scores and reports excluded absences and incompletes", () => {
  const result = calculateTermAverage([
    { attendance: "PRESENT", totalScore: 80 },
    { attendance: "PRESENT", totalScore: 60 },
    { attendance: "ABSENT", totalScore: null },
    { attendance: "PRESENT", totalScore: null }
  ]);
  assert.equal(result.average, 70);
  assert.equal(result.eligibleCount, 2);
  assert.equal(result.absentCount, 1);
  assert.equal(result.incompleteCount, 1);
});

test("term average is unavailable when no complete present subjects are eligible", () => {
  assert.deepEqual(calculateTermAverage([{ attendance: "ABSENT", totalScore: null }]), { average: null, eligibleCount: 0, absentCount: 1, incompleteCount: 0, reviewCount: 0, zeroCount: 0 });
});

test("versioned result policies count configured zeroes and report unresolved cases", () => {
  const result = calculateTermAverage([
    { sessionId:"s1",term:"FIRST",class:{id:"c1"},attendance:"PRESENT",totalScore:80,resultPolicies:{absent:"COUNT_AS_ZERO",exempt:"COUNT_AS_ZERO",incomplete:"REVIEW_REQUIRED"},exemptSubjectIds:["science"] },
    { sessionId:"s1",term:"FIRST",class:{id:"c1"},attendance:"ABSENT",totalScore:null,resultPolicies:{absent:"COUNT_AS_ZERO",exempt:"COUNT_AS_ZERO",incomplete:"REVIEW_REQUIRED"},exemptSubjectIds:["science"] },
    { sessionId:"s1",term:"FIRST",class:{id:"c1"},attendance:"PRESENT",totalScore:null,resultPolicies:{absent:"COUNT_AS_ZERO",exempt:"COUNT_AS_ZERO",incomplete:"REVIEW_REQUIRED"},exemptSubjectIds:["science"] }
  ]);
  assert.equal(result.average, 80/3);
  assert.equal(result.zeroCount, 2);
  assert.equal(result.reviewCount, 1);
});

test("Student Portal separates published term results from legacy AcademicRecord history", async () => {
  const [html, js, renderer] = await Promise.all([
    readFile(new URL("../public/student/index.html", import.meta.url), "utf8"),
    readFile(new URL("../public/js/student-results.js", import.meta.url), "utf8"),
    readFile(new URL("../public/js/official-report.js", import.meta.url), "utf8")
  ]);
  assert.match(html, /id="term-results-session"/);
  assert.match(html, /id="term-results-term"/);
  assert.match(html, /js\/student-results\.js/);
  assert.match(html, /Legacy academic records/);
  for (const field of ["CA1 / 10", "CA2 / 10", "CA3 / 10", "CA4 / 10", "CA subtotal / 40", "Examination / 60", "Total / 100", "Grade", "Position"]) assert.ok(js.includes(field), `missing result column: ${field}`);
  assert.ok(js.includes("/api/student/results?"));
  assert.match(js, /Unconfigured absent or incomplete subjects remain excluded/);
  assert.match(js, /textContent/);
  assert.doesNotMatch(js, /innerHTML/);
});

test("official result-card printing calls the protected identity-scoped card endpoint", async () => {
  const [html, js, renderer] = await Promise.all([
    readFile(new URL("../public/student/index.html", import.meta.url), "utf8"),
    readFile(new URL("../public/js/student-results.js", import.meta.url), "utf8"),
    readFile(new URL("../public/js/official-report.js", import.meta.url), "utf8")
  ]);
  assert.match(html, /id="official-result-card"/);
  assert.match(js, /api\/student\/results\/card\?/);
  assert.match(js, /window\.open/);
  assert.match(js, /credentials: "include"/);
  assert.match(js, /response\.ok/);
  assert.match(js, /payment authorization/);
  assert.match(js, /renderOfficialReport\(payload, doc\)/);
  assert.match(renderer, /payload\.template/);
  assert.match(renderer, /payload\.results\|\|\[\]/);
  assert.match(renderer, /STUDENT ID/);
  assert.match(renderer, /report-watermark/);
  assert.match(renderer, /CA \(40\)/);
  assert.match(renderer, /Examination \(60\)/);
  assert.match(renderer, /doc\.createTextNode/);
  assert.match(renderer, /doc\.defaultView\.print\(\)/);
  assert.match(js, /textContent/);
  assert.doesNotMatch(js, /innerHTML/);
});

test("official report renderer preserves all supplied subjects and printable page structure", async () => {
  const renderer = await readFile(new URL("../public/js/official-report.js", import.meta.url), "utf8");
  assert.match(renderer, /for\(const result of payload\.results\|\|\[\]\)/);
  assert.match(renderer, /break-inside:avoid/);
  assert.match(renderer, /table-header-group/);
  assert.match(renderer, /opacity:\.065/);
  assert.match(renderer, /Punctuality.*Neatness.*Honesty.*Cooperation.*Responsibility.*Self-control.*Leadership.*Respect.*Attentiveness.*Perseverance/);
  assert.match(renderer, /Handwriting.*Drawing.*Practical Skills.*Sports.*Craftsmanship.*Coordination/);
  assert.match(renderer, /Rating: 1 Poor.*2 Fair.*3 Good.*4 Very Good.*5 Excellent/);
  assert.match(renderer, /report-domain-rating/);
  assert.match(renderer, /Grading Key/);
  assert.match(renderer, /Principal's Remark/);
  assert.doesNotMatch(renderer, /Admission Number/);
  assert.match(renderer,/payload\.school\?\.principalName/);
  assert.match(renderer,/payload\.school\?\.principalSignatureUrl/);
  assert.doesNotMatch(renderer,/Class Teacher\x27s Signature/);
  assert.doesNotMatch(renderer,/Parent \/ Guardian/);
  assert.match(renderer,/if\(principalName\|\|safeUrl\(signatureUrl\)\)/);
  assert.match(renderer, /technicalCollege \? "Technical College class" : "Class"/);
  assert.match(renderer, /\[\["Department",departmentLabel\]\]/);
  assert.match(renderer, /official-report\.technical-college \.report-results/);
  const phases=await readFile(new URL("../server/phase5-routes.js",import.meta.url),"utf8");
  assert.equal((phases.match(/principalSignatureUrl: settings\.schoolProfile\?\.principalSignatureUrl/g)||[]).length,2,"student portal and Admin result cards both include the saved signature");
  assert.match(phases, /technicalCollegeResultColumns/);
  assert.match(phases, /classTermStudent\?\.results \|\| \[\]/);
});
