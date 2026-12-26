import { createHash } from "node:crypto";
import ExcelJS from "exceljs";
import { assignNextStudentId, lockStudentIdSequence } from "./student-id.js";
import { duplicateOverrideIsRecorded, findExactStudentNameMatches, lockAndFindStudentNameMatches } from "./student-name-matching.js";
import { isTechnicalClass, saveEnrollmentDepartment, validateDepartmentChoice } from "./student-department-assignments.js";
import { SCHOOL_DEPARTMENTS } from "./school-departments.js";

const clean = value => typeof value === "string" ? value.trim() : "";
const normalized = value => clean(value).toLocaleLowerCase("en").replace(/\s+/g, " ");
const bad = (res, error, status = 400) => res.status(status).json({ error });
const rowName = row => [row.firstName, row.middleName, row.lastName].filter(Boolean).join(" ");
const dateValue = value => {
  if (!value) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : undefined;
};

export function parseStudentCsv(text) {
  if (typeof text !== "string" || !text.trim()) return { error: "Choose a non-empty CSV file." };
  if (text.length > 500_000) return { error: "CSV files must be 500 KB or smaller." };
  const records = [];
  let row = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') {
      if (cell) return { error: "A quote must begin at the start of a CSV field." };
      quoted = true;
    } else if (char === ",") { row.push(cell); cell = ""; }
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some(value => value.trim())) records.push(row);
      row = [];
    } else cell += char;
  }
  if (quoted) return { error: "The CSV file contains an unclosed quoted field." };
  row.push(cell);
  if (row.some(value => value.trim())) records.push(row);
  if (records.length < 2) return { error: "CSV needs a header row and at least one student row." };
  if (records.length > 501) return { error: "Import at most 500 student rows at a time." };
  const key = value => value.trim().replace(/^\uFEFF/, "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const headers = records[0].map(key);
  const index = (...aliases) => headers.findIndex(header => aliases.includes(header));
  const columns = {
    studentId: index("studentid", "permanentstudentid", "admissionnumber"),
    firstName: index("firstname", "givenname"), middleName: index("middlename", "othernames"),
    lastName: index("lastname", "surname", "familyname"), fullName: index("studentname", "fullname", "name"),
    dateOfBirth: index("dateofbirth", "dob", "birthdate"), email: index("email", "emailaddress"),
    gender: index("gender"), phone: index("phone", "phonenumber", "telephone")
  };
  if ((columns.firstName < 0 || columns.lastName < 0) && columns.fullName < 0) return { error: "Include First Name and Last Name columns, or one Student Name column." };
  const values = records.slice(1).map((cells, index) => {
    const get = name => columns[name] < 0 ? "" : clean(cells[columns[name]] || "");
    let firstName = get("firstName"), middleName = get("middleName"), lastName = get("lastName");
    if (!firstName && !lastName && get("fullName")) {
      const parts = get("fullName").split(/\s+/);
      firstName = parts.shift() || "";
      lastName = parts.pop() || "";
      if (!middleName) middleName = parts.join(" ");
    }
    return { row: index + 2, studentId: get("studentId"), firstName, middleName, lastName, dateOfBirth: get("dateOfBirth"), email: get("email"), gender: get("gender"), phone: get("phone") };
  });
  return { rows: values };
}

export async function parseStudentWorkbook(buffer) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) return { error: "Choose a non-empty Excel workbook." };
  if (buffer.length > 1_000_000) return { error: "Excel workbooks must be 1 MB or smaller." };
  try {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);
    const sheet = workbook.worksheets[0];
    if (!sheet) return { error: "The Excel workbook has no worksheet." };
    const csvEscape = value => {
      let text = value == null ? "" : value instanceof Date ? value.toISOString().slice(0, 10) : typeof value === "object" ? value.text ?? value.result ?? value.richText?.map(part => part.text).join("") ?? "" : String(value);
      text = String(text);
      return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
    };
    const lines = [];
    sheet.eachRow({ includeEmpty: false }, row => lines.push(row.values.slice(1).map(csvEscape).join(",")));
    return parseStudentCsv(lines.join("\n"));
  } catch { return { error: "The Excel workbook could not be read. Upload a valid .xlsx file." }; }
}

