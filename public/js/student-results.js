const TERM_OPTIONS = [
  ["FIRST", "First term"],
  ["SECOND", "Second term"],
  ["THIRD", "Third term"]
];

export function calculateTermAverage(results) {
  const eligible = results.filter(result => result.attendance === "PRESENT" && Number.isFinite(result.totalScore) && result.totalScore >= 0 && result.totalScore <= 100);
  const scores = eligible.map(result => result.totalScore);
  return {
    average: scores.length ? scores.reduce((sum, score) => sum + score, 0) / scores.length : null,
    eligibleCount: scores.length,
    absentCount: results.filter(result => result.attendance === "ABSENT").length,
    incompleteCount: results.filter(result => result.attendance !== "ABSENT" && result.totalScore == null).length
  };
}

const TERMS = new Set(TERM_OPTIONS.map(([key]) => key));
const termLabel = term => TERM_OPTIONS.find(([key]) => key === term)?.[1] || term;
const byId = id => document.getElementById(id);

function addCell(row, value, header = false) {
  const cell = document.createElement(header ? "th" : "td");
  if (header) cell.scope = "col";
  cell.textContent = value == null || value === "" ? "—" : String(value);
  row.append(cell);
  return cell;
}

function showMessage(message, kind = "info") {
  const status = byId("term-results-status");
  if (!status) return;
  status.className = `form-status term-results-status ${kind}`;
  status.textContent = message;
}

function renderResults(results) {
  const host = byId("term-results-table");
  const summary = byId("term-results-summary");
  host.replaceChildren();
  summary.replaceChildren();
  const printButton = byId("official-result-card");
  if (printButton) printButton.disabled = results.length === 0;
  if (!results.length) {
    showMessage("No results have been published for this session and term. Results will appear here after the school publishes them.", "empty");
    return;
  }

  showMessage(`${results.length} published subject result${results.length === 1 ? "" : "s"} loaded.`, "success");
  const calculation = calculateTermAverage(results);
  const averageCard = document.createElement("div");
  averageCard.className = "term-results-average";
  const averageTitle = document.createElement("strong");
  averageTitle.textContent = "Informational overall average";
  const averageValue = document.createElement("span");
  averageValue.textContent = calculation.average == null ? "Not available" : `${calculation.average.toFixed(2)} / 100`;
  const averageDetails = document.createElement("small");
  averageDetails.textContent = calculation.average == null
    ? "No complete, present subject scores are available for this term."
    : `Calculated from ${calculation.eligibleCount} complete, present subject${calculation.eligibleCount === 1 ? "" : "s"}.`;
  averageCard.append(averageTitle, averageValue, averageDetails);
  summary.append(averageCard);

  const policyNote = document.createElement("p");
  policyNote.className = "term-results-policy-note";
  policyNote.textContent = `This informational average uses complete present scores only. ${calculation.absentCount} absent and ${calculation.incompleteCount} incomplete result${calculation.absentCount + calculation.incompleteCount === 1 ? " is" : "s are"} not included. The school has not defined how absent, exempt or incomplete subjects affect an official average; exempt subjects may not appear in this result list.`;
  summary.append(policyNote);

  const wrapper = document.createElement("div");
  wrapper.className = "table-wrap term-results-table-wrap";
  const table = document.createElement("table");
  table.className = "term-results-table";
  const caption = document.createElement("caption");
  caption.className = "visually-hidden";
  caption.textContent = "Published subject results for the selected session and term";
  table.append(caption);
  const head = document.createElement("thead");
  const heading = document.createElement("tr");
  ["Subject", "Attendance", "CA1 / 10", "CA2 / 10", "CA3 / 10", "CA4 / 10", "CA subtotal / 40", "Examination / 60", "Total / 100", "Grade", "Position"].forEach(value => addCell(heading, value, true));
  head.append(heading);
  const body = document.createElement("tbody");
  for (const result of results) {
    const row = document.createElement("tr");
    const absent = result.attendance === "ABSENT";
    addCell(row, result.subject?.name);
    addCell(row, absent ? "Absent" : "Present");
    for (const key of ["ca1Score", "ca2Score", "ca3Score", "ca4Score", "caScore", "examScore", "totalScore", "grade", "position"]) addCell(row, absent ? null : result[key]);
    body.append(row);
  }
  table.append(head, body);
  wrapper.append(table);
  host.append(wrapper);
}

function appendTextElement(parent, tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text == null || text === "" ? "—" : String(text);
  if (className) node.className = className;
  parent.append(node);
  return node;
}

