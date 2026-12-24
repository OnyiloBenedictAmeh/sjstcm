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

export const TC1_FIRST_TERM_CATALOGUE_ALIASES = Object.freeze({
  "Bricks (BBC)": "BRICKS/ BLOCKS LAYING AND CONCRETING (BBC)",
  "Electrical Installation": "ELECTRICAL INSTALLATION AND MAINTENANCE WORKS",
  "Fashion & Design": "GARMENT MAKING"
});

export function isTc1Class(className) {
  return typeof className === "string" && /^TC\s*1$/i.test(className.trim());
}

export function mapExactSubjects(catalogue, requiredNames = TC1_FIRST_TERM_SUBJECTS) {
  const mapped = [], missing = [], ambiguous = [];
  for (const name of requiredNames) {
    const catalogueName = TC1_FIRST_TERM_CATALOGUE_ALIASES[name] || name;
    const matches = catalogue.filter(subject => subject?.isActive !== false
      && typeof subject?.name === "string"
      && subject.name.trim().toLocaleLowerCase() === catalogueName.toLocaleLowerCase());
    if (matches.length === 1) mapped.push({ requiredName: name, catalogueName, subject: matches[0] });
    else if (!matches.length) missing.push(name);
    else ambiguous.push({ requiredName: name, catalogueName, subjectIds: matches.map(subject => subject.id).filter(Boolean) });
  }
  return { mapped, missing, ambiguous };
}
