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
    const doc = popup.document;
    doc.open(); doc.write("<!doctype html>"); doc.close();
    doc.title = "Official student result card";
    const template = payload.template || {}, portrait = template.pageLayout !== "A4_LANDSCAPE";
    const style = doc.createElement("style");
    style.textContent = "@page{size:A4 "+(portrait?"portrait":"landscape")+";margin:12mm}*{box-sizing:border-box}body{font:12px Arial,sans-serif;color:#15243a;margin:0}header{text-align:center;border-bottom:3px solid #142c4f;padding-bottom:12px;margin-bottom:14px}header img{width:68px;height:68px;object-fit:contain}h1{font-size:20px;margin:6px}h2{font-size:15px;margin:8px 0}h3{font-size:13px;margin:13px 0 6px;border-bottom:1px solid #9aa8b8;padding-bottom:4px}.identity,.report-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px 18px}.report-field{margin:2px 0}.report-field strong{margin-right:4px}.student-photo{max-width:88px;max-height:105px;object-fit:cover;float:right}table{width:100%;border-collapse:collapse;margin-top:8px;font-size:10px}th,td{border:1px solid #8290a1;padding:5px;text-align:left}th{background:#e9eef5}.report-section{margin:10px 0}.report-footer{margin-top:18px;border-top:1px solid #9aa8b8;padding-top:8px;color:#43536a}.signature-grid{display:grid;grid-template-columns:1fr 1fr;gap:24px;margin-top:12px}.signature-line{border-top:1px solid #586779;margin-top:22px;padding-top:4px}@media print{button{display:none}}";
    doc.head.append(style);
    const body=doc.body;body.replaceChildren();
    const fields=Array.isArray(template.fields)?template.fields:[],columns=Array.isArray(template.columns)?template.columns:[];
    const sections=(template.sections||[]).filter(section=>section.visible).sort((a,b)=>a.order-b.order);
    const fieldById=new Map(fields.map(field=>[field.id,field]));
    const studentName=[payload.student?.firstName,payload.student?.middleName,payload.student?.lastName].filter(Boolean).join(" ");
    const values={
      schoolName:payload.school?.name,abbreviation:payload.school?.abbreviation,address:payload.school?.address,
      contacts:[payload.school?.phone,payload.school?.email].filter(Boolean).join(" · "),motto:payload.school?.motto,
      reportHeading:template.heading,session:payload.session?.name,term:termLabel(payload.term),
      studentName,studentId:payload.student?.studentId,class:payload.class?.name,
      admissionDetails:[payload.student?.dateOfBirth?"Date of birth: "+new Date(payload.student.dateOfBirth).toLocaleDateString():"",payload.student?.gender].filter(Boolean).join(" · "),
      daysPresent:payload.attendance?.daysPresent,daysAbsent:payload.attendance?.daysAbsent,totalSchoolDays:payload.attendance?.totalSchoolDays,
      average:payload.summary?.average==null?null:Number(payload.summary.average).toFixed(2)+" / 100",
      overallPosition:payload.summary?.overallPosition,resultRemarks:payload.summary?.remarks,
      affectiveAssessment:payload.affectiveAssessments,psychomotorAssessment:payload.psychomotorAssessments,
      teacherComment:payload.comments?.teacher,principalComment:payload.comments?.principal,
      teacherName:payload.signatures?.teacherName,teacherSignature:payload.signatures?.teacherSignature,teacherDate:payload.signatures?.teacherDate,
      principalName:payload.signatures?.principalName,principalSignature:payload.signatures?.principalSignature,principalDate:payload.signatures?.principalDate,
      schoolStamp:payload.signatures?.schoolStamp,footerText:payload.school?.receiptFooter||template.footerText
    };
    function addField(parent,id,value) {
      const config=fieldById.get(id);
      if(!config?.visible||value==null||value===""||(Array.isArray(value)&&!value.length))return false;
      if(id==="schoolLogo"||id==="studentPhoto"){
        const url=String(value);if(!(url.startsWith("/")||/^https:\/\//i.test(url)))return false;
        const image=doc.createElement("img");image.src=url;image.alt=id==="schoolLogo"?"School badge":"Student photograph";image.className=id==="studentPhoto"?"student-photo":"";
        image.addEventListener("error",()=>image.remove(),{once:true});parent.append(image);return true;
      }
      const item=doc.createElement("p");item.className="report-field";
      const label=doc.createElement("strong");label.textContent=config.label+": ";item.append(label);
      const text=Array.isArray(value)?value.map(entry=>typeof entry==="string"?entry:JSON.stringify(entry)).join(", "):String(value);
      item.append(doc.createTextNode(text));parent.append(item);return true;
    }
    const dataForField={...values,schoolLogo:payload.school?.logoUrl,studentPhoto:payload.student?.photoUrl};
    for(const section of sections){
      if(section.id==="school"){
        const header=doc.createElement("header");header.className="report-section";
        for(const key of ["schoolLogo","schoolName","abbreviation","address","contacts","motto"])addField(header,key,dataForField[key]);
        body.append(header);continue;
      }
      const sectionFields=fields.filter(field=>field.section===section.id&&field.visible).sort((a,b)=>a.order-b.order);
      if(section.id==="results"){
        if(!Array.isArray(payload.results)||!payload.results.length)continue;
        const wrap=doc.createElement("section");wrap.className="report-section";
        const title=doc.createElement("h3");title.textContent=section.label;wrap.append(title);
        const table=doc.createElement("table"),thead=doc.createElement("thead"),heading=doc.createElement("tr"),tbody=doc.createElement("tbody");
        const shown=columns.filter(column=>column.visible).sort((a,b)=>a.order-b.order);
        for(const column of shown){const th=doc.createElement("th");th.scope="col";th.textContent=column.label;heading.append(th);}
        thead.append(heading);table.append(thead,tbody);
        for(const result of payload.results){const row=doc.createElement("tr");for(const column of shown){const cell=doc.createElement("td");let value=result[column.id];if(result.attendance==="ABSENT"&&column.id!=="subject")value=column.id==="grade"?"Absent":null;cell.textContent=value==null?"—":String(value);row.append(cell);}tbody.append(row);}
        wrap.append(table);body.append(wrap);continue;
      }
      const sectionValues=sectionFields.map(field=>[field.id,field.id==="studentPhoto"?payload.student?.photoUrl:dataForField[field.id]]);
      if(!sectionValues.some(([,value])=>value!=null&&value!==""&&(!Array.isArray(value)||value.length)))continue;
      const wrap=doc.createElement("section");wrap.className="report-section";
      const title=doc.createElement("h3");title.textContent=section.label;wrap.append(title);
      if(section.id==="student")wrap.classList.add("identity");if(section.id==="footer")wrap.classList.add("report-footer");
      for(const [id,value] of sectionValues)addField(wrap,id,value);
      body.append(wrap);
    }
    status.textContent="Official report card authorized. Use the print dialog to print or save a copy.";
    popup.focus();popup.print();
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
