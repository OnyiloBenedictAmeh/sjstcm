import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import "../public/js/admin-ui-workflows.js";

const { createStudentFormState, applyPrincipalSignatureResult, restorePrincipalSignaturePreview } = globalThis.AdminUIWorkflows;
const makeField = (name, value = "", type = "text") => ({ name, value, type, checked: false, files: [] });
const makeForm = (...elements) => ({ elements });

test("student dirty state ignores untouched values and only asks about changed student form data", () => {
  const studentForm = makeForm(makeField("classId", "tc1", "select-one"), makeField("firstName"), makeField("provisionPortalAccount", "on", "checkbox"));
  const state = createStudentFormState(studentForm);
  let confirmationCalls = 0;
  assert.equal(state.canClose(() => { confirmationCalls++; return false; }), true);

  // Changes in a separate principal details/signature form are not observed by this state.
  const principalForm = makeForm(makeField("principalName", "Principal"), makeField("reason", "Update details"));
  principalForm.elements[0].value = "New principal";
  principalForm.elements[1].value = "Approved edit";
  assert.equal(state.canClose(() => { confirmationCalls++; return false; }), true);
  assert.equal(confirmationCalls, 0);

  studentForm.elements[1].value = "Ada";
  assert.equal(state.isDirty(), true);
  assert.equal(state.canClose(() => { confirmationCalls++; return false; }), false);
  assert.equal(confirmationCalls, 1);
  assert.equal(state.canClose(() => true), true);
});

test("successful student creation can reset the form baseline without a stale warning", () => {
  const firstName = makeField("firstName");
  const retainedClass = makeField("classId", "tc1", "select-one");
  const form = makeForm(firstName, retainedClass);
  const state = createStudentFormState(form);
  firstName.value = "Chika";
  assert.equal(state.isDirty(), true);
  firstName.value = ""; // successful submit called form.reset()
  retainedClass.value = "tc1"; // Add Another retains class/session by design
  state.markClean();
  assert.equal(state.isDirty(), false);
  assert.equal(state.canClose(() => assert.fail("clean form must not prompt")), true);
});

test("signature upload result updates the preview and cached settings immediately", () => {
  const cache = { revision: 2, versionId: "v2", settings: { schoolProfile: { principalName: "Principal" } } };
  let revoked = "";
  const previousRevoke = URL.revokeObjectURL;
  URL.revokeObjectURL = value => { revoked = value; };
  try {
    const preview = { src: "blob:pending", hidden: false, dataset: { objectUrl: "blob:pending" } };
    const empty = { hidden: false };
    const settings = applyPrincipalSignatureResult(cache, { revision: 3, versionId: "v3", settings: { principalName: "Principal", principalSignatureUrl: "https://blob.test/signature.png" } }, preview, empty);
    assert.equal(settings.principalSignatureUrl, "https://blob.test/signature.png");
    assert.equal(cache.revision, 3);
    assert.equal(cache.versionId, "v3");
    assert.equal(cache.settings.schoolProfile.principalSignatureUrl, preview.src);
    assert.equal(preview.hidden, false);
    assert.equal(empty.hidden, true);
    assert.equal(revoked, "blob:pending");
  } finally { URL.revokeObjectURL = previousRevoke; }
});

test("failed signature upload restores the previously saved preview", () => {
  const cache = { settings: { schoolProfile: { principalSignatureUrl: "/uploads/content/saved.png" } } };
  const preview = { src: "blob:unsaved", hidden: false, dataset: { objectUrl: "blob:unsaved" } };
  const empty = { hidden: false };
  restorePrincipalSignaturePreview(cache, preview, empty);
  assert.equal(preview.src, "/uploads/content/saved.png");
  assert.equal(preview.hidden, false);
  assert.equal(empty.hidden, true);
  assert.equal(preview.dataset.objectUrl, undefined);
});

test("signature response handling never reloads settings as part of the successful upload path", async () => {
  const js = await readFile(new URL("../public/js/admin.js", import.meta.url), "utf8");
  const upload = js.match(/\$\("#principal-signature-upload-form"\)[\s\S]*?\n\s*\$\("#principal-signature-upload-form \[name=image\]"\)/)?.[0] || "";
  assert.match(upload, /applyPrincipalSignatureResult\(centralSettingsCache,result/);
  assert.doesNotMatch(upload, /await loadCentralSettings\(\)/);
  assert.match(upload, /result\.unchanged\?/);
});

test("student modal navigation is guarded only by the Add Student form state", async () => {
  const js = await readFile(new URL("../public/js/admin.js", import.meta.url), "utf8");
  assert.match(js, /createStudentFormState\(\$\("#add-student-form"\)\)/);
  assert.match(js, /studentFormState && !studentFormState\.canClose/);
  assert.match(js, /studentFormState\?\.markClean\(\)/);
  assert.doesNotMatch(js.match(/function closeStudentForm\(\)[\s\S]*?\n\}/)?.[0] || "", /principal|settings-form/);
});
