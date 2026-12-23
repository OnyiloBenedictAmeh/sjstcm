export const SCHOOL_DEPARTMENTS = Object.freeze([
  "Building Department",
  "Computer Department",
  "Electrical Department",
  "Fashion Design Department",
  "Motor Department",
  "Plumbing Department",
  "Carpentry Department",
  "Welding Department"
]);

export const OFFICIAL_CLASSES = Object.freeze([
  Object.freeze({ name: "JSS 1", code: "JSS1", type: "GENERAL" }),
  Object.freeze({ name: "JSS 2", code: "JSS2", type: "GENERAL" }),
  Object.freeze({ name: "JSS 3", code: "JSS3", type: "GENERAL" }),
  Object.freeze({ name: "TC1", code: "TC1", type: "TECHNICAL" }),
  Object.freeze({ name: "TC2", code: "TC2", type: "TECHNICAL" }),
  Object.freeze({ name: "TC3", code: "TC3", type: "TECHNICAL" })
]);

export function classType(name, level = "") {
  const normalized = `${name || ""} ${level || ""}`.replace(/\s+/g, " ").trim().toUpperCase();
  if (/\bTC\s*[123]\b/.test(normalized)) return "TECHNICAL";
  if (/\bJSS\s*[123]\b/.test(normalized)) return "GENERAL";
  return "LEGACY";
}

export function isSchoolDepartment(name) {
  return typeof name === "string" && SCHOOL_DEPARTMENTS.includes(name.trim());
}
