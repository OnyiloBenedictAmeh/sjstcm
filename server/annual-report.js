const TERMS = ["FIRST", "SECOND", "THIRD"];

/** Annual calculation from already publication-filtered, approved term rows. */
export function calculateAnnualReport({ termResults, subjects, gradeBoundaries, classTotals = [] }) {
  const bySubject = new Map();
  for (const result of termResults) {
    if (!TERMS.includes(result.term) || result.published !== true || result.approved !== true) continue;
    if (!bySubject.has(result.subjectId)) bySubject.set(result.subjectId, { subjectId: result.subjectId, subject: result.subject, terms: {} });
    const caParts = [result.ca1Score, result.ca2Score, result.ca3Score, result.ca4Score];
    const ca = Number.isFinite(result.caScore) ? result.caScore : caParts.every(Number.isFinite) ? caParts.reduce((a, b) => a + b, 0) : null;
    const complete = result.attendance === "PRESENT" && Number.isFinite(ca) && Number.isFinite(result.examScore) && Number.isFinite(result.totalScore);
    bySubject.get(result.subjectId).terms[result.term] = complete ? { ca, exam: result.examScore, total: result.totalScore } : null;
  }
  const rows = subjects.filter(subject => bySubject.has(subject.id)).map(subject => {
    const record = bySubject.get(subject.id), terms = Object.fromEntries(TERMS.map(term => [term, record.terms[term] || null]));
    const available = Object.values(terms).filter(Boolean);
    const average = available.length ? available.reduce((sum, value) => sum + value.total, 0) / available.length : null;
    const ordered = [...gradeBoundaries].sort((a, b) => b.minimum - a.minimum);
    const grade = average == null ? null : ordered.find(boundary => average >= boundary.minimum)?.grade || null;
    return { subjectId: subject.id, subject: subject.name, terms, offeredCount: available.length, incomplete: available.length !== 3, average, grade, remarks: average == null ? null : average >= 40 ? "PASS" : "FAIL" };
  });
  const recorded = rows.filter(row => row.average != null), totalMarks = recorded.length ? recorded.reduce((sum, row) => sum + row.average, 0) : null;
  const average = totalMarks == null ? null : totalMarks / recorded.length;
  const ranking = classTotals.some(row => row.key === "__current__") ? classTotals : [...classTotals, { key: "__current__", average }];
  const position = average == null ? null : competitionPosition(ranking, "__current__");
  return { rows, totalMarks, subjectsRecorded: recorded.length, average, complete: rows.length > 0 && rows.every(row => !row.incomplete), position };
}

export function competitionPosition(averages, studentKey) {
  const current = averages.find(row => row.key === studentKey && Number.isFinite(row.average));
  return current ? averages.filter(row => Number.isFinite(row.average) && row.average > current.average).length + 1 : null;
}

