export const SCHOOL_DEPARTMENTS = Object.freeze([
  "Building Department",
  "Computer Department",
  "Electrical Department",
  "Fashion Design Department",
  "Motor Department",
  "Welding Department"
]);

export function isSchoolDepartment(name) {
  return typeof name === "string" && SCHOOL_DEPARTMENTS.includes(name.trim());
}
