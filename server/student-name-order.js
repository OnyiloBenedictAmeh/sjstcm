const nameCollator = new Intl.Collator("en", { sensitivity: "base", numeric: false });

export function compareStudentsByName(a, b) {
  const left = a?.student || a || {};
  const right = b?.student || b || {};
  return nameCollator.compare(left.lastName || "", right.lastName || "")
    || nameCollator.compare(left.firstName || "", right.firstName || "")
    || nameCollator.compare(left.middleName || "", right.middleName || "");
}

export function sortStudentsByName(rows) {
  return [...rows].sort(compareStudentsByName);
}
