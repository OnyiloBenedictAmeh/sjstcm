import { createHash, randomUUID } from "node:crypto";
import { registerStudentArchiveRoutes } from "./student-archive-routes.js";
import { findExactStudentNameMatches } from "./student-name-matching.js";
import { SCHOOL_DEPARTMENTS } from "./school-departments.js";
import { ensureTc1FirstTermCurriculum } from "./tc1-first-term-curriculum.js";
import { ACADEMIC_TERMS, departmentAssignmentError, isTechnicalClass, saveEnrollmentDepartment, validateDepartmentChoice } from "./student-department-assignments.js";
import { resolveEnrollmentDepartmentArm, technicalClassKey, validateEnrollmentArm } from "./technical-college-arms.js";

const ENROLLMENT_STATUSES = new Set(["ENROLLED", "PROMOTED", "COMPLETED", "WITHDRAWN"]);
const STAFF_EMPLOYMENT_STATUSES = new Set(["CURRENT", "FORMER"]);
const STAFF_VERIFICATION_STATUSES = new Set(["PENDING", "VERIFIED", "REJECTED", "NEEDS_INFORMATION"]);

function clean(value) { return typeof value === "string" ? value.trim() : ""; }
function dateValue(value) {
  if (value === undefined || value === null || value === "") return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed : undefined;
}
function bad(res, message) { return res.status(400).json({ error: message }); }
const staffInclude = {
  user: { select: { id: true, email: true, username: true, role: true, isActive: true, mustChangePassword: true, createdAt: true } },
  appointments: {
    include: { department: { select: { id: true, name: true } } },
    orderBy: [{ isCurrent: "desc" }, { startDate: "desc" }, { createdAt: "asc" }]
  }
};
const staffText = (value, max, label, required = false) => {
  if (value == null) value = "";
  if (typeof value !== "string") return { error: `${label} must be text.` };
  const cleaned = value.trim();
  if (required && !cleaned) return { error: `${label} is required.` };
  if (cleaned.length > max) return { error: `${label} must be at most ${max} characters.` };
  return { value: cleaned || null };
};
function staffDateValue(value) {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return undefined;
  if (parsed.toISOString().slice(0, 10) !== value) return undefined;
  return parsed;
}
function validateStaffAppointment(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { error: "Each appointment must be an object." };
  const position = staffText(input.position, 160, "Position", true);
  const departmentLabel = staffText(input.departmentLabel, 120, "Department label");
  const approximatePeriod = staffText(input.approximatePeriod, 120, "Approximate period");
  const historicalLabel = staffText(input.historicalLabel, 160, "Historical label");
  if (position.error || departmentLabel.error || approximatePeriod.error || historicalLabel.error) return { error: position.error || departmentLabel.error || approximatePeriod.error || historicalLabel.error };
  const departmentId = input.departmentId == null || input.departmentId === "" ? null : clean(input.departmentId);
  if (input.departmentId != null && input.departmentId !== "" && !departmentId) return { error: "Department is invalid." };
  const startDate = staffDateValue(input.startDate), endDate = staffDateValue(input.endDate);
  if (startDate === undefined || endDate === undefined) return { error: "Appointment dates must be valid dates." };
  if (startDate && endDate && endDate < startDate) return { error: "Appointment end date cannot be earlier than its start date." };
  const validYear = value => value == null || value === "" || (Number.isInteger(Number(value)) && Number(value) >= 1000 && Number(value) <= 9999);
  if (!validYear(input.startYear) || !validYear(input.endYear)) return { error: "Appointment years must be between 1000 and 9999." };
  const startYear = input.startYear == null || input.startYear === "" ? null : Number(input.startYear);
  const endYear = input.endYear == null || input.endYear === "" ? null : Number(input.endYear);
  if (startDate && startYear != null && startDate.getUTCFullYear() !== startYear) return { error: "Appointment start year must match its start date." };
  if (endDate && endYear != null && endDate.getUTCFullYear() !== endYear) return { error: "Appointment end year must match its end date." };
  const effectiveStartYear = startYear ?? startDate?.getUTCFullYear();
  const effectiveEndYear = endYear ?? endDate?.getUTCFullYear();
  if (effectiveStartYear != null && effectiveEndYear != null && effectiveEndYear < effectiveStartYear) return { error: "Appointment end year cannot be earlier than its start year." };
  if (input.subjects != null && !Array.isArray(input.subjects)) return { error: "Subjects must be a list of text values." };
  const rawSubjects = input.subjects || [];
  if (rawSubjects.some(subject => typeof subject !== "string" || subject.trim().length > 120)) return { error: "Each subject must be text and at most 120 characters." };
  const subjects = [...new Map(rawSubjects.map(subject => subject.trim()).filter(Boolean).map(subject => [subject.toLowerCase(), subject])).values()]
    .sort((left, right) => left.toLowerCase() < right.toLowerCase() ? -1 : left.toLowerCase() > right.toLowerCase() ? 1 : 0);
  if (subjects.length > 30) return { error: "An appointment can have at most 30 subjects." };
  return { value: {
    position: position.value,
    departmentId,
    departmentLabel: departmentLabel.value,
    subjects,
    startDate,
    endDate,
    startYear,
    endYear,
    approximatePeriod: approximatePeriod.value,
    historicalLabel: historicalLabel.value,
    isCurrent: input.isCurrent === true || input.isCurrent === "true"
  } };
}
function normalizedAppointmentEndpoint(date, year) {
  if (date) return ["date", new Date(date).toISOString().slice(0, 10)];
  if (year != null) return ["year", year];
  return null;
}
function appointmentKey(appointment) {
  const hasStructuredPeriod = appointment.startDate || appointment.endDate || appointment.startYear != null || appointment.endYear != null;
  return JSON.stringify([
    appointment.position.trim().toLowerCase(),
    appointment.departmentId ? ["id", appointment.departmentId] : ["label", (appointment.departmentLabel || "").trim().toLowerCase()],
    normalizedAppointmentEndpoint(appointment.startDate, appointment.startYear),
    normalizedAppointmentEndpoint(appointment.endDate, appointment.endYear),
    hasStructuredPeriod ? null : (appointment.approximatePeriod || "").trim().toLowerCase(),
    [...appointment.subjects].map(subject => subject.trim().toLowerCase()).sort()
  ]);
}
function normalizedCreatePayload(profile, appointments) {
  const normalizedProfile = Object.fromEntries(Object.entries(profile).sort(([left], [right]) => left.localeCompare(right)));
  const normalizedAppointments = appointments.map(appointment => ({
    ...appointment,
    startDate: appointment.startDate?.toISOString() || null,
    endDate: appointment.endDate?.toISOString() || null,
    subjects: appointment.subjects.map(subject => subject.trim().toLowerCase()).sort()
  })).sort((left, right) => {
    const leftKey = appointmentKey(left), rightKey = appointmentKey(right);
    return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
  });
  return JSON.stringify({ profile: normalizedProfile, appointments: normalizedAppointments });
}
function sha256(value) { return createHash("sha256").update(value, "utf8").digest("hex"); }
async function findStaffCreateRequest(client, actorScope, keyHash) {
  const rows = await client.$queryRaw`
    SELECT "payloadHash", "staffProfileId"
    FROM "StaffProfileCreateRequest"
    WHERE "actorScope" = ${actorScope} AND "keyHash" = ${keyHash}
    LIMIT 1
  `;
  return rows[0] || null;
}
function apiError(res, error, label) {
  if (error?.code === "P2002") return res.status(409).json({ error: "A record with that identifier already exists." });
  if (error?.code === "P2025") return res.status(404).json({ error: "Record not found." });
  if (error?.code === "P2003") return res.status(400).json({ error: "A referenced student, class, or session does not exist." });
  if (error?.code === "P2034") return res.status(409).json({ error: "The session changed concurrently. Refresh and try again." });
  console.error(`${label}:`, error);
  return res.status(500).json({ error: "Unable to complete the request." });
}

