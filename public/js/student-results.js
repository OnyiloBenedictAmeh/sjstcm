const TERM_OPTIONS = [
  ["FIRST", "First term"],
  ["SECOND", "Second term"],
  ["THIRD", "Third term"]
];

export function calculateTermAverage(results) {
  const eligible = results.filter(result => result.attendance === "PRESENT" && Number.isFinite(result.totalScore) && result.totalScore >= 0 && result.totalScore <= 100);
  const scores = eligible.map(result => result.totalScore);
  let reviewCount = 0, zeroCount = 0;
  const countedExemptions = new Set();
  for (const result of results) {
    const policy = result.resultPolicies || {};
    const absent = result.attendance === "ABSENT";
    const incomplete = !absent && result.totalScore == null;
    const disposition = absent ? policy.absent : incomplete ? policy.incomplete : null;
    if (disposition === "COUNT_AS_ZERO") { scores.push(0); zeroCount += 1; }
    else if (["REVIEW_REQUIRED", "RETAKE_REQUIRED"].includes(disposition)) reviewCount += 1;
    for (const subjectId of new Set(result.exemptSubjectIds || [])) {
      const key = [result.sessionId, result.term, result.class?.id, subjectId].join(":");
      if (countedExemptions.has(key)) continue;
      countedExemptions.add(key);
      if (policy.exempt === "COUNT_AS_ZERO") { scores.push(0); zeroCount += 1; }
      else if (["REVIEW_REQUIRED", "RETAKE_REQUIRED"].includes(policy.exempt)) reviewCount += 1;
    }
  }
  return {
    average: scores.length ? scores.reduce((sum, score) => sum + score, 0) / scores.length : null,
    eligibleCount: scores.length,
    absentCount: results.filter(result => result.attendance === "ABSENT").length,
    incompleteCount: results.filter(result => result.attendance !== "ABSENT" && result.totalScore == null).length,
    reviewCount,
    zeroCount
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
  const position = results.find(result => result.overallPosition != null);
  if (position) {
    const positionCard = document.createElement("div");
    positionCard.className = "term-results-average";
    const positionTitle = document.createElement("strong");
    positionTitle.textContent = "Position in Class";
    const positionValue = document.createElement("span");
    positionValue.textContent = `${position.overallPositionNumber} / ${position.eligibleClassTotal}`;
    positionCard.append(positionTitle, positionValue);
    summary.append(positionCard);
  }

  const policyNote = document.createElement("p");
  policyNote.className = "term-results-policy-note";
  policyNote.textContent = `${calculation.zeroCount} absent, incomplete or exempt subject${calculation.zeroCount === 1 ? " is" : "s are"} counted as zero under the configured policy. ${calculation.reviewCount} subject${calculation.reviewCount === 1 ? " requires" : "s require"} manual review or retake handling. Unconfigured absent or incomplete subjects remain excluded from this informational average; exempt subjects are supplied by the published result data.`;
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
  const status = byId("official-result-card-status"), popup = window.open("", "_blank");
  if (!popup) { status.textContent = "Allow pop-ups to open the official result card."; return; }
  status.textContent = "Checking publication and payment authorization…";
  try {
    const query = new URLSearchParams({ sessionId, term });
    const response = await fetch("/api/student/results/card?" + query, { credentials: "include", cache: "no-store" });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "The official result card is unavailable.");
    const doc = popup.document; doc.open(); doc.write("<!doctype html>"); doc.close();
    window.renderOfficialReport(payload, doc);
    status.textContent="Official report card authorized. Use the print dialog to print or save a copy.";
    popup.focus();
  }catch(error){popup.close();status.textContent=error.message||"Unable to open the official result card.";}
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
