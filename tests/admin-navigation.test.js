import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [html, js, css, server, portal] = await Promise.all([
  readFile(new URL("../public/admin/admin.html", import.meta.url), "utf8"),
  readFile(new URL("../public/js/admin.js", import.meta.url), "utf8"),
  readFile(new URL("../public/css/admin.css", import.meta.url), "utf8"),
  readFile(new URL("../server/index.js", import.meta.url), "utf8"),
  readFile(new URL("../public/js/portal.js", import.meta.url), "utf8")
]);

test("Admin refresh and direct subpage URLs restore the requested section and preserve navigation history", () => {
  assert.match(js, /const pathSection = location\.pathname\.match/);
  assert.match(js, /const requestedSection = decodeURIComponent/);
  assert.match(js, /window\.addEventListener\("popstate"/);
  assert.match(js, /window\.history\.pushState\(\{ adminSection: section \}/);
  assert.match(js, /returnTo=\$\{encodeURIComponent\(returnTo\)\}/);
  assert.match(portal, /function adminReturnDestination\(\)/);
  assert.match(portal, /url\.origin === window\.location\.origin && url\.pathname\.startsWith\("\/admin\/"\)/);
  assert.match(server, /app\.get\("\/admin\/:section"/);
  assert.match(server, /if \(!ADMIN_SUBPAGE_PATHS\.has\(req\.params\.section\)\) return next\(\)/);
  assert.match(js, /window\.history\.pushState\(\{ adminSection: section \}/);
  assert.match(js, /window\.addEventListener\("popstate"/);
  assert.doesNotMatch(js, /Adding gallery photo\.\.\.[\s\S]{0,500}method:\s*"POST"/);
  assert.match(js, /const endpoint = contentEndpoints\[type\] \+ \(id \? `\/\$\{encodeURIComponent\(id\)\}` : ""\)/);
});

test("Admin navigation has unique IDs and a matching section for every navigation target", () => {
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length, "Admin HTML must not contain duplicate IDs");
  const navTargets = [...html.matchAll(/class="admin-nav-item[^\"]*"[^>]*data-section="([^"]+)"|data-section="([^"]+)"[^>]*class="admin-nav-item[^\"]*"/g)]
    .map(match => match[1] || match[2]);
  assert.ok(navTargets.length > 0, "navigation targets should be discoverable");
  for (const target of navTargets) assert.ok(ids.includes(`section-${target}`), `missing section-${target}`);
  assert.match(js, /results:\s*\{\s*title:\s*"Results"\s*\}/, "Results needs navigation metadata before openSection can activate it");
  assert.match(js, /item\.id\s*===\s*`section-\$\{section\}`/, "section activation should follow the selected data-section target");
  assert.match(js, /item\.dataset\.section\s*===\s*section/, "navigation active state should follow the selected section");
});

test("Add Student is a fixed, scroll-contained dialog that closes safely on navigation", () => {
  assert.match(html, /id="add-student-modal"[^>]*aria-hidden="true"/);
  assert.match(html, /role="dialog" aria-modal="true" aria-labelledby="add-student-title"/);
  assert.match(html, /id="add-student-form"/);
  assert.match(js, /if \(!closeStudentForm\(\)\) return;/);
  assert.match(js, /studentFormState && !studentFormState\.canClose/);
  assert.match(js, /createStudentFormState\(\$\("#add-student-form"\)\)/);
  assert.match(js, /event\.target === event\.currentTarget\) closeStudentForm/);
  assert.match(js, /event\.key === "Escape"[\s\S]{0,180}closeStudentForm/);
  assert.match(css, /#add-student-modal:not\(\.hidden\)\s*\{\s*position:\s*fixed/);
  assert.match(css, /#add-student-modal \.modal > form[^\n]*overflow-y:\s*auto/);
  assert.match(css, /\.admin-body\.admin-modal-open\s*\{\s*overflow:\s*hidden/);
});

test("Batch class printing remains multi-select and stays inside responsive container width", () => {
  assert.match(html, /id="printing-classes-select" multiple size="7"/);
  assert.match(js, /printing-classes-select[\s\S]{0,500}selectedOptions/);
  assert.match(css, /\.printing-class-label > select[^\n]*width:\s*100%[^\n]*overflow-x:\s*hidden/);
  assert.match(html, /id="printing-all"/);
  assert.match(html, /id="printing-preview-print"/);
});

test("Student department filtering stays on one enrollment and supports department sorting and grouping", () => {
  assert.match(server, /const enrollmentWhere = studentEnrollmentFilters\(req\.query\)/);
  assert.match(server, /where:\s*Object\.keys\(enrollmentWhere\)\.length\s*\?\s*enrollmentWhere/);
  assert.match(server, /const departmentSort = req\.query\.sort === "department"/);
  assert.match(server, /sortStudentsByDepartment\(studentRows\)/);
  assert.match(js, /student-department-group/);
  assert.match(html, /id="student-sort-filter"/);
  assert.match(html, /<th>Department<\/th>/);
  assert.match(js, /Department Pending \(TC1 First Term\)/);
  assert.match(server, /student-list-organization\.js/);
});

test("Initial student registration accepts a term-scoped department assignment", () => {
  assert.match(html, /id="new-student-department-term"/);
  assert.match(html, /id="new-student-department"/);
  assert.match(server, /departmentTerm/);
  assert.match(server, /validateDepartmentChoice\(prisma, \{ className: initialEnrollmentClass\.name/);
  assert.match(server, /saveEnrollmentDepartment\(tx, \{ enrollmentId: enrollment\.id/);
});

test("Results navigation retains permission gates and has responsive shared control styling", () => {
  assert.match(js, /section === "results"[^\n]*alumniCan\("ACADEMICS_MANAGE"\)[^\n]*alumniCan\("RESULTS_REVIEW"\)[^\n]*alumniCan\("RESULTS_ENTRY"\)/);
  assert.match(html, /data-section="results"/);
  assert.match(html, /id="section-results"/);
  assert.match(css, /\.admin-body input:not\(\[type="checkbox"\]\)/);
  assert.match(css, /:focus-visible/);
  assert.match(css, /@media \(max-width: 900px\)/);
  assert.match(css, /@media \(max-width: 600px\)/);
});

test("Admin score entry binds assignments to matching sessions and selects available options", () => {
  assert.match(js, /resultState\.teacherPeriods = resultState\.periods\.map\(period => \(\{[\s\S]*assignment\.sessionId === period\.sessionId/);
  assert.match(js, /if \(!assignmentSelect\.value\)[\s\S]*firstAssignment\.value/);
  assert.match(js, /if \(firstOpenPeriod\) select\.value = firstOpenPeriod\.id/);
  assert.match(js, /No result period is selected for this assignment/);
});

test("Central School Settings navigation is Admin and SYSTEM_MANAGE gated", () => {
  assert.match(html, /data-section="settings" id="school-settings-nav-item"[^>]*hidden/);
  assert.match(html, /id="section-settings" hidden/);
  assert.match(js, /sectionInfo[\s\S]*settings:\s*\{\s*title: "School Settings"\s*\}/);
  assert.match(js, /section === "settings" && \(currentUser\?\.role !== "ADMIN" \|\| !alumniCan\("SYSTEM_MANAGE"\)\)/);
  for (const section of ["schoolProfile","academic","assessment","promotion","resultPolicies","finance","assessmentDomains"]) assert.match(html, new RegExp('data-settings-form="' + section + '"'));
  assert.match(css, /\.school-settings-pane\s*\{\s*display:\s*none/);
  assert.match(css, /\.school-settings-pane\.active\s*\{\s*display:\s*block/);
});

test("Report-Sheet Designer is permission-gated and exposes layout, field ordering, preview and default controls",()=>{
  assert.match(html,/data-section="report-sheet" id="report-sheet-nav-item"[^>]*hidden/);
  assert.match(html,/id="section-report-sheet" hidden/);
  assert.match(html,/id="report-sheet-form"/);assert.match(html,/id="report-sheet-preview"/);
  assert.match(html,/id="report-sheet-reset"/);assert.match(html,/name="pageLayout"/);
  assert.match(js,/section === "report-sheet" && \(currentUser\?\.role !== "ADMIN" \|\| !alumniCan\("SYSTEM_MANAGE"\)\)/);
  assert.match(js,/api\("\/api\/admin\/settings\/reportSheet"/);
  assert.match(css,/\.report-sheet-preview/);
});

test("Phase 5 payment and promotion tools are visible only to their authorized Admin or staff groups", () => {
  assert.match(html, /data-result-tab="payments"/);
  assert.match(html, /data-result-tab="promotions"/);
  assert.match(html, /id="result-card-settings-form"/);
  assert.match(html, /id="result-card-payment-form"/);
  assert.match(html, /id="admin-result-card-form"/);
  assert.match(js, /api\(`\/api\/admin\/results\/card\?/);
  assert.match(js, /currentUser\?\.role !== "ADMIN"/);
  assert.match(html, /id="promotion-policy-form"/);
  assert.match(js, /alumniCan\("BURSARY_PAYMENTS_MANAGE"\)/);
  assert.match(js, /alumniCan\("RESULT_CARD_SETTINGS_MANAGE"\)/);
  assert.match(js, /data-promotion-action/);
});

test("Form Master roster navigation is permission-gated and has a matching management section", () => {
  assert.match(html, /data-section="form-master"[^>]*hidden/);
  assert.match(html, /id="section-form-master" hidden/);
  assert.match(js, /"form-master"\s*:\s*\{\s*title: "Class Roster"\s*\}/);
  assert.match(js, /section === "form-master"[^{]*FORM_CLASS_MANAGE/);
  assert.match(js, /currentUser\.role === "STAFF" && alumniCan\("FORM_CLASS_MANAGE"\)/);
  assert.match(html, /id="form-master-assignment-select"/);
});

test("Form Master CSV and Excel workflow exposes preview, row feedback and automatic IDs", () => {
  for (const id of ["form-master-csv-form", "form-master-preview-import", "form-master-commit-import", "form-master-import-preview", "form-master-individual-form", "form-master-assignment-form", "pending-student-registrations-list"]) assert.match(html, new RegExp(`id="${id}"`));
  assert.match(html, /accept="[^"]*\.xlsx[^"]*\.csv[^"]*"/);
  assert.match(js, /\/preview`/);
  assert.match(js, /\/import`/);
  assert.match(js, /changed after preview/);
  assert.match(js, /Permanent Student ID: \$\{response\.student\.studentId\}/);
  assert.match(js, /workbookBase64/);
  assert.match(js, /student-registration-requests/);
});

test("Homepage Banners navigation and section are permission-gated and linked to the management interface", () => {
  assert.match(html, /data-section="homepage-banners"[^>]*hidden/);
  assert.match(html, /id="section-homepage-banners" hidden/);
  assert.match(js, /\{ keys: \["CONTENT_MANAGE"\], title: "Homepage Banners"/);
  assert.match(js, /"homepage-banners"\s*:\s*\{\s*title: "Homepage Banners"\s*\}/);
  assert.match(js, /section === "homepage-banners" && !canManageHomepageBanners\(\)/);
  assert.match(js, /currentUser\?\.permissions\?\.includes\("CONTENT_MANAGE"\)/);
  assert.match(js, /const homepageBannersEndpoint = "\/api\/admin\/homepage-banners"/);
});

test("Homepage Banner editor provides accessible image upload, preview, publication feedback, and CRUD controls", () => {
  for (const id of ["homepage-banner-form", "homepage-banner-list", "homepage-banner-form-status", "homepage-banner-limit", "homepage-banner-image-preview", "homepage-banner-preview-heading", "homepage-banner-preview-description"]) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.match(html, /name="imageAlt" maxlength="500" autocomplete="off"/);
  assert.doesNotMatch(html, /name="imageAlt"[^>]*required/);
  assert.match(html, /name="heading"[^>]*required/);
  assert.match(html, /name="image" type="file" accept="image\/jpeg,image\/png,image\/webp"/);
  assert.match(html, /name="isPublished" type="checkbox"/);
  assert.match(html, /aria-live="polite"/);
  assert.match(js, /data-homepage-banner-publish/);
  assert.match(js, /data-homepage-banner-delete/);
  assert.match(js, /Unpublish one before publishing another/);
  assert.match(js, /\/publication`\, \{ method: "PATCH"/);
  assert.match(js, /You do not have permission to manage homepage banners/);
});

test("Homepage Banner actions wait for API confirmation and use the returned publication state", () => {
  assert.match(js, /updatedBanner = await api\(`\$\{homepageBannersEndpoint\}\/\$\{encodeURIComponent\(id\)\}\/publication`/);
  assert.match(js, /typeof updatedBanner\?\.isPublished !== "boolean"/);
  assert.match(js, /Banner \$\{updatedBanner\.isPublished \? "published" : "unpublished"\}\./);
  assert.match(js, /await api\(id \? `\$\{homepageBannersEndpoint\}\/\$\{encodeURIComponent\(id\)\}` : homepageBannersEndpoint/);
  assert.match(js, /setMessage\("#homepage-banner-form-status", "Saving banner\.\.\."\)/);
});
