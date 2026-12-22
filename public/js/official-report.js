(function (root) {
  const esc = value => value == null || value === "" ? "—" : String(value);
  const termName = term => ({ FIRST: "First Term", SECOND: "Second Term", THIRD: "Third Term" }[term] || esc(term));
  const safeUrl = value => typeof value === "string" && (value.startsWith("/") || /^https:\/\//i.test(value));
  const absoluteUrl = value => value.startsWith("/") ? new URL(value, root.location.origin).href : value;
  function renderOfficialReport(payload, doc, { actions = true } = {}) {
    const template = payload.template || {}, layout = template.pageLayout === "A4_LANDSCAPE" ? "landscape" : "portrait";
    doc.title = "SJSTCM Official Student Report Sheet";
    const style = doc.createElement("style");
    const watermarkCenter = layout === "landscape" ? "105mm" : "148.5mm", printWatermarkCenter = layout === "landscape" ? "96mm" : "139.5mm";
    style.textContent = `@page{size:A4 ${layout};margin:9mm}*{box-sizing:border-box}html,body{margin:0;color:#172c45;font:9pt Arial,Helvetica,sans-serif}body{background:#fff}.official-report{position:relative;isolation:isolate;min-height:275mm;padding:0 1mm 2mm;break-after:page;page-break-after:always}.official-report:last-of-type{break-after:auto;page-break-after:auto}.report-watermark{position:absolute;z-index:-1;left:50%;top:${watermarkCenter};transform:translate(-50%,-50%);width:180mm;height:auto;object-fit:contain;opacity:.065;pointer-events:none}.report-header{position:relative;display:flex;justify-content:center;align-items:center;gap:2.5mm;padding:0 0 3mm;border-bottom:2.5px solid #173c68}.report-crest{width:22mm;height:22mm;object-fit:contain}.report-school{flex:0 1 auto;min-width:0;text-align:center}.report-school h1{margin:0;color:#14365e;font-size:16pt;letter-spacing:.02em}.report-school .abbreviation{font-weight:700;font-size:9pt;letter-spacing:.16em}.report-school p{margin:1mm 0;font-size:8pt}.report-title{margin:3mm 0;text-align:center;color:#173c68;font-size:12pt;letter-spacing:.09em}.report-identity{display:grid;grid-template-columns:1.5fr 1fr 1fr;gap:1.5mm 4mm;padding:2mm 2.5mm;margin-bottom:2.5mm;background:#f2f5f8;border:1px solid #aab9c8}.report-identity p,.report-summary p{margin:0}.report-identity strong,.report-summary strong{color:#14365e}.report-results-title{margin:2mm 0 1mm;color:#14365e;font-size:9pt}.report-results{position:relative;width:100%;border-collapse:collapse;table-layout:fixed;font-size:8pt}.report-results th,.report-results td{border:1px solid #7d8da0;padding:1.35mm 1.5mm;text-align:center;overflow-wrap:anywhere}.report-results th{background:#e8eef5;color:#173c68;font-weight:700}.report-results th:first-child,.report-results td:first-child{text-align:left;width:38%}.report-results tbody tr{break-inside:avoid;page-break-inside:avoid}.report-results thead{display:table-header-group}.report-summary{display:grid;grid-template-columns:repeat(3,1fr);gap:2mm;margin:2mm 0;padding:2mm 2.5mm;border:1px solid #aab9c8;background:#fff}.report-section{margin-top:2.3mm;break-inside:avoid}.report-section h2{margin:0 0 1mm;padding-bottom:.7mm;border-bottom:1px solid #9baabc;color:#14365e;font-size:8.5pt}.report-section p{margin:.5mm 0;white-space:pre-wrap}.report-assessment{display:grid;grid-template-columns:1fr 1fr;gap:3mm}.report-remarks{display:grid;grid-template-columns:1fr 1fr;gap:4mm}.report-signatures{display:grid;grid-template-columns:repeat(3,1fr);gap:8mm;margin-top:4mm;text-align:center}.report-signature-line{min-height:8mm;border-bottom:1px solid #35465a}.report-signature-label{padding-top:1mm;font-size:7.5pt}.report-grade-key{display:flex;flex-wrap:wrap;gap:1mm 4mm;font-size:7pt}.report-grade-key span{white-space:nowrap}.report-footer{margin-top:2mm;text-align:center;font-size:7pt;color:#53657a}.report-actions{text-align:center;margin:10px}.report-actions button{padding:8px 16px}@media print{.report-actions{display:none}.report-watermark{top:${printWatermarkCenter}}}`;
    doc.head.append(style);
    const fields = new Map((template.fields || []).map(item => [item.id, item]));
    const sections = new Map((template.sections || []).map(item => [item.id, item]));
    const shown = id => fields.get(id)?.visible !== false && sections.get(fields.get(id)?.section)?.visible !== false;
    const sheet = doc.createElement("article"); sheet.className = "official-report";
    const header = doc.createElement("header"); header.className = "report-header";
    if (shown("schoolLogo") && safeUrl(payload.school?.logoUrl)) { const crest = doc.createElement("img"); crest.className = "report-crest"; crest.src = absoluteUrl(payload.school.logoUrl); crest.alt = "SJSTCM official crest"; header.append(crest); }
    const school = doc.createElement("div"); school.className = "report-school";
    const schoolName = doc.createElement("h1"); schoolName.textContent = payload.school?.name || "St. Joseph's Science and Technical College, Makurdi"; school.append(schoolName);
    const abbreviation = doc.createElement("div"); abbreviation.className = "abbreviation"; abbreviation.textContent = payload.school?.abbreviation || "SJSTCM"; school.append(abbreviation);
    for (const value of [payload.school?.address, [payload.school?.phone,payload.school?.email].filter(Boolean).join(" · "), payload.school?.motto].filter(Boolean)) { const p = doc.createElement("p"); p.textContent = value; school.append(p); }
    header.append(school); sheet.append(header);
    const title = doc.createElement("h2"); title.className = "report-title"; title.textContent = template.heading || "OFFICIAL STUDENT REPORT SHEET"; sheet.append(title);
    const name = [payload.student?.firstName,payload.student?.middleName,payload.student?.lastName].filter(Boolean).join(" ");
    const identity = doc.createElement("div"); identity.className = "report-identity"; identity.dataset.reportSection="student";
    const identityItems = [["Student",name],["STUDENT ID",payload.student?.studentId],["Class",payload.class?.name],["Term",termName(payload.term)],["Academic session",payload.session?.name]];
    if (shown("studentPhoto") && safeUrl(payload.student?.photoUrl)) { const photo = doc.createElement("img"); photo.src=absoluteUrl(payload.student.photoUrl); photo.alt="Student photograph"; photo.style.cssText="position:absolute;right:2mm;top:2mm;width:18mm;height:22mm;object-fit:cover"; identity.append(photo); }
    for (const [label,value] of identityItems) { if (label === "Student" && !shown("studentName") || label === "STUDENT ID" && !shown("studentId") || label === "Class" && !shown("class")) continue; const p=doc.createElement("p"), strong=doc.createElement("strong"); strong.textContent=label+": ";p.append(strong,doc.createTextNode(esc(value)));identity.append(p); }
    sheet.append(identity);
    const resultSection = sections.get("results");
    if (resultSection?.visible !== false) {
      const resultBlock=doc.createElement("section");resultBlock.className="report-results-block";resultBlock.dataset.reportSection="results";
      if (safeUrl(payload.school?.logoUrl)) { const watermark=doc.createElement("img");watermark.className="report-watermark";watermark.src=absoluteUrl(payload.school.logoUrl);watermark.alt="";sheet.append(watermark); }
      const sectionTitle=doc.createElement("h2");sectionTitle.className="report-results-title";sectionTitle.textContent=resultSection?.label||"Academic Results";resultBlock.append(sectionTitle);
      const table=doc.createElement("table");table.className="report-results";table.dataset.reportSection="results";const thead=doc.createElement("thead"),head=doc.createElement("tr"),tbody=doc.createElement("tbody");
      const defaults=[{id:"subject",label:"Subject"},{id:"caScore",label:"CA (40)"},{id:"examScore",label:"Examination (60)"},{id:"totalScore",label:"Total (100)"},{id:"grade",label:"Grade"}];
      const columns=(template.columns?.length?template.columns:defaults).filter(column=>column.visible!==false).slice().sort((a,b)=>(a.order||0)-(b.order||0));
      const values={subject:r=>r.subject,ca1Score:r=>r.ca1Score,ca2Score:r=>r.ca2Score,ca3Score:r=>r.ca3Score,ca4Score:r=>r.ca4Score,caScore:r=>r.caScore,examScore:r=>r.examScore,totalScore:r=>r.totalScore,grade:r=>r.grade,position:r=>r.position};
      for(const column of columns){const th=doc.createElement("th");th.scope="col";th.textContent=column.label||column.id;head.append(th);}
      thead.append(head);table.append(thead,tbody);
      for(const result of payload.results||[]){const tr=doc.createElement("tr");for(const column of columns){const td=doc.createElement("td");td.textContent=esc(values[column.id]?.(result));tr.append(td);}tbody.append(tr);}resultBlock.append(table);sheet.append(resultBlock);
    }
    const summary=doc.createElement("div");summary.className="report-summary";summary.dataset.reportSection="performance";
    for(const [id,label,value] of [["average","Average",payload.summary?.average==null?null:Number(payload.summary.average).toFixed(2)+"%"],["overallPosition","Position",payload.summary?.overallPosition],["attendance","Attendance",payload.attendance?`${esc(payload.attendance.daysPresent)} present · ${esc(payload.attendance.daysAbsent)} absent · ${esc(payload.attendance.totalSchoolDays)} school days`:null]]){if(!shown(id)||value==null||value==="")continue;const p=doc.createElement("p"),strong=doc.createElement("strong");strong.textContent=label+": ";p.append(strong,doc.createTextNode(String(value)));summary.append(p);}
    if(summary.childNodes.length)sheet.append(summary);
    const domains=doc.createElement("section");domains.className="report-section report-assessment";domains.dataset.reportSection="domains";
    for(const [id,label,key] of [["affectiveAssessment","Affective Assessment","affectiveAssessments"],["psychomotorAssessment","Psychomotor Assessment","psychomotorAssessments"]]){const value=payload[key];if(!shown(id)||!value||Array.isArray(value)&&!value.length)continue;const div=doc.createElement("div"),h=doc.createElement("h2"),p=doc.createElement("p");h.textContent=label;p.textContent=Array.isArray(value)?value.map(x=>typeof x==="string"?x:[x.domain||x.name,x.rating??x.score].filter(Boolean).join(": ")).join(" · "):String(value);div.append(h,p);domains.append(div);}
    if(domains.childNodes.length)sheet.append(domains);
    const remarks=doc.createElement("section");remarks.className="report-section report-remarks";remarks.dataset.reportSection="comments";
    for(const [id,label,value] of [["teacherComment","Class Teacher's Remark",payload.comments?.teacher],["principalComment","Principal's Remark",payload.comments?.principal]]){if(!shown(id)||!value)continue;const div=doc.createElement("div"),h=doc.createElement("h2"),p=doc.createElement("p");h.textContent=label;p.textContent=value;div.append(h,p);remarks.append(div);}
    if(remarks.childNodes.length)sheet.append(remarks);
    if(shown("resumptionDate")&&payload.resumptionDate){const p=doc.createElement("p");p.className="report-section";p.dataset.reportSection="period";p.textContent="Next-term resumption: "+payload.resumptionDate;sheet.append(p);}
    const gradeKey=doc.createElement("section");gradeKey.className="report-section";gradeKey.dataset.reportSection="performance";const gh=doc.createElement("h2");gh.textContent="Grading Key";gradeKey.append(gh);const key=doc.createElement("div");key.className="report-grade-key";const boundaries=(payload.assessment?.gradeBoundaries||[]).slice().sort((a,b)=>b.minimum-a.minimum);boundaries.forEach((grade,index)=>{const max=index===0?100:boundaries[index-1].minimum-1;const span=doc.createElement("span");span.textContent=`${grade.grade}: ${grade.minimum}–${max}`;key.append(span);});gradeKey.append(key);sheet.append(gradeKey);
    if(sections.get("signatures")?.visible!==false){const sig=doc.createElement("section");sig.className="report-section report-signatures";sig.dataset.reportSection="signatures";for(const [label,name] of [["Class Teacher",payload.signatures?.teacherName],["Principal",payload.signatures?.principalName],["Parent / Guardian",null]]){const div=doc.createElement("div"),line=doc.createElement("div"),caption=doc.createElement("div");line.className="report-signature-line";caption.className="report-signature-label";caption.textContent=label+"'s Signature"+(name?` · ${name}`:"");div.append(line,caption);sig.append(div);}sheet.append(sig);}
    const footer=template.footerText||payload.school?.receiptFooter;if(footer&&sections.get("footer")?.visible!==false){const f=doc.createElement("footer");f.className="report-footer";f.dataset.reportSection="footer";f.textContent=footer;sheet.append(f);}
    const designerOrder=new Map((template.sections||[]).map(section=>[section.id,section.order]));
    const fixedTop=new Set([header,title]);
    const blocks=Array.from(sheet.children).filter(node=>!fixedTop.has(node));
    blocks.sort((a,b)=>(designerOrder.get(a.dataset.reportSection)||50)-(designerOrder.get(b.dataset.reportSection)||50));
    for(const block of blocks)sheet.append(block);
    doc.body.append(sheet);
    if(actions){const bar=doc.createElement("div"),button=doc.createElement("button");bar.className="report-actions";button.type="button";button.textContent="Print / Save as PDF";button.addEventListener("click",()=>doc.defaultView.print());bar.append(button);doc.body.prepend(bar);}
    return sheet;
  }
  root.renderOfficialReport = renderOfficialReport;
})(window);