async function parseImportBody(body = {}) {
  if (typeof body.workbookBase64 !== "string") return parseStudentCsv(body.csvText);
  if (body.workbookBase64.length > 1_400_000 || !/^[A-Za-z0-9+/]*={0,2}$/.test(body.workbookBase64)) return { error: "Excel workbooks must be 1 MB or smaller and contain valid workbook data." };
  return parseStudentWorkbook(Buffer.from(body.workbookBase64, "base64"));
}

function validateStudent(row) {
  for (const key of ["firstName", "middleName", "lastName", "studentId", "email", "gender", "phone"]) if (row[key].length > 160) return `${key} must be 160 characters or fewer.`;
  if (!row.firstName || !row.lastName) return "First and last name are required.";
  if (row.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email)) return "Email address is invalid.";
  const dob = dateValue(row.dateOfBirth);
  if (dob === undefined) return "Date of birth must be a real date in YYYY-MM-DD format.";
  return null;
}

function identityKey(row, classId, sessionId) {
  const identity = row.studentId ? `id:${normalized(row.studentId)}` : row.email ? `email:${normalized(row.email)}` : `name:${normalized(rowName(row))}|dob:${row.dateOfBirth || ""}`;
  return createHash("sha256").update(identity).digest("hex");
}

async function currentProfile(prisma, userId) {
  const profile = await prisma.staffProfile.findUnique({ where: { userId }, select: { id: true, employmentStatus: true } });
  return profile?.employmentStatus === "CURRENT" ? profile : null;
}

async function assigned(prisma, profile, classId, sessionId) {
  return prisma.formMasterAssignment.findFirst({ where: { staffProfileId: profile.id, classId, sessionId } });
}

async function enrollmentDepartmentContext(prisma, classId, termValue, departmentValue) {
  const classRecord = await prisma.class.findUnique({ where: { id: classId }, select: { id: true, name: true } });
  if (!classRecord) return { error: "Class not found.", status: 404 };
  const departmentId = clean(departmentValue), technical = isTechnicalClass(classRecord.name);
  if (!technical) return departmentId ? { error: "Departments can only be assigned to TC enrollments." } : { classRecord, term: null, departmentId: null };
  const term = clean(termValue);
  const choice = await validateDepartmentChoice(prisma, { className: classRecord.name, term, departmentId });
  return choice.error ? { error: choice.error } : { classRecord, term, departmentId: choice.department?.id || null };
}

async function saveFormMasterDepartment(tx, context, enrollmentId, actorUserId) {
  if (!context.term || !context.departmentId) return null;
  const existing = await tx.studentDepartmentAssignment.findUnique({ where: { enrollmentId_term: { enrollmentId, term: context.term } } });
  if (existing && existing.departmentId !== context.departmentId) throw Object.assign(new Error("An assigned department can only be changed by an Admin."), { code: "DEPARTMENT_ADMIN_REQUIRED" });
  return saveEnrollmentDepartment(tx, { enrollmentId, term: context.term, departmentId: context.departmentId, actorUserId });
}

