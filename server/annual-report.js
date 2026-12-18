const TERMS = ["FIRST", "SECOND", "THIRD"];

/** Calculate an annual row from already publication-filtered, approved term rows. */
export function calculateAnnualReport({ termResults, subjects, gradeBoundaries, classTotals = [] }) {
  const bySubject = new Map();
  for (const result of termResults) {
    if (!TERMS.includes(result.term) || result.published !== true || result.approved !== true) continue;
    const key = result.subjectId;
    if (!bySubject.has(key)) bySubject.set(key, { subjectId: key, subject: result.subject, terms: {} });
    // Use persisted CA subtotal when present; otherwise aggregate all four components.
    const values = [result.ca1Score, result.ca2Score, result.ca3Score, result.ca4Score];
    const ca = Number.isFinite(result.caScore) ? result.caScore : values.every(Number.isFinite) ? values.reduce((a,b)=>a+b,0) : null;
    const complete = result.attendance === "PRESENT" && Number.isFinite(ca) && Number.isFinite(result.examScore) && Number.isFinite(result.totalScore);
    bySubject.get(key).terms[result.term] = complete ? { ca, exam: result.examScore, total: result.totalScore } : null;
  }
  const rows = subjects.filter(subject => bySubject.has(subject.id)).map(subject => {
    const record = bySubject.get(subject.id), terms = Object.fromEntries(TERMS.map(term => [term, record.terms[term] || null]));
    const available = TERMS.map(term => terms[term]?.total).filter(Number.isFinite);
    const offeredCount = Object.values(terms).filter(Boolean).length;
    const average = available.length ? available.reduce((sum, value) => sum + value, 0) / available.length : null;
    const grade = average == null ? null : gradeBoundaries.find((boundary, index, all) => average >= boundary.minimum && (index === 0 || average < all[index-1].minimum))?.grade || null;
    return { subjectId: subject.id, subject: subject.name, terms, offeredCount, incomplete: offeredCount !== 3, average, grade, remarks: average == null ? null : average >= 40 ? "PASS" : "FAIL" };
  });
  const recorded = rows.filter(row => row.average != null), totalMarks = recorded.length ? recorded.reduce((sum,row)=>sum+row.average,0) : null;
  const average = totalMarks == null ? null : totalMarks / recorded.length;
  const ranked = classTotals.filter(row => Number.isFinite(row.average)).sort((a,b)=>b.average-a.average);
  const position = average == null ? null : (ranked.findIndex(row => row.studentId === "__current__") + 1 || null);
  return { rows, totalMarks, subjectsRecorded: recorded.length, average, complete: rows.length > 0 && rows.every(row => !row.incomplete), position };
}

export function competitionPosition(averages, studentKey) {
  const ordered = averages.filter(row=>Number.isFinite(row.average)).sort((a,b)=>b.average-a.average);
  const current = ordered.find(row=>row.key===studentKey); if(!current)return null;
  return ordered.filter(row=>row.average>current.average).length+1;
}
