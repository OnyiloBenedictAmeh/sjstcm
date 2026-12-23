export const TC1_FIRST_TERM_SUBJECTS = Object.freeze([
  "English Language",
  "Mathematics",
  "Civic Education",
  "Biology",
  "Physics",
  "Chemistry",
  "Digital Technology",
  "Further Mathematics",
  "RME",
  "Technical Drawing",
  "General Metal Work (GMW)",
  "Building Drawing",
  "Introduction to Building (IBC)",
  "Basic Electricity",
  "Plumbing and Pipe Fitting",
  "Bricks (BBC)",
  "Carpentry and Joinery",
  "Fashion & Design",
  "Motor Vehicle Mechanical Works",
  "Computer Craft Practice",
  "Electrical Installation",
  "Welding and Fabrication",
  "Economics"
]);

export function isTc1Class(className) {
  return typeof className === "string" && /^TC\s*1$/i.test(className.trim());
}

export function mapExactSubjects(catalogue, requiredNames = TC1_FIRST_TERM_SUBJECTS) {
  const byName = new Map(catalogue.map(subject => [subject.name.trim().toLocaleLowerCase(), subject]));
  const mapped = [], missing = [];
  for (const name of requiredNames) {
    const subject = byName.get(name.toLocaleLowerCase());
    if (subject) mapped.push({ requiredName: name, subject });
    else missing.push(name);
  }
  return { mapped, missing };
}