async function classifyRows(prisma, classId, sessionId, rows) {
  const rosterEnrollments = await prisma.enrollment.findMany({ where: { classId, sessionId, status: { in: ["ENROLLED", "PROMOTED"] } }, include: { student: true } });
  const assignments = new Map();
  const prior = new Set();
  const outputs = [];
  for (const row of rows) {
    const error = validateStudent(row);
    if (error) { outputs.push({ ...row, status: "INVALID", reason: error }); continue; }
    const key = identityKey(row, classId, sessionId);
    if (prior.has(key)) { outputs.push({ ...row, status: "DUPLICATE_FILE_ROW", reason: "This student appears more than once in the file." }); continue; }
    prior.add(key);
    const possible = new Map();
    if (row.studentId) {
      const match = await prisma.student.findUnique({ where: { studentId: row.studentId } });
      if (match) possible.set(match.id, match);
    }
    if (row.email) {
      const matches = await prisma.student.findMany({ where: { email: { equals: row.email, mode: "insensitive" } } });
      for (const match of matches) possible.set(match.id, match);
    }
    if (row.dateOfBirth) {
      const matches = await prisma.student.findMany({ where: { firstName: { equals: row.firstName, mode: "insensitive" }, lastName: { equals: row.lastName, mode: "insensitive" }, dateOfBirth: dateValue(row.dateOfBirth) } });
      for (const match of matches) possible.set(match.id, match);
    }
    if (possible.size > 1) { outputs.push({ ...row, status: "POSSIBLE_DUPLICATE", reason: "Identifiers match more than one existing student. Resolve centrally before enrollment." }); continue; }
    const match = possible.values().next().value;
    if (match) {
      if (match.status === "INACTIVE") { outputs.push({ ...row, status: "REJECTED", reason: "This student record is inactive. Contact the central office before enrollment." }); continue; }
      if ((row.studentId && match.studentId !== row.studentId) || normalized(row.firstName) !== normalized(match.firstName) || normalized(row.lastName) !== normalized(match.lastName) || (row.email && match.email && normalized(row.email) !== normalized(match.email)) || (row.dateOfBirth && match.dateOfBirth && new Date(match.dateOfBirth).toISOString().slice(0, 10) !== row.dateOfBirth)) {
        outputs.push({ ...row, status: "POSSIBLE_DUPLICATE", reason: "The supplied identifiers point to an existing record with different identity details. Resolve centrally." });
        continue;
      }
      const existing = rosterEnrollments.find(item => item.studentId === match.id);
      if (existing) { outputs.push({ ...row, status: "ALREADY_ENROLLED", matchedStudent: { id: match.id, studentId: match.studentId, name: rowName(match) }, reason: "This student is already on the selected class roster." }); continue; }
      const otherEnrollment = await prisma.enrollment.findFirst({ where: { studentId: match.id, sessionId, status: { in: ["ENROLLED", "PROMOTED"] } } });
      if (otherEnrollment) { outputs.push({ ...row, status: "REJECTED", reason: "This student is already enrolled in another class for this session. Contact the central office if a transfer is required." }); continue; }
      outputs.push({ ...row, status: "MATCHED", matchedStudent: { id: match.id, studentId: match.studentId, name: rowName(match) }, reason: "Existing student matched by a reliable identifier." });
      assignments.set(row.row, { kind: "enrollment", studentId: match.id });
      continue;
    }
    if (row.studentId) { outputs.push({ ...row, status: "REJECTED", reason: "This permanent student ID was not found. Verify it with the central office; no new ID was created." }); continue; }
    const exactNameMatches = findExactStudentNameMatches(await prisma.student.findMany({ select: { id: true, studentId: true, firstName: true, middleName: true, lastName: true, status: true } }), row);
    if (exactNameMatches.length) {
      outputs.push({ ...row, status: "POSSIBLE_DUPLICATE", possibleDuplicates: exactNameMatches.map(student => ({ studentId: student.studentId, fullName: rowName(student), status: student.status })), reason: "An exact full-name match exists. A Form Master cannot override this warning; send the request to an Admin for review." });
      continue;
    }
    const sameName = rosterEnrollments.find(item => normalized(rowName(item.student)) === normalized(rowName(row)) && (!row.dateOfBirth || !item.student.dateOfBirth || new Date(item.student.dateOfBirth).toISOString().slice(0, 10) === row.dateOfBirth));
    if (sameName) { outputs.push({ ...row, status: "POSSIBLE_DUPLICATE", reason: `A student with this name is already in the class (${sameName.student.studentId}). Add a permanent ID or date of birth to confirm identity.` }); continue; }
    const pending = await prisma.pendingStudentRegistration.findUnique({ where: { identityKey: key } });
    if (pending?.status === "PENDING") { outputs.push({ ...row, status: "POSSIBLE_DUPLICATE", reason: "A pending registration with this identity is already awaiting central review." }); continue; }
    outputs.push({ ...row, status: "NEW_STUDENT", reason: "No existing identity matched. A permanent ID will be assigned automatically when imported." });
    assignments.set(row.row, { kind: "new", identityKey: key });
  }
  return { rows: outputs, actions: assignments };
}