async function printOfficialResultCard() {
  const sessionId = byId("term-results-session").value, term = byId("term-results-term").value;
  const status = byId("official-result-card-status");
  const popup = window.open("", "_blank");
  if (!popup) { status.textContent = "Allow pop-ups to open the official result card."; return; }
  status.textContent = "Checking publication and payment authorization…";
  try {
    const query = new URLSearchParams({ sessionId, term });
    const response = await fetch(`/api/student/results/card?${query}`, { credentials: "include", cache: "no-store" });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "The official result card is unavailable.");
    const doc = popup.document;
    doc.open(); doc.write("<!doctype html>"); doc.close();
    doc.title = "Official student result card";
    const style = doc.createElement("style");
    style.textContent = "body{font:14px Arial,sans-serif;color:#15243a;margin:28px}header{text-align:center;border-bottom:3px solid #142c4f;padding-bottom:14px;margin-bottom:20px}header img{width:78px;height:78px;object-fit:contain}h1{font-size:21px;margin:8px 0}h2{font-size:18px;margin:18px 0 8px}.identity{display:grid;grid-template-columns:1fr 1fr;gap:8px 24px}.identity p{margin:4px 0}table{width:100%;border-collapse:collapse;margin-top:18px}th,td{border:1px solid #8290a1;padding:7px;text-align:left}th{background:#e9eef5}.print-note{margin-top:24px;color:#43536a}@media print{body{margin:12mm}button{display:none}}";
    doc.head.append(style);
    const body = doc.body; body.replaceChildren();
    const header = doc.createElement("header"), badge = doc.createElement("img");
    badge.src = "/assets/images/logo.png"; badge.alt = "St. Joseph's Science and Technical College badge"; header.append(badge);
    appendTextElement(header, "h1", payload.school.name);
    appendTextElement(header, "p", payload.school.address);
    appendTextElement(header, "h2", "OFFICIAL STUDENT RESULT CARD");
    body.append(header);
    const identity = doc.createElement("section"); identity.className = "identity";
    const studentName = [payload.student.firstName, payload.student.middleName, payload.student.lastName].filter(Boolean).join(" ");
    for (const [label, value] of [["Student", studentName], ["Student ID", payload.student.studentId], ["Class", payload.class.name], ["Academic session", payload.session.name], ["Term", termLabel(payload.term)]]) {
      const item = doc.createElement("p"); appendTextElement(item, "strong", `${label}: `); item.append(doc.createTextNode(String(value ?? "—"))); identity.append(item);
    }
    body.append(identity);
    const table = doc.createElement("table"), head = doc.createElement("thead"), heading = doc.createElement("tr"), tbody = doc.createElement("tbody");
    ["Subject", "CA1 / 10", "CA2 / 10", "CA3 / 10", "CA4 / 10", "CA subtotal / 40", "Examination / 60", "Total / 100", "Grade", "Position"].forEach(label => appendTextElement(heading, "th", label));
    head.append(heading); table.append(head, tbody);
    for (const result of payload.results) {
      const row = doc.createElement("tr");
      for (const value of [result.subject, result.attendance === "ABSENT" ? "Absent" : result.ca1Score, result.attendance === "ABSENT" ? "—" : result.ca2Score, result.attendance === "ABSENT" ? "—" : result.ca3Score, result.attendance === "ABSENT" ? "—" : result.ca4Score, result.attendance === "ABSENT" ? "—" : result.caScore, result.attendance === "ABSENT" ? "—" : result.examScore, result.attendance === "ABSENT" ? "—" : result.totalScore, result.grade, result.position]) appendTextElement(row, "td", value);
      tbody.append(row);
    }
    body.append(table);
    appendTextElement(body, "p", "This official card contains school approved and published term results.", "print-note");
    appendTextElement(body, "p", `Printed ${new Date().toLocaleDateString()}`, "print-note");
    status.textContent = "Official result card authorized. Use the print dialog to print or save a copy.";
    popup.focus(); popup.print();
  } catch (error) {
    popup.close();
    status.textContent = error.message || "Unable to open the official result card.";
  }
}

async function fetchResults(sessionId, term) {
  showMessage("Loading published results…", "loading");
  if (byId("official-result-card")) byId("official-result-card").disabled = true;
  byId("term-results-summary").replaceChildren();
  byId("term-results-table").replaceChildren();
  try {
    const query = new URLSearchParams({ sessionId, term });
    const response = await fetch(`/api/student/results?${query}`, { credentials: "include", cache: "no-store" });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(body.error || "Unable to load published results.");
    }
    renderResults(await response.json());
  } catch (error) {
    showMessage(error.message || "Unable to load published results. Please try again.", "error");
  }
}

async function initializeTermResults() {
  const sessionSelect = byId("term-results-session");
  const termSelect = byId("term-results-term");
  if (!sessionSelect || !termSelect) return;
  try {
    const response = await fetch("/api/student/profile", { credentials: "include", cache: "no-store" });
    if (!response.ok) throw new Error(response.status === 401 ? "Your portal session has expired. Sign in again to view results." : "Unable to load your academic sessions.");
    const student = await response.json();
    const sessions = new Map();
    for (const enrollment of student.enrollments || []) if (enrollment.session?.id) sessions.set(enrollment.session.id, enrollment.session);
    sessionSelect.replaceChildren();
    for (const session of sessions.values()) {
      const option = document.createElement("option");
      option.value = session.id;
      option.textContent = session.name;
      sessionSelect.append(option);
    }
    if (!sessions.size) {
      sessionSelect.disabled = true;
      termSelect.disabled = true;
      showMessage("No academic session is linked to your student profile yet. Contact the school for assistance.", "empty");
      return;
    }
    sessionSelect.disabled = false;
    termSelect.disabled = false;
    const defaultSession = student.currentEnrollment?.session?.id || sessions.keys().next().value;
    sessionSelect.value = defaultSession;
    termSelect.value = TERMS.has(termSelect.value) ? termSelect.value : "FIRST";
    sessionSelect.addEventListener("change", () => fetchResults(sessionSelect.value, termSelect.value));
    termSelect.addEventListener("change", () => fetchResults(sessionSelect.value, termSelect.value));
    byId("official-result-card")?.addEventListener("click", printOfficialResultCard);
    await fetchResults(sessionSelect.value, termSelect.value);
  } catch (error) {
    showMessage(error.message || "Unable to load published results. Please try again.", "error");
  }
}

if (typeof document !== "undefined") initializeTermResults();