export function registerMainAdminRoutes(app, prisma, auth, requirePermission, getCurrentPermissions) {
  const viewStudents = [auth, requirePermission("STUDENTS_VIEW")];
  const manageStudents = [auth, requirePermission("STUDENTS_MANAGE")];
  const continuationAdmin = [auth, (req, res, next) => {
    if (req.user?.role !== "ADMIN") return res.status(403).json({ error: "Only an Admin can continue a JSS3 student into TC1." });
    return requirePermission("STUDENTS_MANAGE")(req, res, next);
  }];
  const viewAcademics = [auth, requirePermission("ACADEMICS_VIEW")];
  const manageAcademics = [auth, requirePermission("ACADEMICS_MANAGE")];
  const viewStaff = [auth, requirePermission("STAFF_VIEW")];
  const manageStaff = [auth, requirePermission("STAFF_MANAGE")];
  registerStudentArchiveRoutes(app, prisma, auth, requirePermission);

  app.get("/api/admin/students/possible-duplicates", ...manageStudents, async (req, res) => {
    const candidate = { firstName: clean(req.query.firstName), middleName: clean(req.query.middleName), lastName: clean(req.query.lastName) };
    if (!candidate.firstName || !candidate.lastName) return bad(res, "First name and surname are required.");
    try {
      const students = await prisma.student.findMany({ select: { id: true, studentId: true, firstName: true, middleName: true, lastName: true, dateOfBirth: true, status: true, createdAt: true, enrollments: { include: { class: { select: { name: true } }, session: { select: { name: true } } }, orderBy: { createdAt: "desc" } } } });
      const matches = findExactStudentNameMatches(students, candidate).map(student => ({ studentId: student.studentId, fullName: [student.firstName, student.middleName, student.lastName].filter(Boolean).join(" "), dateOfBirth: student.dateOfBirth, status: student.status, createdAt: student.createdAt, admissions: student.enrollments.map(row => ({ className: row.class.name, sessionName: row.session.name, status: row.status })) }));
      return res.json({ matches });
    } catch (error) { return apiError(res, error, "POSSIBLE DUPLICATE LOOKUP ERROR"); }
  });

  app.get("/api/admin/staff/options", ...viewStaff, async (_, res) => {
    try {
      const [departments, accounts] = await Promise.all([
        prisma.department.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } }),
        prisma.user.findMany({ where: { role: "STAFF" }, select: { id: true, email: true, username: true, isActive: true, mustChangePassword: true, staffProfile: { select: { id: true } } }, orderBy: [{ username: "asc" }, { email: "asc" }] })
      ]);
      return res.json({ departments, accounts: accounts.map(({ id, email, username, isActive, mustChangePassword, staffProfile }) => ({ id, email, username, isActive, mustChangePassword, linked: Boolean(staffProfile) })) });
    } catch (error) { return apiError(res, error, "STAFF OPTIONS ERROR"); }
  });

  app.get("/api/admin/staff", ...viewStaff, async (req, res) => {
    try {
      const q = clean(req.query.q).slice(0, 120);
      const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
      const pageSize = Math.min(100, Math.max(1, Number.parseInt(req.query.pageSize, 10) || 50));
      if (req.query.employmentStatus && !STAFF_EMPLOYMENT_STATUSES.has(req.query.employmentStatus)) return bad(res, "Employment status filter is invalid.");
      if (req.query.verificationStatus && !STAFF_VERIFICATION_STATUSES.has(req.query.verificationStatus)) return bad(res, "Verification status filter is invalid.");
      const where = {
        ...(req.query.employmentStatus ? { employmentStatus: req.query.employmentStatus } : {}),
        ...(req.query.verificationStatus ? { verificationStatus: req.query.verificationStatus } : {}),
        ...(q ? { OR: ["fullName", "formerName", "formerStaffId"].map(field => ({ [field]: { contains: q, mode: "insensitive" } })), } : {})
      };
      if (q) where.OR.push({ appointments: { some: { OR: [{ position: { contains: q, mode: "insensitive" } }, { departmentLabel: { contains: q, mode: "insensitive" } }, { department: { name: { contains: q, mode: "insensitive" } } }] } } });
      const [total, items] = await Promise.all([
        prisma.staffProfile.count({ where }),
        prisma.staffProfile.findMany({ where, include: staffInclude, orderBy: [{ fullName: "asc" }, { formerStaffId: "asc" }], skip: (page - 1) * pageSize, take: pageSize })
      ]);
      return res.json({ items, total, page, pageSize, pages: Math.ceil(total / pageSize) });
    } catch (error) { return apiError(res, error, "ADMIN STAFF LIST ERROR"); }
  });

  app.get("/api/admin/staff/:id", ...viewStaff, async (req, res) => {
    try {
      const item = await prisma.staffProfile.findUnique({ where: { id: req.params.id }, include: staffInclude });
      return item ? res.json(item) : res.status(404).json({ error: "Staff profile not found." });
    } catch (error) { return apiError(res, error, "ADMIN STAFF GET ERROR"); }
  });

  async function validateStaffProfile(input, existing = null, checkLinkedAccount = true) {
    const data = {};
    const fields = [
      ["fullName", 160, true], ["formerName", 160], ["biography", 10000], ["memories", 10000]
    ];
    for (const [key, max, required] of fields) {
      if (!Object.hasOwn(input, key) && existing) continue;
      const result = staffText(input[key], max, key === "fullName" ? "Full name" : key === "formerName" ? "Former name" : key === "biography" ? "Biography" : "Memories", required);
      if (result.error) return { error: result.error };
      data[key] = key === "fullName" ? result.value : result.value;
    }
    for (const [key, values] of [["employmentStatus", STAFF_EMPLOYMENT_STATUSES], ["verificationStatus", STAFF_VERIFICATION_STATUSES]]) {
      if (!Object.hasOwn(input, key) && existing) continue;
      const value = input[key] || (key === "employmentStatus" ? "FORMER" : "PENDING");
      if (!values.has(value)) return { error: `${key === "employmentStatus" ? "Employment" : "Verification"} status is invalid.` };
      data[key] = value;
    }
    for (const key of ["isPublic", "publicName", "publicServiceHistory", "publicBiography"]) {
      if (!Object.hasOwn(input, key) && existing) continue;
      if (input[key] != null && typeof input[key] !== "boolean") return { error: `${key} must be true or false.` };
      data[key] = input[key] === true;
    }
    if (Object.hasOwn(input, "userId") || !existing) {
      const userId = input.userId == null || input.userId === "" ? null : clean(input.userId);
      if (input.userId != null && input.userId !== "" && !userId) return { error: "Linked account is invalid." };
      if (existing?.userId && userId !== existing.userId) return { error: "A linked account cannot be removed or replaced from profile editing." };
      if (userId && checkLinkedAccount) {
        const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, role: true } });
        if (!user || user.role !== "STAFF") return { error: "Only an existing STAFF account can be linked." };
        const linked = await prisma.staffProfile.findUnique({ where: { userId }, select: { id: true } });
        if (linked && linked.id !== existing?.id) return { conflict: "This STAFF account is already linked to another profile." };
      }
      data.userId = userId;
    }
    return { value: data };
  }

  async function validateStaffAppointments(input, existingAppointments = [], checkDepartments = true) {
    if (input === undefined) return { value: undefined };
    if (!Array.isArray(input) || input.length > 50) return { error: "Appointments must be a list of at most 50 entries." };
    const values = [];
    const ids = new Set();
    const keys = new Set();
    for (const raw of input) {
      const result = validateStaffAppointment(raw);
      if (result.error) return result;
      const value = result.value;
      const id = raw.id == null || raw.id === "" ? null : clean(raw.id);
      if (id && (ids.has(id) || !existingAppointments.some(item => item.id === id))) return { error: "Appointment ID is duplicated or does not belong to this staff profile." };
      if (id) ids.add(id);
      const key = appointmentKey(value);
      if (keys.has(key)) return { conflict: "Duplicate appointments are not allowed." };
      keys.add(key);
      if (value.departmentId && checkDepartments) {
        const department = await prisma.department.findUnique({ where: { id: value.departmentId }, select: { id: true } });
        if (!department) return { error: "Selected department was not found." };
      }
      values.push({ id, ...value });
    }
    return { value: values };
  }

  async function saveStaff(req, res) {
    try {
      const existing = await prisma.staffProfile.findUnique({ where: { id: req.params.id }, include: { appointments: true } });
      if (!existing) return res.status(404).json({ error: "Staff profile not found." });
      const profile = await validateStaffProfile(req.body || {}, existing);
      if (profile.error) return bad(res, profile.error);
      if (profile.conflict) return res.status(409).json({ error: profile.conflict });
      const appointments = await validateStaffAppointments(req.body?.appointments, existing?.appointments || []);
      if (appointments.error) return bad(res, appointments.error);
      if (appointments.conflict) return res.status(409).json({ error: appointments.conflict });
      const saved = await prisma.$transaction(async tx => {
        const item = await tx.staffProfile.update({ where: { id: existing.id }, data: profile.value });
        if (!existing.userId && item.userId) await tx.accountAudit.create({ data: { targetUserId: item.userId, actorUserId: req.user.sub, action: "ACCOUNT_LINKED", reason: `Linked staff profile ${item.id}.` } });
        if (appointments.value !== undefined) {
          const retained = appointments.value.filter(appointment => appointment.id).map(appointment => appointment.id);
          await tx.staffAppointment.deleteMany({ where: { staffProfileId: item.id, ...(retained.length ? { id: { notIn: retained } } : {}) } });
          for (const appointment of appointments.value) {
            const { id, ...data } = appointment;
            if (id) await tx.staffAppointment.update({ where: { id }, data });
            else await tx.staffAppointment.create({ data: { ...data, staffProfileId: item.id } });
          }
        }
        return tx.staffProfile.findUnique({ where: { id: item.id }, include: staffInclude });
      });
      return res.status(200).json(saved);
    } catch (error) {
      if (error?.code === "P2002") return res.status(409).json({ error: "The staff account is already linked or the record conflicts with an existing entry." });
      if (error?.code === "P2003") return res.status(400).json({ error: "A linked account or department does not exist." });
      return apiError(res, error, "ADMIN STAFF SAVE ERROR");
    }
  }
  async function createStaffWithIdempotency(req, res) {
    let actorScope, keyHash, payloadHash;
    try {
      const requestKey = clean(req.get("Idempotency-Key"));
      if (!requestKey || requestKey.length > 200) return bad(res, "A valid Idempotency-Key is required for staff creation.");
      actorScope = req.user.sub;
      keyHash = sha256(requestKey);
      const previousRequest = await findStaffCreateRequest(prisma, actorScope, keyHash);
      const profile = await validateStaffProfile(req.body || {}, null, false);
      if (profile.error) return previousRequest
        ? res.status(409).json({ error: "This Idempotency-Key was already used for a different staff profile request." })
        : bad(res, profile.error);
      if (profile.conflict) return res.status(409).json({ error: profile.conflict });
      const appointments = await validateStaffAppointments(req.body?.appointments, [], false);
      if (appointments.error) return previousRequest
        ? res.status(409).json({ error: "This Idempotency-Key was already used for a different staff profile request." })
        : bad(res, appointments.error);
      if (appointments.conflict) return previousRequest
        ? res.status(409).json({ error: "This Idempotency-Key was already used for a different staff profile request." })
        : res.status(409).json({ error: appointments.conflict });
      if (appointments.value?.some(item => item.id)) return previousRequest
        ? res.status(409).json({ error: "This Idempotency-Key was already used for a different staff profile request." })
        : bad(res, "New staff profiles cannot reference existing appointment IDs.");
      payloadHash = sha256(normalizedCreatePayload(profile.value, appointments.value || []));
      if (previousRequest) {
        if (previousRequest.payloadHash !== payloadHash) return res.status(409).json({ error: "This Idempotency-Key was already used for a different staff profile request." });
        if (!previousRequest.staffProfileId) return res.status(409).json({ error: "The original staff creation request is incomplete. Retry shortly." });
        const original = await prisma.staffProfile.findUnique({ where: { id: previousRequest.staffProfileId }, include: staffInclude });
        if (!original) return res.status(410).json({ error: "The staff profile created by this request was deleted. A retry will not create a replacement profile." });
        return res.status(201).json(original);
      }
      const checkedProfile = await validateStaffProfile(req.body || {});
      if (checkedProfile.error) return bad(res, checkedProfile.error);
      if (checkedProfile.conflict) return res.status(409).json({ error: checkedProfile.conflict });
      const checkedAppointments = await validateStaffAppointments(req.body?.appointments);
      if (checkedAppointments.error) return bad(res, checkedAppointments.error);
      if (checkedAppointments.conflict) return res.status(409).json({ error: checkedAppointments.conflict });
      const saved = await prisma.$transaction(async tx => {
        const item = await tx.staffProfile.create({ data: checkedProfile.value });
        if (item.userId) await tx.accountAudit.create({ data: { targetUserId: item.userId, actorUserId: req.user.sub, action: "ACCOUNT_LINKED", reason: `Linked staff profile ${item.id}.` } });
        for (const appointment of checkedAppointments.value || []) {
          const { id, ...data } = appointment;
          if (id) throw new Error("New staff profiles cannot reference existing appointment IDs.");
          await tx.staffAppointment.create({ data: { ...data, staffProfileId: item.id } });
        }
        const result = await tx.staffProfile.findUnique({ where: { id: item.id }, include: staffInclude });
        const reservation = await tx.$queryRaw`
          INSERT INTO "StaffProfileCreateRequest" ("id", "actorScope", "keyHash", "payloadHash", "staffProfileId")
          VALUES (${randomUUID()}, ${actorScope}, ${keyHash}, ${payloadHash}, ${item.id})
          ON CONFLICT ("actorScope", "keyHash") DO NOTHING
          RETURNING "id"
        `;
        if (!reservation.length) {
          const conflict = new Error("Staff creation idempotency key was already reserved.");
          conflict.code = "STAFF_CREATE_IDEMPOTENCY_CONFLICT";
          throw conflict;
        }
        return result;
      });
      return res.status(201).json(saved);
    } catch (error) {
      if (error?.code === "P2002" || error?.code === "STAFF_CREATE_IDEMPOTENCY_CONFLICT") {
        let previous;
        try {
          previous = await findStaffCreateRequest(prisma, actorScope, keyHash);
        } catch (lookupError) { return apiError(res, lookupError, "STAFF IDEMPOTENCY LOOKUP ERROR"); }
        if (previous) {
          if (previous.payloadHash !== payloadHash) return res.status(409).json({ error: "This Idempotency-Key was already used for a different staff profile request." });
          const original = await prisma.staffProfile.findUnique({ where: { id: previous.staffProfileId }, include: staffInclude });
          if (!original) return res.status(410).json({ error: "The staff profile created by this request was deleted. A retry will not create a replacement profile." });
          return res.status(201).json(original);
        }
        return res.status(409).json({ error: "The staff account is already linked or the record conflicts with an existing entry." });
      }
      if (error?.code === "P2003") return res.status(400).json({ error: "A linked account or department does not exist." });
      return apiError(res, error, "ADMIN STAFF CREATE ERROR");
    }
  }
  app.post("/api/admin/staff", ...manageStaff, createStaffWithIdempotency);
  app.put("/api/admin/staff/:id", ...manageStaff, saveStaff);

  app.get("/api/admin/students/enrollment-options", ...viewStudents, async (_, res) => {
    try {
      const [allClasses, sessions, departments] = await Promise.all([
        prisma.class.findMany({ select: { id: true, name: true, level: true }, orderBy: { name: "asc" } }),
        prisma.session.findMany({ select: { id: true, name: true, isCurrent: true }, orderBy: { name: "desc" } }),
        prisma.department.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } })
      ]);
      const activeNames = new Set(["JSS1", "JSS2", "JSS3", "TC1", "TC2", "TC3"]);
      const classes = allClasses.filter(item => activeNames.has(item.name.replace(/\s+/g, "").toUpperCase()));
      return res.json({ classes, sessions, departments: departments.filter(item => SCHOOL_DEPARTMENTS.includes(item.name)) });
    } catch (error) { return apiError(res, error, "STUDENT ENROLLMENT OPTIONS ERROR"); }
  });

  app.get("/api/admin/student-continuations/options", ...continuationAdmin, async (_req, res) => {
    try {
      const [classes, sessions, departments] = await Promise.all([
        prisma.class.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } }),
        prisma.session.findMany({ select: { id: true, name: true, startDate: true, isCurrent: true }, orderBy: { name: "desc" } }),
        prisma.department.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } })
      ]);
      const jss3Ids = classes.filter(item => item.name.replace(/\s+/g, "").toUpperCase() === "JSS3").map(item => item.id);
      const enrollments = jss3Ids.length ? await prisma.enrollment.findMany({
        where: { classId: { in: jss3Ids }, status: { not: "WITHDRAWN" } },
        include: { student: { select: { id: true, studentId: true, firstName: true, middleName: true, lastName: true, status: true } }, class: { select: { id: true, name: true } }, session: { select: { id: true, name: true } } },
        orderBy: [{ createdAt: "desc" }]
      }) : [];
      const candidates = [...new Map(enrollments.filter(row => row.student.status === "ACTIVE").map(row => [row.student.id, { student: row.student, sourceEnrollmentId: row.id, sourceClass: row.class, sourceSession: row.session }])).values()];
      return res.json({ students: candidates, sessions, departments: departments.filter(item => SCHOOL_DEPARTMENTS.includes(item.name)) });
    } catch (error) { return apiError(res, error, "STUDENT CONTINUATION OPTIONS ERROR"); }
  });

  app.post("/api/admin/student-continuations", ...continuationAdmin, async (req, res) => {
    const studentId = clean(req.body?.studentId), sessionId = clean(req.body?.sessionId), departmentId = clean(req.body?.departmentId);
    const transitionDateText = req.body?.transitionDate, reason = clean(req.body?.reason);
    const parsedTransitionDate = typeof transitionDateText === "string" && /^\d{4}-\d{2}-\d{2}$/.test(transitionDateText) ? new Date(`${transitionDateText}T00:00:00.000Z`) : null;
    const transitionDate = parsedTransitionDate && Number.isFinite(parsedTransitionDate.getTime()) && parsedTransitionDate.toISOString().slice(0, 10) === transitionDateText ? parsedTransitionDate : null;
    if (!studentId || !sessionId || !departmentId || !transitionDate || reason.length < 4 || reason.length > 1000) {
      return bad(res, "Choose a JSS3 student, destination session and department; enter a valid continuation date and a reason between 4 and 1000 characters.");
    }
    try {
      const [student, classes, session, department] = await Promise.all([
        prisma.student.findUnique({ where: { id: studentId }, select: { id: true, studentId: true, status: true } }),
        prisma.class.findMany({ select: { id: true, name: true } }),
        prisma.session.findUnique({ where: { id: sessionId }, select: { id: true, name: true, startDate: true } }),
        prisma.department.findUnique({ where: { id: departmentId }, select: { id: true, name: true } })
      ]);
      if (!student || !session || !department) return res.status(404).json({ error: "Student, destination session, or department was not found." });
      if (student.status !== "ACTIVE") return res.status(409).json({ error: "Only active student profiles can be continued into TC1." });
      if (!SCHOOL_DEPARTMENTS.includes(department.name)) return bad(res, "Choose one of the approved technical departments.");
      const targetArmResolution = resolveEnrollmentDepartmentArm([department.name]);
      if (targetArmResolution.error) return res.status(409).json({ error: `TC1 arm cannot be determined safely: ${targetArmResolution.error}` });
      const jss3Ids = classes.filter(item => item.name.replace(/\s+/g, "").toUpperCase() === "JSS3").map(item => item.id);
      const tc1 = classes.find(item => item.name.replace(/\s+/g, "").toUpperCase() === "TC1");
      if (!jss3Ids.length || !tc1) return res.status(409).json({ error: "The JSS3 and TC1 classes must exist before continuation." });
      const outcome = await prisma.$transaction(async tx => {
        const lockKey = `student-continuation:${student.id}:${session.id}`;
        if (tx.$queryRaw) await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;
        const sourceRows = await tx.enrollment.findMany({ where: { studentId: student.id, classId: { in: jss3Ids }, status: { not: "WITHDRAWN" } }, include: { class: true, session: true }, orderBy: { createdAt: "desc" } });
        const source = sourceRows[0];
        if (!source) throw Object.assign(new Error("This student does not have an eligible JSS3 enrollment."), { code: "SOURCE_NOT_FOUND" });
        if (source.sessionId === session.id) throw Object.assign(new Error("The TC1 destination must be a different academic session from the JSS3 enrollment."), { code: "SAME_SESSION" });
        const continuations = await tx.studentContinuation.findMany({ where: { studentId: student.id }, include: { targetEnrollment: true } });
        const existingContinuation = continuations.find(row => row.targetEnrollment?.sessionId === session.id);
        if (existingContinuation) {
          const exactReplay = existingContinuation.departmentId === department.id
            && new Date(existingContinuation.transitionDate).toISOString().slice(0, 10) === transitionDateText
            && existingContinuation.reason === reason
            && existingContinuation.targetEnrollment?.classId === tc1.id
            && existingContinuation.targetEnrollment?.status === "ENROLLED";
          if (!exactReplay) throw Object.assign(new Error("A continuation already exists for this student and destination session with different details."), { code: "CONTINUATION_CONFLICT" });
          return { replay: true, continuation: existingContinuation, enrollment: existingContinuation.targetEnrollment };
        }
        const destinationEnrollments = await tx.enrollment.findMany({ where: { studentId: student.id, sessionId: session.id } });
        if (destinationEnrollments.length) throw Object.assign(new Error("This student already has an enrollment in the destination session."), { code: "ENROLLMENT_CONFLICT" });
        const enrollment = await tx.enrollment.create({ data: { studentId: student.id, classId: tc1.id, sessionId: session.id, status: "ENROLLED", arm: targetArmResolution.arm } });
        await tx.enrollmentArmAudit.create({ data: { enrollmentId: enrollment.id, previousArm: null, newArm: targetArmResolution.arm, actorUserId: req.user.sub, reason: `Arm derived from destination department: ${department.name}.` } });
        for (const term of ["SECOND", "THIRD"]) await saveEnrollmentDepartment(tx, { enrollmentId: enrollment.id, term, departmentId: department.id, actorUserId: req.user.sub, reason: `Department selected during JSS3 to TC1 continuation; TC1 First Term remains pending.` });
        const continuation = await tx.studentContinuation.create({ data: { studentId: student.id, sourceEnrollmentId: source.id, targetEnrollmentId: enrollment.id, departmentId: department.id, transitionDate, reason, authorizedByUserId: req.user.sub }, include: { student: { select: { studentId: true } }, sourceEnrollment: { include: { class: true, session: true } }, targetEnrollment: { include: { class: true, session: true } }, department: true, authorizedBy: { select: { id: true } } } });
        return { replay: false, continuation, enrollment };
      }, { isolationLevel: "Serializable" });
      return res.status(outcome.replay ? 200 : 201).json({ ...outcome, studentId: student.studentId, departmentPending: true });
    } catch (error) {
      if (["SOURCE_NOT_FOUND", "SAME_SESSION", "CONTINUATION_CONFLICT", "ENROLLMENT_CONFLICT"].includes(error?.code)) return res.status(409).json({ error: error.message });
      if (error?.code === "P2002" || error?.code === "P2034") return res.status(409).json({ error: "A conflicting enrollment or continuation already exists. Refresh the record before retrying." });
      return apiError(res, error, "STUDENT CONTINUATION ERROR");
    }
  });

  app.get("/api/admin/students/:id", ...viewStudents, async (req, res) => {
    try {
      const student = await prisma.student.findUnique({
        where: { id: req.params.id },
        select: {
          id: true, studentId: true, firstName: true, middleName: true, lastName: true,
          dateOfBirth: true, gender: true, email: true, phone: true, address: true,
          guardianName: true, guardianRelationship: true, guardianPhone: true,
          guardianEmail: true, guardianAddress: true,
          photoUrl: true, status: true, userId: true, createdAt: true, updatedAt: true,
          user: { select: { id: true, username: true, email: true, role: true, isActive: true, mustChangePassword: true, createdAt: true } },
          enrollments: {
            include: {
              class: { select: { id: true, name: true, level: true } },
              armAuditHistory: { orderBy: { createdAt: "desc" } },
              session: { select: { id: true, name: true, startDate: true, endDate: true, isCurrent: true } },
              departmentAssignments: { include: { department: { select: { id: true, name: true } } }, orderBy: { term: "asc" } }
            },
            orderBy: { createdAt: "desc" }
          }
        }
      });
      if (!student) return res.status(404).json({ error: "Student not found." });
      let archive = null, archiveWorkflowReady = true;
      try { const rows = await prisma.$queryRaw`SELECT "canonicalStudentId", "reason", "archivedAt", "archivedByUserId", "restoredAt", "restoredByUserId", "restoreReason" FROM "StudentArchive" WHERE "studentId" = ${student.id} LIMIT 1`; archive = rows[0] || null; }
      catch (error) { archiveWorkflowReady = false; if (error?.code === "P2021" || error?.code === "P2010") console.warn("Student archival schema is not available; archive controls are disabled until its migration is applied."); }
      const permissions = req.user.role === "ADMIN" ? ["RESULTS_REVIEW"] : await getCurrentPermissions(req.user.sub);
      const currentEnrollment = student.enrollments.find(item => item.session.isCurrent && item.status === "ENROLLED") || null;
      const academicRecords = permissions.includes("RESULTS_REVIEW")
        ? await prisma.academicRecord.findMany({
            where: { studentId: student.id },
            select: { id: true, subject: true, caScore: true, examScore: true, totalScore: true, grade: true, remark: true, createdAt: true, session: { select: { id: true, name: true } } },
            orderBy: [{ session: { name: "desc" } }, { subject: "asc" }]
          })
        : undefined;
      return res.json({
        ...student,
        hasPortalAccount: Boolean(student.userId),
        userId: undefined,
        portalAccount: student.user,
        archive,
        archiveWorkflowReady,
        currentEnrollment,
        ...(academicRecords ? { academicRecords } : {})
      });
    } catch (error) { return apiError(res, error, "ADMIN STUDENT PROFILE ERROR"); }
  });

  app.get("/api/admin/students/:id/enrollments", ...viewStudents, async (req, res) => {
    try {
      const student = await prisma.student.findUnique({ where: { id: req.params.id }, select: { id: true } });
      if (!student) return res.status(404).json({ error: "Student not found." });
      const enrollments = await prisma.enrollment.findMany({
        where: { studentId: student.id },
        include: {
          class: { select: { id: true, name: true, level: true } },
          armAuditHistory: { orderBy: { createdAt: "desc" } },
          session: { select: { id: true, name: true, startDate: true, endDate: true, isCurrent: true } },
          departmentAssignments: { include: { department: { select: { id: true, name: true } } }, orderBy: { term: "asc" } }
        },
        orderBy: { createdAt: "desc" }
      });
      return res.json(enrollments.map(item => ({ ...item, isCurrent: item.session.isCurrent && item.status === "ENROLLED" })));
    } catch (error) { return apiError(res, error, "ADMIN ENROLLMENT HISTORY ERROR"); }
  });

  app.post("/api/admin/students/:id/enrollments", ...manageStudents, async (req, res) => {
    const classId = clean(req.body.classId), sessionId = clean(req.body.sessionId), departmentId = clean(req.body.departmentId), term = clean(req.body.term) || "FIRST", arm = req.body.arm || null;
    const status = clean(req.body.status) || "ENROLLED";
    if (!classId || !sessionId) return bad(res, "Both classId and sessionId are required.");
    if (!ENROLLMENT_STATUSES.has(status)) return bad(res, "Enrollment status is invalid.");
    try {
      const [student, classRecord, session] = await Promise.all([
        prisma.student.findUnique({ where: { id: req.params.id }, select: { id: true, status: true } }),
        prisma.class.findUnique({ where: { id: classId }, select: { id: true, name: true } }),
        prisma.session.findUnique({ where: { id: sessionId }, select: { id: true } })
      ]);
      if (!student || !classRecord || !session) return res.status(404).json({ error: "Student, class, or session not found." });
      const armError = validateEnrollmentArm(classRecord.name, arm);
      if (armError) return bad(res, armError);
      if (student.status === "INACTIVE") return res.status(409).json({ error: "Inactive or archived student profiles cannot receive new enrollments." });
      const choice = await validateDepartmentChoice(prisma, { className: classRecord.name, term, departmentId });
      if (choice.error) return bad(res, choice.error);
      let enrollmentArm = null;
      if (["TC1", "TC2"].includes(technicalClassKey(classRecord.name)) && (choice.department || arm)) {
        const derived = resolveEnrollmentDepartmentArm(choice.department ? [choice.department.name] : []);
        if (derived.error) return bad(res, derived.error, 409);
        if (arm && derived.arm !== arm) return bad(res, `The selected department requires Arm ${derived.arm}.`, 409);
        enrollmentArm = derived.arm;
      }
      const enrollment = await prisma.$transaction(async tx => {
        const created = await tx.enrollment.create({ data: { studentId: student.id, classId, sessionId, status, arm: enrollmentArm }, include: { class: { select: { id: true, name: true } }, session: { select: { id: true, name: true, isCurrent: true } } } });
        if (enrollmentArm) await tx.enrollmentArmAudit.create({ data: { enrollmentId: created.id, previousArm: null, newArm: enrollmentArm, actorUserId: req.user.sub, reason: clean(req.body.reason) || "Arm derived from enrollment department." } });
        if (departmentId) await saveEnrollmentDepartment(tx, { enrollmentId: created.id, term, departmentId, actorUserId: req.user.sub, reason: clean(req.body.reason) });
        return created;
      });
      return res.status(201).json(enrollment);
    } catch (error) { if (error?.code === "DEPARTMENT_CHANGE_REASON") return bad(res, error.message); return apiError(res, error, "ADMIN ENROLLMENT CREATE ERROR"); }
  });

  app.patch("/api/admin/students/:id/enrollments/:enrollmentId/arm", ...manageStudents, async (req, res) => {
    const arm = req.body?.arm == null || req.body.arm === "" ? null : clean(req.body.arm).toUpperCase();
    const reason = clean(req.body?.reason);
    if (reason.length < 4 || reason.length > 1000) return bad(res, "Enter an arm change reason between 4 and 1000 characters.");
    try {
      const outcome = await prisma.$transaction(async tx => {
        const [student, enrollment] = await Promise.all([
          tx.student.findUnique({ where: { id: req.params.id }, select: { id: true, status: true } }),
          tx.enrollment.findUnique({ where: { id: req.params.enrollmentId }, include: { class: { select: { name: true } }, departmentAssignments: { include: { department: { select: { name: true } } } } } })
        ]);
        if (!student) return { status: 404, error: "Student not found." };
        if (!enrollment || enrollment.studentId !== student.id) return { status: 404, error: "Enrollment not found for this student." };
        if (student.status !== "ACTIVE") return { status: 409, error: "Inactive or archived enrollment history cannot be changed." };
        const validation = validateEnrollmentArm(enrollment.class.name, arm);
        if (validation) return { status: 400, error: validation };
        if (["TC1", "TC2"].includes(technicalClassKey(enrollment.class.name))) {
          const departmentArm = resolveEnrollmentDepartmentArm(enrollment.departmentAssignments || []);
          if (departmentArm.error) return { status: 409, error: `Arm assignment cannot be validated: ${departmentArm.error}` };
          if (arm !== departmentArm.arm) return { status: 409, error: `This enrollment's department requires Arm ${departmentArm.arm}.` };
        }
        if (enrollment.arm === arm) return { enrollment, unchanged: true };
        const [registration, result, submission, publication] = await Promise.all([
          tx.studentSubjectRegistration.findFirst({ where: { enrollmentId: enrollment.id }, select: { id: true } }),
          tx.studentSubjectResult.findFirst({ where: { enrollmentId: enrollment.id }, select: { id: true } }),
          tx.resultSubmission.findFirst({ where: { classId: enrollment.classId, sessionId: enrollment.sessionId }, select: { id: true } }),
          tx.classResultPublication.findFirst({ where: { classId: enrollment.classId, resultPeriod: { sessionId: enrollment.sessionId } }, select: { id: true } })
        ]);
        if (registration || result || submission || publication) return { status: 409, error: "Arm changes are locked after subject registration or result activity begins." };
        const updated = await tx.enrollment.update({ where: { id: enrollment.id }, data: { arm } });
        await tx.enrollmentArmAudit.create({ data: { enrollmentId: enrollment.id, previousArm: enrollment.arm, newArm: arm, actorUserId: req.user.sub, reason } });
        return { enrollment: updated, previousArm: enrollment.arm, reason };
      }, { isolationLevel: "Serializable" });
      if (outcome.status) return res.status(outcome.status).json({ error: outcome.error });
      return res.json(outcome);
    } catch (error) { return apiError(res, error, "ADMIN ENROLLMENT ARM UPDATE ERROR"); }
  });

  app.patch("/api/admin/students/:id/enrollments/:enrollmentId/department", ...manageStudents, async (req, res) => {
    const term = clean(req.body?.term), departmentId = clean(req.body?.departmentId), reason = clean(req.body?.reason);
    if (!ACADEMIC_TERMS.includes(term)) return bad(res, "Choose a valid academic term.");
    try {
      const [student, enrollment] = await Promise.all([
        prisma.student.findUnique({ where: { id: req.params.id }, select: { id: true, status: true } }),
        prisma.enrollment.findUnique({ where: { id: req.params.enrollmentId }, include: { class: { select: { name: true } }, departmentAssignments: { where: { term }, select: { id: true, departmentId: true } } } })
      ]);
      if (!student) return res.status(404).json({ error: "Student not found." });
      if (!enrollment || enrollment.studentId !== student.id) return res.status(404).json({ error: "Enrollment not found for this student." });
      if (student.status === "INACTIVE") return res.status(409).json({ error: "Inactive or archived student enrollment history cannot be changed." });
      const error = departmentAssignmentError({ className: enrollment.class.name, term, departmentId });
      if (error) return bad(res, error);
      if (!departmentId) {
        if (enrollment.departmentAssignments.length) return bad(res, "An assigned department cannot be cleared. Record a new authorized department assignment with a reason.");
        return res.json({ enrollmentId: enrollment.id, term, departmentId: null, departmentPending: true });
      }
      const choice = await validateDepartmentChoice(prisma, { className: enrollment.class.name, term, departmentId });
      if (choice.error) return bad(res, choice.error);
      const assignment = await prisma.$transaction(tx => saveEnrollmentDepartment(tx, { enrollmentId: enrollment.id, term, departmentId, actorUserId: req.user.sub, reason }));
      return res.json({ enrollmentId: enrollment.id, term, departmentId: assignment.departmentId, department: choice.department });
    } catch (error) {
      if (error?.code === "DEPARTMENT_CHANGE_REASON") return bad(res, error.message);
      return apiError(res, error, "ADMIN ENROLLMENT DEPARTMENT UPDATE ERROR");
    }
  });

  app.patch("/api/admin/students/:id/enrollments/:enrollmentId/status", ...manageStudents, async (req, res) => {
    const status = clean(req.body.status);
    if (!ENROLLMENT_STATUSES.has(status)) return bad(res, "Enrollment status is invalid.");
    try {
      const owner = await prisma.student.findUnique({ where: { id: req.params.id }, select: { status: true } });
      if (!owner) return res.status(404).json({ error: "Student not found." });
      if (owner.status === "INACTIVE") return res.status(409).json({ error: "Inactive or archived student enrollment history cannot be changed." });
      const current = await prisma.enrollment.findUnique({ where: { id: req.params.enrollmentId }, select: { id: true, studentId: true } });
      if (!current || current.studentId !== req.params.id) return res.status(404).json({ error: "Enrollment not found for this student." });
      const enrollment = await prisma.enrollment.update({ where: { id: current.id }, data: { status }, include: { class: { select: { id: true, name: true } }, session: { select: { id: true, name: true, isCurrent: true } } } });
      return res.json(enrollment);
    } catch (error) { return apiError(res, error, "ADMIN ENROLLMENT UPDATE ERROR"); }
  });

  app.post("/api/admin/students/:id/enrollments/transfer", ...manageStudents, async (req, res) => {
    const enrollmentId = clean(req.body.enrollmentId), classId = clean(req.body.classId), sessionId = clean(req.body.sessionId), departmentId = clean(req.body.departmentId);
    if (!enrollmentId || !classId || !sessionId) return bad(res, "enrollmentId, classId, and sessionId are required.");
    try {
      const [student, previous, classRecord, session] = await Promise.all([
        prisma.student.findUnique({ where: { id: req.params.id }, select: { id: true, status: true } }),
        prisma.enrollment.findUnique({ where: { id: enrollmentId }, include: { departmentAssignments: { include: { department: { select: { name: true } } } } } }),
        prisma.class.findUnique({ where: { id: classId }, select: { id: true, name: true } }),
        prisma.session.findUnique({ where: { id: sessionId }, select: { id: true } })
      ]);
      if (!student || !previous || previous.studentId !== req.params.id || !classRecord || !session) return res.status(404).json({ error: "Student, enrollment, class, or session not found." });
      if (student.status === "INACTIVE") return res.status(409).json({ error: "Inactive or archived student profiles cannot be transferred." });
      if (previous.status !== "ENROLLED") return bad(res, "Only an active enrollment can be transferred.");
      if (previous.sessionId === sessionId) return bad(res, "A transfer must use a different academic session.");
      let targetDepartmentName = "";
      if (departmentId) {
        const choice = await validateDepartmentChoice(prisma, { className: classRecord.name, term: "FIRST", departmentId });
        if (choice.error) return bad(res, choice.error);
        targetDepartmentName = choice.department?.name || "";
      }
      let targetArm = null;
      if (["TC1", "TC2"].includes(technicalClassKey(classRecord.name))) {
        if (!targetDepartmentName) targetDepartmentName = previous.departmentAssignments?.find(item => item.term === "FIRST")?.department?.name || "";
        const derivedArm = resolveEnrollmentDepartmentArm(targetDepartmentName ? [targetDepartmentName] : []);
        if (derivedArm.error) return bad(res, `Destination arm cannot be determined safely: ${derivedArm.error}`, 409);
        targetArm = derivedArm.arm;
      }
      const result = await prisma.$transaction(async tx => {
        const next = await tx.enrollment.create({ data: { studentId: student.id, classId, sessionId, status: "ENROLLED", arm: targetArm }, include: { class: { select: { id: true, name: true } }, session: { select: { id: true, name: true, isCurrent: true } } } });
        if (targetArm) await tx.enrollmentArmAudit.create({ data: { enrollmentId: next.id, previousArm: null, newArm: targetArm, actorUserId: req.user.sub, reason: `Arm derived from destination department: ${targetDepartmentName}.` } });
        if (isTechnicalClass(classRecord.name)) {
          const sourceAssignments = previous.departmentAssignments || [];
          for (const term of ACADEMIC_TERMS) {
            const sourceDepartmentId = sourceAssignments.find(assignment => assignment.term === term)?.departmentId;
            const selectedDepartmentId = departmentId || sourceDepartmentId || "";
            const assignmentError = departmentAssignmentError({ className: classRecord.name, term, departmentId: selectedDepartmentId });
            if (assignmentError) throw Object.assign(new Error(assignmentError), { code: "DEPARTMENT_REQUIRED" });
            if (selectedDepartmentId) await saveEnrollmentDepartment(tx, { enrollmentId: next.id, term, departmentId: selectedDepartmentId, actorUserId: req.user.sub, reason: clean(req.body.reason) || "Department carried forward during enrollment transfer." });
          }
        } else if (departmentId) throw Object.assign(new Error("Departments can only be assigned to TC enrollments."), { code: "DEPARTMENT_INVALID" });
        const prior = await tx.enrollment.update({ where: { id: previous.id }, data: { status: "WITHDRAWN" } });
        return { previous: prior, current: next };
      });
      return res.status(201).json(result);
    } catch (error) {
      if (["DEPARTMENT_REQUIRED", "DEPARTMENT_INVALID", "DEPARTMENT_CHANGE_REASON"].includes(error?.code)) return bad(res, error.message);
      return apiError(res, error, "ADMIN ENROLLMENT TRANSFER ERROR");
    }
  });

  app.get("/api/admin/sessions/:id", ...viewAcademics, async (req, res) => {
    try {
      const session = await prisma.session.findUnique({ where: { id: req.params.id }, include: { _count: { select: { enrollments: true, academicRecords: true } } } });
      return session ? res.json(session) : res.status(404).json({ error: "Session not found." });
    } catch (error) { return apiError(res, error, "ADMIN SESSION DETAIL ERROR"); }
  });

  async function validateSession(data, omitId = null) {
    const name = clean(data.name);
    if (!name || name.length > 80) return { error: "Session name is required and must be at most 80 characters." };
    const startDate = dateValue(data.startDate), endDate = dateValue(data.endDate);
    if (startDate === undefined || endDate === undefined) return { error: "Session dates must be valid dates." };
    if ((startDate && !endDate) || (!startDate && endDate)) return { error: "Provide both session dates or leave both empty." };
    if (startDate && endDate && endDate < startDate) return { error: "Session end date cannot be earlier than its start date." };
    if (startDate && endDate) {
      const sessions = await prisma.session.findMany({ where: omitId ? { id: { not: omitId }, startDate: { not: null }, endDate: { not: null } } : { startDate: { not: null }, endDate: { not: null } }, select: { id: true, name: true, startDate: true, endDate: true } });
      const overlapping = sessions.find(item => startDate <= item.endDate && item.startDate <= endDate);
      if (overlapping) return { error: `Session dates overlap with ${overlapping.name}.`, conflict: true };
    }
    return { value: { name, startDate, endDate } };
  }

  async function saveSession(req, res, update) {
    try {
      const validated = await validateSession(req.body, update ? req.params.id : null);
      if (validated.error) return res.status(validated.conflict ? 409 : 400).json({ error: validated.error });
      const data = { ...validated.value, isCurrent: req.body.isCurrent === true || req.body.isCurrent === "true" };
      if (update) {
        const existing = await prisma.session.findUnique({ where: { id: req.params.id }, select: { id: true } });
        if (!existing) return res.status(404).json({ error: "Session not found." });
      }
      const saved = await prisma.$transaction(async tx => {
        if (data.isCurrent) await tx.session.updateMany({ where: { isCurrent: true, ...(update ? { id: { not: req.params.id } } : {}) }, data: { isCurrent: false } });
        if (update) return tx.session.update({ where: { id: req.params.id }, data });
        const created = await tx.session.create({ data });
        await ensureTc1FirstTermCurriculum(tx, created.id);
        return created;
      }, { isolationLevel: "Serializable" });
      return res.status(update ? 200 : 201).json(saved);
    } catch (error) {
      if (error?.code === "TC1_CURRICULUM_INVALID") return res.status(409).json({ error: error.message, code: error.code, missingSubjects: error.missingSubjects || [], ambiguousSubjects: error.ambiguousSubjects || [] });
      return apiError(res, error, "ADMIN SESSION SAVE ERROR");
    }
  }
  app.post("/api/admin/sessions", ...manageAcademics, (req, res) => saveSession(req, res, false));
  app.put("/api/admin/sessions/:id", ...manageAcademics, (req, res) => saveSession(req, res, true));
  app.patch("/api/admin/sessions/:id/current", ...manageAcademics, async (req, res) => {
    try {
      const exists = await prisma.session.findUnique({ where: { id: req.params.id }, select: { id: true } });
      if (!exists) return res.status(404).json({ error: "Session not found." });
      const session = await prisma.$transaction(async tx => {
        await tx.session.updateMany({ where: { isCurrent: true, id: { not: req.params.id } }, data: { isCurrent: false } });
        return tx.session.update({ where: { id: req.params.id }, data: { isCurrent: true } });
      }, { isolationLevel: "Serializable" });
      return res.json(session);
    } catch (error) { return apiError(res, error, "SET CURRENT SESSION ERROR"); }
  });
  app.delete("/api/admin/sessions/:id", ...manageAcademics, async (req, res) => {
    try {
      const session = await prisma.session.findUnique({ where: { id: req.params.id }, select: { id: true, isCurrent: true, _count: { select: { enrollments: true, academicRecords: true } } } });
      if (!session) return res.status(404).json({ error: "Session not found." });
      if (session.isCurrent) return res.status(409).json({ error: "The current session cannot be deleted." });
      if (session._count.enrollments || session._count.academicRecords) return res.status(409).json({ error: "This session has enrollment or academic-record history and cannot be deleted." });
      await prisma.session.delete({ where: { id: session.id } });
      return res.json({ ok: true });
    } catch (error) { return apiError(res, error, "ADMIN SESSION DELETE ERROR"); }
  });
}