async function createStudentAndEnrollment(prisma, classId, sessionId, row, context = null, actorUserId = null) {
  return prisma.$transaction(async tx => {
    await lockStudentIdSequence(tx);
    const exactNameMatches = await lockAndFindStudentNameMatches(tx, row);
    const candidates = [];
    if (row.email) candidates.push(...await tx.student.findMany({ where: { email: { equals: row.email, mode: "insensitive" } } }));
    if (row.dateOfBirth) candidates.push(...await tx.student.findMany({ where: { firstName: { equals: row.firstName, mode: "insensitive" }, lastName: { equals: row.lastName, mode: "insensitive" }, dateOfBirth: dateValue(row.dateOfBirth) } }));
    const uniqueCandidates = [...new Map(candidates.map(student => [student.id, student])).values()];
    if (uniqueCandidates.length > 1) throw Object.assign(new Error("Multiple existing students match this identity."), { code: "IDENTITY_CONFLICT" });
    let student = uniqueCandidates[0] || null;
    if (student && (student.status === "INACTIVE" || normalized(rowName(student)) !== normalized(rowName(row)))) throw Object.assign(new Error("An existing student identity conflicts with this registration."), { code: "IDENTITY_CONFLICT" });
    if (!student && exactNameMatches.length) throw Object.assign(new Error("An exact full-name match exists. Ask an Admin to review this registration."), { code: "STUDENT_POSSIBLE_DUPLICATE", matches: exactNameMatches.map(item => ({ studentId: item.studentId, fullName: rowName(item), status: item.status })) });
    if (!student) {
      const studentId = await assignNextStudentId(tx);
      student = await tx.student.create({ data: { studentId, firstName: row.firstName, middleName: row.middleName || null, lastName: row.lastName, dateOfBirth: dateValue(row.dateOfBirth), email: row.email || null, gender: row.gender || null, phone: row.phone || null, status: "ACTIVE" } });
    }
    const existing = await tx.enrollment.findFirst({ where: { studentId: student.id, sessionId } });
    if (existing) throw Object.assign(new Error(existing.classId === classId ? "This student is already enrolled in this class and session." : "This student is already enrolled in another class for this session."), { code: "ENROLLMENT_CONFLICT" });
    const enrollment = await tx.enrollment.create({ data: { studentId: student.id, classId, sessionId, status: "ENROLLED" } });
    if (context) await saveFormMasterDepartment(tx, context, enrollment.id, actorUserId);
    return { student, enrollment, created: !uniqueCandidates.length };
  });
}

export function registerFormMasterRoutes(app, prisma, auth, allow, requirePermission) {
  const staffGuard = [auth, allow("STAFF"), requirePermission("FORM_CLASS_MANAGE")];
  const adminGuard = [auth, allow("ADMIN"), requirePermission("STUDENTS_MANAGE")];

  app.get("/api/form-master/assignments", ...staffGuard, async (req, res) => {
    const profile = await currentProfile(prisma, req.user.sub);
    if (!profile) return bad(res, "A current staff profile is required.", 403);
    try { return res.json(await prisma.formMasterAssignment.findMany({ where: { staffProfileId: profile.id }, include: { class: true, session: true }, orderBy: [{ session: { name: "desc" } }, { class: { name: "asc" } }] })); }
    catch { return bad(res, "Unable to load assigned class rosters.", 500); }
  });

  app.get("/api/form-master/classes/:classId/sessions/:sessionId/roster", ...staffGuard, async (req, res) => {
    const profile = await currentProfile(prisma, req.user.sub);
    if (!profile) return bad(res, "A current staff profile is required.", 403);
    try {
      if (!await assigned(prisma, profile, req.params.classId, req.params.sessionId)) return bad(res, "This class roster is not assigned to you.", 403);
      const [classRecord, session, enrollments] = await Promise.all([
        prisma.class.findUnique({ where: { id: req.params.classId } }),
        prisma.session.findUnique({ where: { id: req.params.sessionId } }),
        prisma.enrollment.findMany({ where: { classId: req.params.classId, sessionId: req.params.sessionId, status: { in: ["ENROLLED", "PROMOTED"] } }, include: { student: { select: { id: true, studentId: true, firstName: true, middleName: true, lastName: true, status: true } }, departmentAssignments: { include: { department: { select: { id: true, name: true } } } } }, orderBy: [{ student: { lastName: "asc" } }, { student: { firstName: "asc" } }, { student: { middleName: "asc" } }] })
      ]);
      if (!classRecord || !session) return bad(res, "Class or session not found.", 404);
      return res.json({ class: classRecord, session, students: enrollments.filter(enrollment => enrollment.student.status !== "INACTIVE").map(enrollment => ({ ...enrollment.student, enrollment: { id: enrollment.id, status: enrollment.status, departmentAssignments: enrollment.departmentAssignments || [] } })) });
    } catch { return bad(res, "Unable to load this roster.", 500); }
  });

  app.patch("/api/form-master/classes/:classId/sessions/:sessionId/roster/:enrollmentId/department", ...staffGuard, async (req, res) => {
    const profile = await currentProfile(prisma, req.user.sub);
    if (!profile) return bad(res, "A current staff profile is required.", 403);
    if (!await assigned(prisma, profile, req.params.classId, req.params.sessionId)) return bad(res, "This class roster is not assigned to you.", 403);
    try {
      const context = await enrollmentDepartmentContext(prisma, req.params.classId, req.body?.term, req.body?.departmentId);
      if (context.error) return bad(res, context.error, context.status || 400);
      if (!context.term) return bad(res, "Only a TC enrollment can receive a department assignment.");
      const enrollment = await prisma.enrollment.findFirst({ where: { id: req.params.enrollmentId, classId: req.params.classId, sessionId: req.params.sessionId, status: { in: ["ENROLLED", "PROMOTED"] } } });
      if (!enrollment) return bad(res, "Enrollment not found in this assigned class and session.", 404);
      const existing = await prisma.studentDepartmentAssignment.findUnique({ where: { enrollmentId_term: { enrollmentId: enrollment.id, term: context.term } } });
      if (existing && existing.departmentId !== context.departmentId) return bad(res, "An assigned department can only be changed by an Admin.", 403);
      const assignment = await prisma.$transaction(tx => saveFormMasterDepartment(tx, context, enrollment.id, req.user.sub));
      return res.json({ enrollmentId: enrollment.id, term: context.term, departmentId: context.departmentId, assignment, pending: !context.departmentId });
    } catch (error) { return error?.code === "DEPARTMENT_ADMIN_REQUIRED" ? bad(res, error.message, 403) : bad(res, "Unable to assign the department.", 500); }
  });

  app.post("/api/form-master/classes/:classId/sessions/:sessionId/roster", ...staffGuard, async (req, res) => {
    const profile = await currentProfile(prisma, req.user.sub);
    if (!profile) return bad(res, "A current staff profile is required.", 403);
    try {
      if (!await assigned(prisma, profile, req.params.classId, req.params.sessionId)) return bad(res, "This class roster is not assigned to you.", 403);
      const departmentContext = await enrollmentDepartmentContext(prisma, req.params.classId, req.body?.departmentTerm, req.body?.departmentId);
      if (departmentContext.error) return bad(res, departmentContext.error, departmentContext.status || 400);
      const { studentId = "", firstName = "", middleName = "", lastName = "", dateOfBirth = "", email = "", gender = "", phone = "" } = req.body || {};
      const row = { row: 1, studentId: clean(studentId), firstName: clean(firstName), middleName: clean(middleName), lastName: clean(lastName), dateOfBirth: clean(dateOfBirth), email: clean(email), gender: clean(gender), phone: clean(phone) };
      const enrollMatchedStudent = student => prisma.$transaction(async tx => {
        const enrollment = await tx.enrollment.create({ data: { studentId: student.id, classId: req.params.classId, sessionId: req.params.sessionId, status: "ENROLLED" } });
        await saveFormMasterDepartment(tx, departmentContext, enrollment.id, req.user.sub);
        return enrollment;
      });
      if (row.studentId) {
        const result = await classifyRows(prisma, req.params.classId, req.params.sessionId, [row]);
        const classified = result.rows[0], action = result.actions.get(1);
        if (classified.status === "MATCHED") {
          const enrollment = await enrollMatchedStudent({ id: action.studentId });
          return res.status(201).json({ type: "ENROLLED", enrollment, student: classified.matchedStudent });
        }
        return bad(res, classified.reason, classified.status === "ALREADY_ENROLLED" ? 409 : 400);
      }
      const error = validateStudent(row);
      if (error) return bad(res, error);
      const result = await classifyRows(prisma, req.params.classId, req.params.sessionId, [row]);
      const classified = result.rows[0];
      if (classified.status === "MATCHED") {
        const enrollment = await enrollMatchedStudent({ id: result.actions.get(1).studentId });
        return res.status(201).json({ type: "ENROLLED", enrollment, student: classified.matchedStudent });
      }
      if (classified.status !== "NEW_STUDENT") return classified.status === "POSSIBLE_DUPLICATE"
        ? res.status(409).json({ error: classified.reason, possibleDuplicates: classified.possibleDuplicates || [] })
        : bad(res, classified.reason, 409);
      const saved = await createStudentAndEnrollment(prisma, req.params.classId, req.params.sessionId, row, departmentContext, req.user.sub);
      return res.status(201).json({ type: saved.created ? "CREATED" : "ENROLLED", student: { id: saved.student.id, studentId: saved.student.studentId, firstName: saved.student.firstName, middleName: saved.student.middleName, lastName: saved.student.lastName }, enrollment: saved.enrollment });
    } catch (error) { return ["P2002", "ENROLLMENT_CONFLICT", "IDENTITY_CONFLICT", "DEPARTMENT_ADMIN_REQUIRED"].includes(error?.code) ? bad(res, error.message || "A matching enrollment already exists.", error.code === "DEPARTMENT_ADMIN_REQUIRED" ? 403 : 409) : bad(res, "Unable to add this student.", 500); }
  });

  for (const action of ["preview", "import"]) app.post(`/api/form-master/classes/:classId/sessions/:sessionId/${action}`, ...staffGuard, async (req, res) => {
    const profile = await currentProfile(prisma, req.user.sub);
    if (!profile) return bad(res, "A current staff profile is required.", 403);
    if (!await assigned(prisma, profile, req.params.classId, req.params.sessionId)) return bad(res, "This class roster is not assigned to you.", 403);
    const departmentContext = await enrollmentDepartmentContext(prisma, req.params.classId, req.body?.departmentTerm, req.body?.departmentId);
    if (departmentContext.error) return bad(res, departmentContext.error, departmentContext.status || 400);
    const parsed = await parseImportBody(req.body);
    if (parsed.error) return bad(res, parsed.error);
    try {
      const result = await classifyRows(prisma, req.params.classId, req.params.sessionId, parsed.rows);
      if (action === "preview") return res.json({ rows: result.rows, summary: summarize(result.rows) });
      const rows = [];
      for (const row of result.rows) {
        const operation = result.actions.get(row.row);
        if (!operation) { rows.push(row); continue; }
        try {
          if (operation.kind === "enrollment") {
            const enrollment = await prisma.$transaction(async tx => {
              const created = await tx.enrollment.create({ data: { studentId: operation.studentId, classId: req.params.classId, sessionId: req.params.sessionId, status: "ENROLLED" } });
              await saveFormMasterDepartment(tx, departmentContext, created.id, req.user.sub);
              return created;
            });
            rows.push({ ...row, status: "ENROLLED", enrollmentId: enrollment.id, reason: "Existing student enrolled in this class." });
          } else if (operation.kind === "new") {
            const saved = await createStudentAndEnrollment(prisma, req.params.classId, req.params.sessionId, row, departmentContext, req.user.sub);
            rows.push({ ...row, status: "ENROLLED", studentId: saved.student.studentId, enrollmentId: saved.enrollment.id, reason: saved.created ? "New student registered and permanent ID assigned." : "Existing student matched and enrolled without changing their ID." });
          } else {
            const registration = await prisma.pendingStudentRegistration.create({ data: { identityKey: operation.identityKey, firstName: row.firstName, middleName: row.middleName || null, lastName: row.lastName, dateOfBirth: dateValue(row.dateOfBirth), email: row.email || null, gender: row.gender || null, phone: row.phone || null, classId: req.params.classId, sessionId: req.params.sessionId, requestedByUserId: req.user.sub } });
            rows.push({ ...row, status: "PENDING_REGISTRATION", registrationId: registration.id, reason: "Queued for central student ID approval." });
          }
        } catch (error) { rows.push({ ...row, status: "REJECTED", reason: error?.message || (error?.code === "P2002" ? "A duplicate enrollment or pending registration was detected during import." : "Could not save this row.") }); }
      }
      return res.json({ rows, summary: summarize(rows) });
    } catch { return bad(res, "Unable to process this import.", 500); }
  });

  app.get("/api/admin/form-master/options", ...adminGuard, async (_req, res) => {
    try {
      const [staff, classes, sessions, departments] = await Promise.all([
        prisma.staffProfile.findMany({ where: { employmentStatus: "CURRENT", user: { role: "STAFF" } }, select: { id: true, fullName: true, userId: true }, orderBy: { fullName: "asc" } }),
        prisma.class.findMany({ orderBy: { name: "asc" } }),
        prisma.session.findMany({ orderBy: { name: "desc" } }),
        prisma.department.findMany({ where: { name: { in: SCHOOL_DEPARTMENTS } }, select: { id: true, name: true }, orderBy: { name: "asc" } })
      ]);
      return res.json({ staff, classes, sessions, departments });
    } catch { return bad(res, "Unable to load Form Master options.", 500); }
  });

  app.get("/api/form-master/departments", ...staffGuard, async (req, res) => {
    const profile = await currentProfile(prisma, req.user.sub);
    if (!profile) return bad(res, "A current staff profile is required.", 403);
    try { return res.json(await prisma.department.findMany({ where: { name: { in: SCHOOL_DEPARTMENTS } }, select: { id: true, name: true }, orderBy: { name: "asc" } })); }
    catch { return bad(res, "Unable to load existing departments.", 500); }
  });

  app.get("/api/admin/form-master/assignments", ...adminGuard, async (_req, res) => {
    try { return res.json(await prisma.formMasterAssignment.findMany({ include: { staffProfile: true, class: true, session: true }, orderBy: [{ session: { name: "desc" } }, { class: { name: "asc" } }] })); }
    catch { return bad(res, "Unable to load Form Master assignments.", 500); }
  });

  app.post("/api/admin/form-master/assignments", ...adminGuard, async (req, res) => {
    const { staffProfileId, classId, sessionId } = req.body || {};
    if (![staffProfileId, classId, sessionId].every(value => typeof value === "string" && value.trim())) return bad(res, "Staff member, class and session are required.");
    try {
      const classRecord = await prisma.class.findUnique({ where: { id: classId }, select: { name: true } });
      if (!classRecord) return bad(res, "Class not found.", 404);
      const profile = await prisma.staffProfile.findUnique({ where: { id: staffProfileId }, include: { user: { select: { role: true } } } });
      if (!profile || profile.employmentStatus !== "CURRENT" || profile.user?.role !== "STAFF") return bad(res, "Choose a current staff account.", 400);
      const assignment = await prisma.formMasterAssignment.create({ data: { staffProfileId, classId, sessionId } });
      return res.status(201).json(assignment);
    } catch (error) { return error?.code === "P2002" ? bad(res, "This class already has a Form Master for that session.", 409) : bad(res, "Unable to assign Form Master.", 400); }
  });

  app.get("/api/admin/student-registration-requests", ...adminGuard, async (_req, res) => {
    try { return res.json(await prisma.pendingStudentRegistration.findMany({ where: { status: "PENDING" }, include: { class: true, session: true, requestedBy: { select: { email: true } } }, orderBy: { createdAt: "asc" } })); }
    catch { return bad(res, "Unable to load pending student registrations.", 500); }
  });

  app.post("/api/admin/student-registration-requests/:id/approve", ...adminGuard, async (req, res) => {
    try {
      const saved = await prisma.$transaction(async tx => {
        const request = await tx.pendingStudentRegistration.findUnique({ where: { id: req.params.id } });
        if (!request || request.status !== "PENDING") return null;
        const classRecord = await tx.class.findUnique({ where: { id: request.classId }, select: { name: true } });
        if (isTechnicalClass(classRecord?.name)) throw Object.assign(new Error("Technical College enrollment requires a department-aware Admin student workflow."), { code: "TECHNICAL_DEPARTMENT_ADMIN_REQUIRED" });
        await lockStudentIdSequence(tx);
        const exactNameMatches = await lockAndFindStudentNameMatches(tx, request);
        const candidates = [];
        if (request.email) candidates.push(...await tx.student.findMany({ where: { email: { equals: request.email, mode: "insensitive" } } }));
        if (request.dateOfBirth) candidates.push(...await tx.student.findMany({ where: { firstName: { equals: request.firstName, mode: "insensitive" }, lastName: { equals: request.lastName, mode: "insensitive" }, dateOfBirth: request.dateOfBirth } }));
        const uniqueCandidates = [...new Map(candidates.map(student => [student.id, student])).values()];
        if (uniqueCandidates.length > 1) throw Object.assign(new Error("Multiple existing identities match this request. Resolve the identity before approval."), { code: "IDENTITY_CONFLICT" });
        let student = uniqueCandidates[0] || null;
        if (student && (student.status === "INACTIVE" || normalized(rowName(student)) !== normalized(rowName(request)))) throw Object.assign(new Error("A matching identity conflicts with this registration. Resolve it before approval."), { code: "IDENTITY_CONFLICT" });
        const overrideReason = clean(req.body?.duplicateOverrideReason);
        const overrideConfirmed = req.body?.confirmDuplicateOverride === true;
        if (!student && exactNameMatches.length && (req.user.role !== "ADMIN" || !overrideConfirmed || !duplicateOverrideIsRecorded(exactNameMatches, overrideReason))) {
          throw Object.assign(new Error("An exact full-name match exists. Explicit Admin confirmation and a reason are required to approve a separate student."), { code: "STUDENT_POSSIBLE_DUPLICATE", matches: exactNameMatches.map(item => ({ studentId: item.studentId, fullName: rowName(item), status: item.status })) });
        }
        if (!student) {
          const studentId = await assignNextStudentId(tx);
          student = await tx.student.create({ data: { studentId, firstName: request.firstName, middleName: request.middleName, lastName: request.lastName, dateOfBirth: request.dateOfBirth, gender: request.gender, email: request.email, phone: request.phone, status: "ACTIVE" } });
        }
        if (!uniqueCandidates.length && exactNameMatches.length) await tx.studentDuplicateOverrideAudit.create({ data: { studentId: student.id, actorUserId: req.user.sub, matchedStudentIds: exactNameMatches.map(item => item.id), reason: overrideReason } });
        const enrollment = await tx.enrollment.create({ data: { studentId: student.id, classId: request.classId, sessionId: request.sessionId, status: "ENROLLED" } });
        await tx.pendingStudentRegistration.update({ where: { id: request.id }, data: { status: "APPROVED", resolvedStudentId: student.id, reviewedByUserId: req.user.sub } });
        return { student, enrollment };
      });
      return saved ? res.json(saved) : bad(res, "Pending registration not found.", 404);
    } catch (error) { return error?.code === "STUDENT_POSSIBLE_DUPLICATE" ? res.status(409).json({ error: error.message, possibleDuplicates: error.matches }) : error?.code === "IDENTITY_CONFLICT" || error?.code === "TECHNICAL_DEPARTMENT_ADMIN_REQUIRED" ? bad(res, error.message, 409) : error?.code === "P2002" ? bad(res, "Student ID or enrollment already exists.", 409) : bad(res, "Unable to approve registration.", 400); }
  });
}

function summarize(rows) {
  return {
    total: rows.length,
    matched: rows.filter(row => row.status === "MATCHED").length,
    enrolled: rows.filter(row => row.status === "ENROLLED").length,
    alreadyEnrolled: rows.filter(row => row.status === "ALREADY_ENROLLED").length,
    pendingRegistrations: rows.filter(row => row.status === "PENDING_REGISTRATION").length,
    newStudents: rows.filter(row => row.status === "NEW_STUDENT").length,
    warnings: rows.filter(row => row.status === "POSSIBLE_DUPLICATE" || row.status === "DUPLICATE_FILE_ROW").length,
    rejected: rows.filter(row => ["INVALID", "REJECTED", "DUPLICATE_FILE_ROW", "POSSIBLE_DUPLICATE"].includes(row.status)).length
  };
}
