import { currentSchoolSettings } from "./central-settings.js";
import ExcelJS from "exceljs";
import multer from "multer";
import jwt from "jsonwebtoken";
import { inflateRawSync } from "node:zlib";
import { createHash } from "node:crypto";
import { isTc1Class, TC1_FIRST_TERM_SUBJECTS } from "./technical-curriculum.js";
import { ensureTc1FirstTermCurriculum, filterNotOfferedTc1FirstTermRequirements, getNotOfferedTc1SubjectIds } from "./tc1-first-term-curriculum.js";
import { registerTc1CurriculumAvailabilityRoutes } from "./tc1-curriculum-availability-routes.js";
import { loadTermClassResults } from "./term-class-ranking.js";
import { sortStudentsByName } from "./student-name-order.js";
import { validateEnrollmentArm } from "./technical-college-arms.js";

const TERMS = new Set(["FIRST", "SECOND", "THIRD"]);
const ATTENDANCE = new Set(["PRESENT", "ABSENT"]);
const ACTIVE_ENROLLMENT = { not: "WITHDRAWN" };

const bad = (res, message, status = 400) => res.status(status).json({ error: message });
const clean = value => typeof value === "string" ? value.trim() : "";
const idValue = value => typeof value === "string" && value.trim() ? value.trim() : null;
const statusCode = error => error?.code === "P2002" || error?.code === "P2034" ? 409 : error?.code === "P2003" ? 400 : error?.code === "P2025" ? 404 : 500;
const serializable = (prisma, work) => prisma.$transaction(work, { isolationLevel: "Serializable" });
const marksheetUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1 } }).single("workbook");
const MARKSHEET_VERSION = "SJSTCM-MARKSHEET-1";
const MARKSHEET_TOKEN_ISSUER = "sjstcm-results";
const MARKSHEET_TOKEN_AUDIENCE = "marksheet-import-confirmation";
const MARKSHEET_TOKEN_TTL_SECONDS = 20 * 60;
const MARKSHEET_LIMITS = Object.freeze({ worksheets: 3, students: 1000, subjects: 60, rows: 1004, columns: 423, cells: 500000, archiveEntries: 128, totalUncompressedBytes: 64 * 1024 * 1024, entryUncompressedBytes: 32 * 1024 * 1024, compressionRatio: 200, processingMs: 8000 });

class MarksheetValidationError extends Error {}

function checkProcessingTime(startedAt) {
  if (Date.now() - startedAt > MARKSHEET_LIMITS.processingMs) throw new MarksheetValidationError("Workbook is too complex to process safely. Simplify it and upload again.");
}

function inspectXlsxArchive(buffer, startedAt) {
  const minEocd = Math.max(0, buffer.length - 22 - 0xffff), eocdSignature = 0x06054b50;
  let eocd = -1;
  for (let offset = buffer.length - 22; offset >= minEocd; offset--) if (buffer.readUInt32LE(offset) === eocdSignature) { eocd = offset; break; }
  if (eocd < 0 || eocd + 22 > buffer.length) throw new MarksheetValidationError("The uploaded .xlsx workbook is invalid or corrupted.");
  const disk = buffer.readUInt16LE(eocd + 4), centralDisk = buffer.readUInt16LE(eocd + 6), diskEntries = buffer.readUInt16LE(eocd + 8), entries = buffer.readUInt16LE(eocd + 10), centralSize = buffer.readUInt32LE(eocd + 12), centralOffset = buffer.readUInt32LE(eocd + 16), commentLength = buffer.readUInt16LE(eocd + 20);
  if (disk || centralDisk || diskEntries !== entries || entries < 1 || entries > MARKSHEET_LIMITS.archiveEntries || entries === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff || eocd + 22 + commentLength !== buffer.length || centralOffset + centralSize !== eocd) throw new MarksheetValidationError("The workbook archive is unsupported or contains too many files.");
  let offset = centralOffset, uncompressedTotal = 0, totalCells = 0;
  const names = new Set(), localOffsets = new Set();
  for (let index = 0; index < entries; index++) {
    if (offset + 46 > eocd || buffer.readUInt32LE(offset) !== 0x02014b50) throw new MarksheetValidationError("The workbook archive is invalid or corrupted.");
    const flags = buffer.readUInt16LE(offset + 8), method = buffer.readUInt16LE(offset + 10), compressedSize = buffer.readUInt32LE(offset + 20), uncompressedSize = buffer.readUInt32LE(offset + 24), nameLength = buffer.readUInt16LE(offset + 28), extraLength = buffer.readUInt16LE(offset + 30), entryCommentLength = buffer.readUInt16LE(offset + 32), localOffset = buffer.readUInt32LE(offset + 42);
    const next = offset + 46 + nameLength + extraLength + entryCommentLength;
    if (next > eocd || !nameLength || compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff || (flags & 1) || ![0, 8].includes(method)) throw new MarksheetValidationError("The workbook archive uses unsupported or unsafe file entries.");
    const name = buffer.toString("utf8", offset + 46, offset + 46 + nameLength);
    if (names.has(name) || localOffsets.has(localOffset) || name.startsWith("/") || name.includes("\\") || name.split("/").includes("..") || /vbaProject|\.bin$/i.test(name)) throw new MarksheetValidationError("The workbook contains duplicate or unsupported files.");
    names.add(name);
    localOffsets.add(localOffset);
    if (uncompressedSize > MARKSHEET_LIMITS.entryUncompressedBytes) throw new MarksheetValidationError("A workbook component is too large to process safely.");
    uncompressedTotal += uncompressedSize;
    if (uncompressedTotal > MARKSHEET_LIMITS.totalUncompressedBytes || uncompressedSize > Math.max(1024 * 1024, compressedSize * MARKSHEET_LIMITS.compressionRatio)) throw new MarksheetValidationError("The workbook expands beyond safe processing limits.");
    if (localOffset + 30 > centralOffset || buffer.readUInt32LE(localOffset) !== 0x04034b50) throw new MarksheetValidationError("The workbook archive is invalid or corrupted.");
    const localNameLength = buffer.readUInt16LE(localOffset + 26), localExtraLength = buffer.readUInt16LE(localOffset + 28), dataStart = localOffset + 30 + localNameLength + localExtraLength, dataEnd = dataStart + compressedSize;
    const localFlags = buffer.readUInt16LE(localOffset + 6), localMethod = buffer.readUInt16LE(localOffset + 8), localName = buffer.toString("utf8", localOffset + 30, localOffset + 30 + localNameLength);
    if (localFlags !== flags || localMethod !== method || localName !== name) throw new MarksheetValidationError("The workbook archive contains inconsistent file records.");
    if (dataEnd > centralOffset || dataStart < localOffset) throw new MarksheetValidationError("The workbook archive is invalid or corrupted.");
    let entryData;
    try {
      const compressed = buffer.subarray(dataStart, dataEnd);
      entryData = method === 0 ? Buffer.from(compressed) : inflateRawSync(compressed, { maxOutputLength: MARKSHEET_LIMITS.entryUncompressedBytes });
    } catch { throw new MarksheetValidationError("A workbook component is malformed or exceeds safe processing limits."); }
    if (entryData.length !== uncompressedSize) throw new MarksheetValidationError("The workbook archive is malformed or corrupted.");
    if (/^xl\/worksheets\/[^/]+\.xml$/i.test(name)) {
      const text = entryData.toString("utf8"), dimension = text.match(/<dimension\b[^>]*\bref="([A-Z]{1,3}\d+):([A-Z]{1,3}\d+)"/i);
      if (dimension) {
        const end = dimension[2].match(/^([A-Z]+)(\d+)$/i);
        if (end && (columnNumber(end[1]) > MARKSHEET_LIMITS.columns || Number(end[2]) > MARKSHEET_LIMITS.rows)) throw new MarksheetValidationError("The workbook has too many rows or columns.");
      }
      const cells = /<c\b[^>]*\br="([A-Z]{1,3})(\d+)"/gi;
      let match;
      while ((match = cells.exec(text))) {
        totalCells++;
        if (totalCells > MARKSHEET_LIMITS.cells || columnNumber(match[1]) > MARKSHEET_LIMITS.columns || Number(match[2]) > MARKSHEET_LIMITS.rows) throw new MarksheetValidationError("The workbook has too many populated cells, rows or columns.");
      }
      checkProcessingTime(startedAt);
    }
    offset = next;
    checkProcessingTime(startedAt);
  }
  if (offset !== eocd) throw new MarksheetValidationError("The workbook archive is invalid or corrupted.");
  checkProcessingTime(startedAt);
}

function columnNumber(letters) {
  let number = 0;
  for (const char of letters.toUpperCase()) number = number * 26 + char.charCodeAt(0) - 64;
  return number;
}

function issueMarksheetToken(claims) {
  if (!process.env.JWT_SECRET) throw new Error("Missing signing configuration");
  return jwt.sign({ purpose: "marksheet-confirmation", ...claims }, process.env.JWT_SECRET, { algorithm: "HS256", issuer: MARKSHEET_TOKEN_ISSUER, audience: MARKSHEET_TOKEN_AUDIENCE, expiresIn: MARKSHEET_TOKEN_TTL_SECONDS });
}

function readMarksheetToken(token, actorId) {
  if (!process.env.JWT_SECRET || typeof token !== "string" || token.length > 4096) return null;
  try {
    const claims = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"], issuer: MARKSHEET_TOKEN_ISSUER, audience: MARKSHEET_TOKEN_AUDIENCE });
    if (claims.purpose !== "marksheet-confirmation" || claims.actorId !== actorId || !/^[a-f\d]{64}$/.test(claims.hash || "") || !idValue(claims.classId) || !idValue(claims.sessionId) || !idValue(claims.periodId) || !TERMS.has(claims.term)) return null;
    return claims;
  } catch { return null; }
}

function marksheetValue(cell) {
  const value = cell?.value;
  if (value && typeof value === "object" && !(value instanceof Date)) return value.text ?? value.result ?? "";
  return value ?? "";
}

function safeWorksheetName(value) {
  const cleaned = String(value || "Subject").replace(/[\\/*?:\[\]\u0000-\u001f]/g, " ").trim().replace(/^'+|'+$/g, "").slice(0, 31) || "Subject";
  return ["Instructions", "_Metadata"].includes(cleaned) ? `${cleaned.slice(0, 22)} Subject` : cleaned;
}

function filenamePart(value) {
  return String(value || "").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").replace(/\s+/g, "_").replace(/[. ]+$/g, "").replace(/_+/g, "_").trim() || "Unknown";
}

function termFilename(term) {
  return ({ FIRST: "First_Term", SECOND: "Second_Term", THIRD: "Third_Term" })[term] || filenamePart(term);
}

async function marksheetRoster(prisma, { classId, sessionId, term, arm = null }) {
  const [classRow, session, period, enrollments, registrations, requirements] = await Promise.all([
    prisma.class.findUnique({ where: { id: classId } }),
    prisma.session.findUnique({ where: { id: sessionId } }),
    prisma.resultPeriod.findFirst({ where: { sessionId, term } }),
    prisma.enrollment.findMany({ where: { classId, sessionId, status: ACTIVE_ENROLLMENT, ...(arm ? { arm } : {}) }, include: { student: true, departmentAssignments: { where: { term }, include: { department: true } } }, orderBy: [{ student: { lastName: "asc" } }, { student: { firstName: "asc" } }, { student: { middleName: "asc" } }] }),
    prisma.studentSubjectRegistration.findMany({ where: { classId, sessionId, term, status: "REGISTERED" }, include: { subject: true } }),
    prisma.classSubjectRequirement.findMany({ where: { classId, sessionId, OR: [{ term: null }, { term }] }, include: { subject: true } })
  ]);
  if (!classRow || !session || !period || validateEnrollmentArm(classRow.name, arm)) return null;
  const notOfferedSubjectIds = await getNotOfferedTc1SubjectIds(prisma, { classId, className: classRow.name, sessionId, term, subjectIds: requirements.map(row => row.subjectId) });
  const effectiveRequirements = filterNotOfferedTc1FirstTermRequirements(requirements, { className: classRow.name, term, notOfferedSubjectIds });
  const activeEnrollments = enrollments.filter(row => row.student?.status !== "INACTIVE");
  const enrolledIds = new Set(activeEnrollments.map(row => row.id));
  const validRegistrations = registrations.filter(row => enrolledIds.has(row.enrollmentId) && !notOfferedSubjectIds.has(row.subjectId));
  const registrationKey = new Set(validRegistrations.map(row => `${row.enrollmentId}:${row.subjectId}`));
  const applicableRequirements = effectiveRequirements.filter(requirement => activeEnrollments.some(enrollment => {
    const departmentId = enrollment.departmentAssignments?.find(assignment => assignment.term === term)?.departmentId || null;
    return requirement.departmentId == null || requirement.departmentId === departmentId;
  }));
  // Older classes have curriculum requirements but no persisted per-student registration rows.
  // Use only configured curriculum as a read-only compatibility source; never create registrations.
  if (validRegistrations.length === 0) {
    for (const enrollment of activeEnrollments) {
      const departmentId = enrollment.departmentAssignments?.find(assignment => assignment.term === term)?.departmentId || null;
      for (const requirement of effectiveRequirements) {
        if (requirement.departmentId == null || requirement.departmentId === departmentId) registrationKey.add(`${enrollment.id}:${requirement.subjectId}`);
      }
    }
  }
  const subjectById = new Map(validRegistrations.map(row => [row.subjectId, row.subject]));
  for (const requirement of applicableRequirements) if (!validRegistrations.length) subjectById.set(requirement.subjectId, requirement.subject);
  const subjects = [...subjectById.values()].sort((a, b) => a.name.localeCompare(b.name));
  const departmentIds = [...new Set([
    ...validRegistrations.map(row => row.departmentId).filter(Boolean),
    ...activeEnrollments.flatMap(enrollment => enrollment.departmentAssignments?.filter(assignment => assignment.term === term).map(assignment => assignment.departmentId) || [])
  ])];
  const departments = departmentIds.length ? await prisma.department.findMany({ where: { id: { in: departmentIds } } }) : [];
  const departmentById = new Map(departments.map(row => [row.id, row.name]));
  return { classRow, classLabel: `${classRow.name}${arm ? ` · Arm ${arm}` : ""}`, arm, session, period, enrollments: sortStudentsByName(activeEnrollments), subjects, departmentById, registrationKey, persistedRegistrationKey: new Set(validRegistrations.map(row => `${row.enrollmentId}:${row.subjectId}`)), registrations: validRegistrations, notOfferedSubjectIds };
}

async function parseMarksheet(prisma, req, buffer, startedAt = Date.now()) {
  inspectXlsxArchive(buffer, startedAt);
  const hash = createHash("sha256").update(buffer).digest("hex");
  if (await prisma.marksheetImport.findUnique({ where: { fileHash: hash } })) throw Object.assign(new MarksheetValidationError("This workbook has already been imported."), { status: 409 });
  const workbook = new ExcelJS.Workbook();
  try { await workbook.xlsx.load(buffer); } catch { throw new MarksheetValidationError("The uploaded .xlsx workbook is invalid or corrupted."); }
  checkProcessingTime(startedAt);
  if (workbook.worksheets.length !== MARKSHEET_LIMITS.worksheets || !["Instructions", "_Metadata"].every(name => workbook.getWorksheet(name))) throw new MarksheetValidationError("Workbook must contain exactly the Instructions, marks-entry and metadata worksheets.");
  const metadataSheet = workbook.getWorksheet("_Metadata");
  const meta = new Map(metadataSheet.getSheetValues().filter(Boolean).map(row => [row[1], row[2]]));
  if (meta.get("version") !== MARKSHEET_VERSION) throw new MarksheetValidationError("Workbook version is invalid.");
  const classId = meta.get("classId"), sessionId = meta.get("sessionId"), term = meta.get("term"), periodId = meta.get("periodId"), arm = meta.get("arm") || null;
  const subjectId = idValue(meta.get("subjectId")), subjectSpecific = Boolean(subjectId), sheetName = String(meta.get("worksheetName") || "Marks Entry");
  const sheet = workbook.getWorksheet(sheetName);
  if (!sheet || (!subjectSpecific && sheetName !== "Marks Entry")) throw new MarksheetValidationError("Marks-entry worksheet name does not match its metadata.");
  if (sheet.rowCount > MARKSHEET_LIMITS.rows || sheet.columnCount > MARKSHEET_LIMITS.columns || metadataSheet.rowCount > 16 || metadataSheet.columnCount > 3) throw new MarksheetValidationError("The workbook has too many rows or columns.");
  if (![classId, sessionId, periodId].every(idValue) || !TERMS.has(term)) throw new MarksheetValidationError("Workbook class, session, term or period metadata is invalid.");
  const roster = await marksheetRoster(prisma, { classId, sessionId, term, arm });
  if (!roster || roster.period.id !== periodId) throw Object.assign(new MarksheetValidationError("Workbook does not match the current class, session and term."), { status: 409 });
  if (roster.enrollments.length > MARKSHEET_LIMITS.students || roster.subjects.length > MARKSHEET_LIMITS.subjects || roster.enrollments.length * roster.subjects.length * 7 > MARKSHEET_LIMITS.cells) throw new MarksheetValidationError("This class roster exceeds the safe marksheet size limits.");
  if (marksheetValue(sheet.getCell("A1")) !== "Class" || marksheetValue(sheet.getCell("B1")) !== roster.classLabel || marksheetValue(sheet.getCell("C1")) !== "Session" || marksheetValue(sheet.getCell("D1")) !== roster.session.name || marksheetValue(sheet.getCell("E1")) !== "Term" || marksheetValue(sheet.getCell("F1")) !== term) throw Object.assign(new MarksheetValidationError("Visible class, session or term details were changed."), { status: 409 });
  const publication = await prisma.classResultPublication.findFirst({ where: { resultPeriodId: periodId, classId } });
  if (publication) throw Object.assign(new MarksheetValidationError("This class term is already published."), { status: 409 });
  let allowedSubjectIds = new Set(roster.subjects.map(subject => subject.id));
  if (req.user.role !== "ADMIN") {
    const profile = await prisma.staffProfile.findUnique({ where: { userId: req.user.sub }, select: { id: true, employmentStatus: true } });
    const assignments = profile?.employmentStatus === "CURRENT" ? await prisma.teachingAssignment.findMany({ where: { staffProfileId: profile.id, classId, sessionId, isPrimary: true }, select: { subjectId: true } }) : [];
    allowedSubjectIds = new Set(assignments.map(row => row.subjectId));
  }
  let columns;
  try { columns = JSON.parse(meta.get("columns") || "null"); } catch { throw new MarksheetValidationError("Workbook subject metadata is invalid."); }
  if (subjectSpecific && !roster.subjects.some(subject => subject.id === subjectId && allowedSubjectIds.has(subject.id))) throw Object.assign(new MarksheetValidationError("Selected subject is not registered for this class, term, or authorised user."), { status: 403 });
  const expectedSubjects = roster.subjects.filter(subject => allowedSubjectIds.has(subject.id) && (!subjectSpecific || subject.id === subjectId));
  const firstScoreColumn = subjectSpecific ? 5 : 4;
  if (!Array.isArray(columns) || columns.length < 1 || columns.length > MARKSHEET_LIMITS.subjects || columns.length !== expectedSubjects.length || columns.some((col, index) => col.subjectId !== expectedSubjects[index].id || col.firstCol !== firstScoreColumn + index * 7 || marksheetValue(sheet.getRow(3).getCell(col.firstCol)) !== `${expectedSubjects[index].name} \u00b7 ${expectedSubjects[index].code || expectedSubjects[index].id}`)) throw Object.assign(new MarksheetValidationError("Workbook includes altered, unregistered or unauthorised subject identifiers."), { status: 403 });
  const expectedHeader = subjectSpecific ? ["Serial No.", "Student ID", "Official Student Name", "Department"] : ["Student ID", "Official Student Name", "Department"];
  if (expectedHeader.some((value, index) => marksheetValue(sheet.getRow(2).getCell(index + 1)) !== value)) throw new MarksheetValidationError("Student identity columns were changed.");
  const idColumn = subjectSpecific ? 2 : 1, nameColumn = subjectSpecific ? 3 : 2;
  const eligibleEnrollments = subjectSpecific ? roster.enrollments.filter(enrollment => roster.persistedRegistrationKey.has(`${enrollment.id}:${subjectId}`)) : roster.enrollments;
  const enrollmentByStudentId = new Map(eligibleEnrollments.map(row => [row.student.studentId, row]));
  const existingResults = subjectSpecific ? await prisma.studentSubjectResult.findMany({ where: { resultPeriodId: periodId, classId, subjectId } }) : [];
  const existingByEnrollment = new Map(existingResults.map(row => [row.enrollmentId, row]));
  const seen = new Set(), accepted = [], rejected = [], warnings = [];
  for (let rowNo = 5; rowNo <= sheet.rowCount; rowNo++) {
    if (rowNo % 100 === 0) checkProcessingTime(startedAt);
    const row = sheet.getRow(rowNo), id = String(marksheetValue(row.getCell(idColumn))).trim();
    if (!id && !String(marksheetValue(row.getCell(nameColumn))).trim()) continue;
    const reasons = [];
    if (!id) reasons.push("Missing permanent Student ID.");
    if (seen.has(id)) reasons.push("Duplicate Student ID.");
    seen.add(id);
    const enrollment = enrollmentByStudentId.get(id);
    if (!enrollment) reasons.push("Student ID is unknown or not enrolled in this class and session.");
    const officialName = enrollment ? [enrollment.student.firstName, enrollment.student.middleName, enrollment.student.lastName].filter(Boolean).join(" ") : "";
    const uploadedName = String(marksheetValue(row.getCell(nameColumn))).trim();
    if (!subjectSpecific && enrollment && uploadedName !== officialName) reasons.push("Student name does not match the official record.");
    const scores = [], scoreUpdates = [];
    for (const { subjectId, firstCol } of columns) {
      const registered = enrollment && (subjectSpecific ? roster.persistedRegistrationKey.has(`${enrollment.id}:${subjectId}`) : roster.registrationKey.has(`${enrollment.id}:${subjectId}`));
      const cells = Array.from({ length: 7 }, (_, offset) => marksheetValue(row.getCell(firstCol + offset)));
      if (!registered) {
        if (cells.some(value => String(value).trim().toUpperCase() !== "N/A")) reasons.push(`Subject ${subjectId} is not registered; its cells must remain N/A.`);
        continue;
      }
      const scoreCells = [0, 1, 2, 3, 5].map(offset => row.getCell(firstCol + offset));
      if (scoreCells.some(cell => cell.value && typeof cell.value === "object" && Object.hasOwn(cell.value, "formula"))) reasons.push(`Subject ${subjectId} score inputs must be numeric values, not formulas.`);
      const parsed = cells.slice(0, 4).concat(cells[5]).map(value => value === "" || value == null ? null : Number(value));
      if (subjectSpecific) {
        const updates = {};
        for (const [index, key] of ["ca1Score", "ca2Score", "ca3Score", "ca4Score", "examScore"].entries()) {
          const value = parsed[index], maximum = index === 4 ? 60 : 10;
          if (value == null) continue;
          if (!Number.isInteger(value) || value < 0 || value > maximum) reasons.push(`${key} must be a whole number from 0 to ${maximum}.`);
          else updates[key] = value;
        }
        scoreUpdates.push({ subjectId, updates });
      } else if (parsed.some(value => value == null || !Number.isInteger(value))) reasons.push(`Subject ${subjectId} has missing or non-integer required scores.`);
      else if (parsed.slice(0, 4).some(value => value < 0 || value > 10) || parsed[4] < 0 || parsed[4] > 60) reasons.push(`Subject ${subjectId} has scores outside CA 0â€“10 or Exam 0â€“60 limits.`);
      else scores.push({ subjectId, ca1Score: parsed[0], ca2Score: parsed[1], ca3Score: parsed[2], ca4Score: parsed[3], examScore: parsed[4] });
    }
    if (enrollment && !subjectSpecific) for (const subjectId of allowedSubjectIds) if (roster.registrationKey.has(`${enrollment.id}:${subjectId}`) && !columns.some(col => col.subjectId === subjectId)) reasons.push(`Registered subject ${subjectId} is missing from the workbook.`);
    if (reasons.length) rejected.push({ row: rowNo, studentId: id, reasons });
    else {
      let importStatus = "updated";
      if (subjectSpecific) {
        const update = scoreUpdates[0]?.updates || {}, existing = existingByEnrollment.get(enrollment.id);
        const changed = Object.entries(update).some(([key, value]) => existing?.[key] !== value);
        importStatus = changed ? "updated" : "unchanged";
      }
      accepted.push({ row: rowNo, enrollmentId: enrollment.id, studentId: id, officialName, scores, scoreUpdates, importStatus });
      warnings.push(...scores.filter(score => score.examScore === 0).map(score => ({ row: rowNo, studentId: id, subjectId: score.subjectId, reason: "Exam score is zero; confirm this is intentional." })));
    }
  }
  for (const id of enrollmentByStudentId.keys()) if (!seen.has(id)) rejected.push({ row: null, studentId: id, reasons: ["Student is missing from the workbook."] });
  checkProcessingTime(startedAt);
  const subjectName = subjectSpecific ? roster.subjects.find(subject => subject.id === subjectId)?.name || null : null;
  const resultState = existingResults.map(row => ({ enrollmentId: row.enrollmentId, submissionId: row.submissionId, attendance: row.attendance, ca1Score: row.ca1Score, ca2Score: row.ca2Score, ca3Score: row.ca3Score, ca4Score: row.ca4Score, caScore: row.caScore, examScore: row.examScore, totalScore: row.totalScore })).sort((a, b) => String(a.enrollmentId).localeCompare(String(b.enrollmentId)));
  const stateHash = createHash("sha256").update(JSON.stringify(resultState)).digest("hex");
  return { hash, stateHash, classId, sessionId, term, periodId, arm, subjectId, subjectSpecific, subjectName, roster, accepted, rejected, warnings, allowedSubjectIds: [...allowedSubjectIds] };
}

function addMarksheetsRoutes(app, prisma, auth, allow, requirePermission) {
  const access = [auth, allow("ADMIN", "STAFF"), requirePermission("RESULTS_ENTRY")];
  app.get("/api/teacher/results/marksheet", ...access, async (req, res) => {
    const { classId, sessionId, term } = req.query;
    const arm = clean(req.query.arm).toUpperCase() || null;
    const requestedSubjectId = idValue(req.query.subjectId);
    if (![classId, sessionId].every(idValue) || !TERMS.has(term)) return bad(res, "Choose a class, academic session, and valid term.");
    try {
      const roster = await marksheetRoster(prisma, { classId, sessionId, term, arm });
      if (!roster) return bad(res, "Class, session, or result period not found.", 404);
      if (roster.enrollments.length > MARKSHEET_LIMITS.students || roster.subjects.length > MARKSHEET_LIMITS.subjects || roster.enrollments.length * roster.subjects.length * 7 > MARKSHEET_LIMITS.cells) return bad(res, "This class roster exceeds the safe marksheet size limits.", 413);
      const publication = await prisma.classResultPublication.findFirst({ where: { resultPeriodId: roster.period.id, classId } });
      if (publication) return bad(res, "This class term is already published.", 409);
      let allowedSubjects = new Set(roster.subjects.map(subject => subject.id));
      if (req.user.role !== "ADMIN") {
        const profile = await prisma.staffProfile.findUnique({ where: { userId: req.user.sub }, select: { id: true, employmentStatus: true } });
        if (!profile || profile.employmentStatus !== "CURRENT") return bad(res, "A current staff profile is required.", 403);
        const assignments = await prisma.teachingAssignment.findMany({ where: { staffProfileId: profile.id, classId, sessionId, isPrimary: true }, select: { subjectId: true } });
        allowedSubjects = new Set(assignments.map(row => row.subjectId));
        if (!allowedSubjects.size) return bad(res, "No authorised result-entry subjects are assigned for this class.", 403);
      }
      const subjects = roster.subjects.filter(subject => allowedSubjects.has(subject.id));
      if (!subjects.length) return bad(res, "No registered subjects are available for this selection.", 409);
      const selectedSubject = requestedSubjectId ? subjects.find(subject => subject.id === requestedSubjectId) : null;
      if (requestedSubjectId && !selectedSubject) return bad(res, "Selected subject is not registered for this class, term, or authorised user.", 403);
      if (selectedSubject && !roster.persistedRegistrationKey.size) return bad(res, "Subject marksheets require persisted student-subject registrations.", 409);
      const exportEnrollments = selectedSubject ? roster.enrollments.filter(enrollment => roster.persistedRegistrationKey.has(`${enrollment.id}:${selectedSubject.id}`)) : roster.enrollments;
      if (selectedSubject && !exportEnrollments.length) return bad(res, "No students are registered for this subject in the selected class and term.", 409);
      if (selectedSubject && await prisma.resultSubjectExemption.findFirst({ where: { resultPeriodId: roster.period.id, requirement: { classId, subjectId: selectedSubject.id } } })) return bad(res, "This subject is marked Not Taught for the selected class and term.", 409);
      const exportSubjects = selectedSubject ? [selectedSubject] : subjects;
      const existingSubjectResults = selectedSubject ? await prisma.studentSubjectResult.findMany({ where: { resultPeriodId: roster.period.id, classId, subjectId: selectedSubject.id } }) : [];
      const resultByEnrollment = new Map(existingSubjectResults.map(row => [row.enrollmentId, row]));
      const worksheetName = selectedSubject ? safeWorksheetName(selectedSubject.name) : "Marks Entry";
      const workbook = new ExcelJS.Workbook();
      workbook.creator = "SJSTCM Results System";
      workbook.created = new Date();
      const instructions = workbook.addWorksheet("Instructions");
      instructions.addRows([[selectedSubject ? `SJSTCM ${selectedSubject.name} MARKSHEET` : "SJSTCM CLASS MARKSHEET"], ["Workbook version", MARKSHEET_VERSION], ["Class", roster.classRow.name], ["Class ID", classId], ["Academic session", roster.session.name], ["Session ID", sessionId], ["Term", term], ["Result period ID", roster.period.id], ...(selectedSubject ? [["Subject", selectedSubject.name], ["Subject ID", selectedSubject.id]] : []), [], ["How to complete"], [selectedSubject ? "Enter or update any CA or Exam score cells. Leave an existing score unchanged by leaving its cell as exported; blank cells preserve stored scores." : "Enter whole-number CA1, CA2, CA3, CA4 and Exam scores for every registered subject."], ["CA1–CA4 are each out of 10; CA Total is out of 40; Exam is out of 60; Total is out of 100."], ["Permanent Student IDs are the import identifiers. Do not change IDs, subject identifiers, or workbook metadata."], ["A blank score cell is missing, not zero. Never enter zero for a subject the student is not registered for."], [selectedSubject ? "Imports update editable draft results only; submitted, approved, or published results stay locked." : "Every registered subject requires all four CA scores and an exam score. Blank scores are rejected."], ["Upload the completed .xlsx workbook to preview validation. Imports remain drafts and require normal review and publication."]]);
      instructions.getColumn(1).width = 110;
      instructions.getColumn(1).alignment = { wrapText: true, vertical: "top" };
      instructions.getRow(1).font = { bold: true, size: 16, color: { argb: "FFFFFFFF" } };
      instructions.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF17365D" } };
      const identityOffset = selectedSubject ? 1 : 0;
      const firstScoreColumn = 4 + identityOffset;
      const sheet = workbook.addWorksheet(worksheetName, { views: [{ state: "frozen", ySplit: 4, xSplit: 3 + identityOffset }] });
      sheet.addRow(["Class", roster.classLabel, "Session", roster.session.name, "Term", term]);
      sheet.addRow(selectedSubject ? ["Serial No.", "Student ID", "Official Student Name", "Department"] : ["Student ID", "Official Student Name", "Department"]);
      const groupRow = sheet.getRow(3), labelRow = sheet.getRow(4);
      for (let identityColumn = 1; identityColumn <= 3 + identityOffset; identityColumn++) groupRow.getCell(identityColumn).value = identityColumn === 4 ? "Class placement" : "Identity";
      const columns = [];
      let col = firstScoreColumn;
      for (const subject of exportSubjects) {
        const firstCol = col;
        groupRow.getCell(col).value = `${subject.name} \u00b7 ${subject.code || subject.id}`;
        for (const label of ["CA1 /10", "CA2 /10", "CA3 /10", "CA4 /10", "CA Total /40", "Exam /60", "Total /100"]) labelRow.getCell(col++).value = label;
        sheet.mergeCells(3, firstCol, 3, col - 1);
        columns.push({ subjectId: subject.id, firstCol });
      }
      const metadata = workbook.addWorksheet("_Metadata");
      metadata.state = "veryHidden";
      metadata.addRows([["version", MARKSHEET_VERSION], ["classId", classId], ["sessionId", sessionId], ["term", term], ["periodId", roster.period.id], ["columns", JSON.stringify(columns)], ["subjectId", selectedSubject?.id || ""], ["worksheetName", worksheetName], ["arm", roster.arm || ""]]);
      sheet.getRow(3).font = { bold: true, color: { argb: "FFFFFFFF" } };
      sheet.getRow(4).font = { bold: true, color: { argb: "FFFFFFFF" } };
      for (const row of [sheet.getRow(3), sheet.getRow(4)]) row.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF17365D" } };
      if (selectedSubject) sheet.getColumn(1).width = 12;
      sheet.getColumn(1 + identityOffset).width = 20; sheet.getColumn(2 + identityOffset).width = 32; sheet.getColumn(3 + identityOffset).width = 22;
      for (const { subjectId, firstCol } of columns) {
        for (let offset = 0; offset < 7; offset++) sheet.getColumn(firstCol + offset).width = 13;
      }
      for (const enrollment of exportEnrollments) {
        const rowNo = sheet.lastRow.number + 1;
        const student = enrollment.student;
        const identity = [student.studentId, [student.firstName, student.middleName, student.lastName].filter(Boolean).join(" "), roster.registrations.find(reg => reg.enrollmentId === enrollment.id)?.departmentId ? roster.departmentById.get(roster.registrations.find(reg => reg.enrollmentId === enrollment.id).departmentId) || "" : ""];
        const values = selectedSubject ? [rowNo - 4, ...identity] : identity;
        sheet.addRow(values);
        for (const { subjectId, firstCol } of columns) {
          const registered = roster.registrationKey.has(`${enrollment.id}:${subjectId}`);
          if (!registered) for (let offset = 0; offset < 7; offset++) sheet.getRow(rowNo).getCell(firstCol + offset).value = "N/A";
          else {
            const existingResult = resultByEnrollment.get(enrollment.id);
            if (selectedSubject && existingResult) {
              [existingResult.ca1Score, existingResult.ca2Score, existingResult.ca3Score, existingResult.ca4Score].forEach((value, index) => { sheet.getRow(rowNo).getCell(firstCol + index).value = value; });
              sheet.getRow(rowNo).getCell(firstCol + 5).value = existingResult.examScore;
            }
            for (const offset of [0, 1, 2, 3, 5]) if (sheet.getRow(rowNo).getCell(firstCol + offset).value == null) sheet.getRow(rowNo).getCell(firstCol + offset).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFF3C4" } };
            sheet.getRow(rowNo).getCell(firstCol + 4).value = { formula: `SUM(${sheet.getRow(rowNo).getCell(firstCol).address}:${sheet.getRow(rowNo).getCell(firstCol + 3).address})` };
            sheet.getRow(rowNo).getCell(firstCol + 6).value = { formula: `SUM(${sheet.getRow(rowNo).getCell(firstCol + 4).address}:${sheet.getRow(rowNo).getCell(firstCol + 5).address})` };
          }
        }
        for (let identityColumn = 1; identityColumn <= 2 + identityOffset; identityColumn++) sheet.getRow(rowNo).getCell(identityColumn).protection = { locked: true };
      }
      for (let rowNo = 5; rowNo <= sheet.rowCount; rowNo++) for (const { subjectId, firstCol } of columns) if (roster.registrationKey.has(`${exportEnrollments[rowNo - 5]?.id}:${subjectId}`)) {
        for (let offset = 0; offset < 4; offset++) sheet.getRow(rowNo).getCell(firstCol + offset).protection = { locked: false };
        sheet.getRow(rowNo).getCell(firstCol + 5).protection = { locked: false };
      }
      sheet.protect("SJSTCM", { selectLockedCells: true, selectUnlockedCells: true });
      for (let rowNo = 5; rowNo <= sheet.rowCount; rowNo++) for (const { firstCol } of columns) {
        for (let offset = 0; offset < 4; offset++) sheet.getRow(rowNo).getCell(firstCol + offset).dataValidation = { type: "whole", operator: "between", formulae: [0, 10], allowBlank: true };
        sheet.getRow(rowNo).getCell(firstCol + 5).dataValidation = { type: "whole", operator: "between", formulae: [0, 60], allowBlank: true };
      }
      const buffer = await workbook.xlsx.writeBuffer();
      const downloadName = selectedSubject
        ? `${filenamePart(selectedSubject.name)}_${filenamePart(roster.classRow.name)}_${termFilename(term)}_${filenamePart(String(roster.session.name).replace(/\//g, "-"))}.xlsx`
        : `SJSTCM-${filenamePart(roster.classRow.name)}-${term}-marksheet.xlsx`;
      res.set({ "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="${downloadName}"; filename*=UTF-8''${encodeURIComponent(downloadName)}`, "Content-Length": buffer.length });
      return res.send(Buffer.from(buffer));
    } catch (error) { return fail(res, error, "MARKSHEET DOWNLOAD ERROR"); }
  });

  const uploadWorkbook = (req, res, next) => marksheetUpload(req, res, error => {
    if (!error) return next();
    const tooLarge = error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE";
    return res.status(tooLarge ? 413 : 400).json({ error: tooLarge ? "Workbook exceeds the 10 MB upload limit." : "Upload one valid .xlsx workbook." });
  });
  const validUploadedFile = req => req.file && /\.xlsx$/i.test(req.file.originalname) && req.file.mimetype === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" && req.file.buffer.subarray(0, 2).toString() === "PK";
  const previewResponse = (parsed, previewToken) => ({
    previewToken,
    class: parsed.roster.classLabel,
    arm: parsed.arm,
    session: parsed.roster.session.name,
    term: parsed.term,
    subject: parsed.subjectName || null,
    accepted: parsed.accepted.map(({ row, studentId, officialName, scores, scoreUpdates, importStatus }) => ({ row, studentId, officialName, status: importStatus, subjects: parsed.subjectSpecific ? scoreUpdates.map(item => ({ subjectId: item.subjectId, changedFields: Object.keys(item.updates) })) : scores.map(score => ({ subjectId: score.subjectId, caTotal: score.ca1Score + score.ca2Score + score.ca3Score + score.ca4Score, exam: score.examScore, total: score.ca1Score + score.ca2Score + score.ca3Score + score.ca4Score + score.examScore })) })),
    rejected: parsed.rejected,
    warnings: parsed.warnings,
    summary: { updatedRows: parsed.accepted.filter(row => row.importStatus === "updated").length, unchangedRows: parsed.accepted.filter(row => row.importStatus === "unchanged").length, rejectedRows: parsed.rejected.length },
    canConfirm: parsed.rejected.length === 0 && parsed.accepted.length > 0
  });

  app.get("/api/teacher/results/marksheet/subjects", ...access, async (req, res) => {
    const { classId, sessionId, term } = req.query;
    const arm = clean(req.query.arm).toUpperCase() || null;
    if (![classId, sessionId].every(idValue) || !TERMS.has(term)) return bad(res, "Choose a class, academic session, and valid term.");
    try {
      const roster = await marksheetRoster(prisma, { classId, sessionId, term, arm });
      if (!roster) return bad(res, "Class, session, or result period not found.", 404);
      let allowed = new Set(roster.subjects.map(subject => subject.id));
      if (req.user.role !== "ADMIN") {
        const profile = await prisma.staffProfile.findUnique({ where: { userId: req.user.sub }, select: { id: true, employmentStatus: true } });
        if (!profile || profile.employmentStatus !== "CURRENT") return bad(res, "A current staff profile is required.", 403);
        const assignments = await prisma.teachingAssignment.findMany({ where: { staffProfileId: profile.id, classId, sessionId, isPrimary: true }, select: { subjectId: true } });
        allowed = new Set(assignments.map(row => row.subjectId));
      }
      return res.json(roster.subjects.filter(subject => allowed.has(subject.id) && roster.persistedRegistrationKey.size && roster.registrations.some(registration => registration.subjectId === subject.id)).map(subject => ({ id: subject.id, name: subject.name })));
    } catch (error) { return fail(res, error, "MARKSHEET SUBJECT LIST ERROR"); }
  });
  const validationFailure = (res, error, label) => {
    if (error instanceof MarksheetValidationError) return bad(res, error.message, error.status || 400);
    return fail(res, error, label);
  };

  app.post("/api/teacher/results/marksheet/preview", ...access, uploadWorkbook, async (req, res) => {
    if (!validUploadedFile(req)) return bad(res, "Upload a valid .xlsx workbook no larger than 10 MB.");
    try {
      const parsed = await parseMarksheet(prisma, req, req.file.buffer);
      const previewToken = issueMarksheetToken({ actorId: req.user.sub, hash: parsed.hash, stateHash: parsed.stateHash, classId: parsed.classId, sessionId: parsed.sessionId, term: parsed.term, periodId: parsed.periodId });
      return res.json(previewResponse(parsed, previewToken));
    } catch (error) { return validationFailure(res, error, "MARKSHEET PREVIEW ERROR"); }
  });

  app.post("/api/teacher/results/marksheet/confirm", ...access, (req, res, next) => {
    const claims = readMarksheetToken(req.get("X-Marksheet-Preview-Token"), req.user.sub);
    if (!claims) return bad(res, "Import preview token is invalid or expired. Upload the workbook again.", 409);
    req.marksheetClaims = claims;
    return uploadWorkbook(req, res, next);
  }, async (req, res) => {
    if (!validUploadedFile(req)) return bad(res, "Upload the same valid .xlsx workbook used for the preview.");
    try {
      const preview = await parseMarksheet(prisma, req, req.file.buffer);
      const claims = req.marksheetClaims;
      if (claims.hash !== preview.hash || claims.classId !== preview.classId || claims.sessionId !== preview.sessionId || claims.term !== preview.term || claims.periodId !== preview.periodId) return bad(res, "Workbook changed after preview. Upload it again to review a fresh preview.", 409);
      if (preview.subjectSpecific && claims.stateHash !== preview.stateHash) return bad(res, "Existing scores changed after preview. Upload the workbook again to review current scores.", 409);
      if (preview.rejected.length) return res.status(409).json({ error: "Workbook records changed after preview. Review the updated validation and upload a corrected workbook.", rejected: preview.rejected, warnings: preview.warnings });
      const resultPeriod = await prisma.resultPeriod.findUnique({ where: { id: preview.periodId } });
      if (!resultPeriod || resultPeriod.sessionId !== preview.sessionId || resultPeriod.term !== preview.term) return bad(res, "Result period changed after preview. Upload again.", 409);
      const assessmentPolicy = await periodAssessmentPolicy(prisma, resultPeriod);
      const outcome = await serializable(prisma, async tx => {
        if (await tx.marksheetImport.findUnique({ where: { fileHash: preview.hash } })) return { duplicate: true };
        if (await tx.classResultPublication.findFirst({ where: { resultPeriodId: preview.periodId, classId: preview.classId } })) return { published: true };
        const registrations = await tx.studentSubjectRegistration.findMany({ where: { classId: preview.classId, sessionId: preview.sessionId, term: preview.term, status: "REGISTERED" } });
        const registrationKeys = new Set(registrations.map(row => `${row.enrollmentId}:${row.subjectId}`));
        const enrollments = await tx.enrollment.findMany({ where: { id: { in: preview.accepted.map(row => row.enrollmentId) }, classId: preview.classId, sessionId: preview.sessionId, status: ACTIVE_ENROLLMENT, ...(preview.arm ? { arm: preview.arm } : {}) }, select: { id: true, studentId: true, student: { select: { status: true } } } });
        if (enrollments.length !== preview.accepted.length || enrollments.some(row => row.student?.status === "INACTIVE") || preview.accepted.some(row => (preview.subjectSpecific ? row.scoreUpdates : row.scores).some(score => !registrationKeys.has(`${row.enrollmentId}:${score.subjectId}`)))) return { stale: true };
        const subjectIds = [...new Set(preview.accepted.flatMap(row => preview.subjectSpecific ? row.scoreUpdates.filter(score => Object.keys(score.updates).length).map(score => score.subjectId) : row.scores.map(score => score.subjectId)))];
        const assignments = await tx.teachingAssignment.findMany({ where: { classId: preview.classId, sessionId: preview.sessionId, subjectId: { in: subjectIds }, isPrimary: true } });
        if (subjectIds.some(subjectId => !assignments.some(row => row.subjectId === subjectId)) || (req.user.role !== "ADMIN" && subjectIds.some(subjectId => !preview.allowedSubjectIds.includes(subjectId)))) return { forbidden: true };
        if (req.user.role !== "ADMIN") {
          const profile = await tx.staffProfile.findUnique({ where: { userId: req.user.sub }, select: { id: true, employmentStatus: true } });
          if (!profile || profile.employmentStatus !== "CURRENT") return { forbidden: true };
          const currentAssignments = await tx.teachingAssignment.findMany({ where: { staffProfileId: profile.id, classId: preview.classId, sessionId: preview.sessionId, subjectId: { in: subjectIds }, isPrimary: true }, select: { subjectId: true } });
          if (subjectIds.some(subjectId => !currentAssignments.some(row => row.subjectId === subjectId))) return { forbidden: true };
        }
        const existingSubmissions = await tx.resultSubmission.findMany({ where: { resultPeriodId: preview.periodId, classId: preview.classId, subjectId: { in: subjectIds } } });
        if (existingSubmissions.some(row => !["DRAFT", "RETURNED"].includes(row.status))) return { locked: true };
        if (!preview.subjectSpecific) for (const student of preview.accepted) for (const score of student.scores) {
          const enrollment = enrollments.find(row => row.id === student.enrollmentId);
          if (await tx.studentSubjectResult.findUnique({ where: { resultPeriodId_studentId_subjectId: { resultPeriodId: preview.periodId, studentId: enrollment.studentId, subjectId: score.subjectId } } })) return { conflict: true };
        }
        const bySubject = new Map(assignments.map(row => [row.subjectId, row]));
        const submissionBySubject = new Map(existingSubmissions.map(row => [row.subjectId, row]));
        for (const subjectId of subjectIds) if (!submissionBySubject.has(subjectId)) {
          const assignment = bySubject.get(subjectId);
          const submission = await tx.resultSubmission.create({ data: { resultPeriodId: preview.periodId, sessionId: preview.sessionId, classId: preview.classId, subjectId, teachingAssignmentId: assignment.id } });
          submissionBySubject.set(subjectId, submission);
        }
        let importedScores = 0, updatedRows = 0, unchangedRows = 0;
        if (preview.subjectSpecific) {
          for (const student of preview.accepted) {
            const enrollment = enrollments.find(row => row.id === student.enrollmentId), score = student.scoreUpdates[0], updates = score?.updates || {};
            if (!Object.keys(updates).length) { unchangedRows++; continue; }
            const existing = await tx.studentSubjectResult.findUnique({ where: { resultPeriodId_studentId_subjectId: { resultPeriodId: preview.periodId, studentId: enrollment.studentId, subjectId: score.subjectId } } });
            if (existing?.attendance === "ABSENT") return { conflict: true };
            if (existing && existing.submissionId !== submissionBySubject.get(score.subjectId)?.id) return { conflict: true };
            const effectiveUpdates = Object.fromEntries(Object.entries(updates).filter(([key, value]) => !existing || existing[key] !== value));
            if (!Object.keys(effectiveUpdates).length && existing) { unchangedRows++; continue; }
            const base = existing || { ca1Score: null, ca2Score: null, ca3Score: null, ca4Score: null, caScore: null, examScore: null };
            const componentScores = Object.fromEntries(["ca1Score", "ca2Score", "ca3Score", "ca4Score"].map(key => [key, Object.hasOwn(effectiveUpdates, key) ? effectiveUpdates[key] : base[key]]));
            const allCA = Object.values(componentScores).every(value => value != null);
            const caScore = allCA ? Object.values(componentScores).reduce((sum, value) => sum + value, 0) : base.caScore;
            const examScore = Object.hasOwn(effectiveUpdates, "examScore") ? effectiveUpdates.examScore : base.examScore;
            const totalScore = caScore != null && examScore != null ? caScore + examScore : null;
            const data = { resultPeriodId: preview.periodId, studentId: enrollment.studentId, enrollmentId: enrollment.id, classId: preview.classId, sessionId: preview.sessionId, subjectId: score.subjectId, submissionId: submissionBySubject.get(score.subjectId).id, attendance: existing?.attendance || "PRESENT", ...componentScores, caScore, examScore, totalScore, grade: gradeFor(totalScore, assessmentPolicy.gradeBoundaries) };
            await tx.studentSubjectResult.upsert({ where: { resultPeriodId_studentId_subjectId: { resultPeriodId: preview.periodId, studentId: enrollment.studentId, subjectId: score.subjectId } }, create: data, update: data });
            importedScores += Object.keys(effectiveUpdates).length;
            updatedRows++;
          }
        } else {
          for (const student of preview.accepted) for (const score of student.scores) {
            const enrollment = enrollments.find(row => row.id === student.enrollmentId), caScore = score.ca1Score + score.ca2Score + score.ca3Score + score.ca4Score, totalScore = caScore + score.examScore;
            await tx.studentSubjectResult.create({ data: { resultPeriodId: preview.periodId, studentId: enrollment.studentId, enrollmentId: enrollment.id, classId: preview.classId, sessionId: preview.sessionId, subjectId: score.subjectId, submissionId: submissionBySubject.get(score.subjectId).id, attendance: "PRESENT", ...score, caScore, totalScore, grade: gradeFor(totalScore, assessmentPolicy.gradeBoundaries) } });
            importedScores++;
          }
          updatedRows = preview.accepted.length;
        }
        await tx.marksheetImport.create({ data: { fileHash: preview.hash, actorUserId: req.user.sub, classId: preview.classId, sessionId: preview.sessionId, resultPeriodId: preview.periodId, subjectIds, affectedCount: importedScores } });
        return { imported: importedScores, updatedRows, unchangedRows, subjects: subjectIds };
      });
      if (outcome.duplicate) return bad(res, "This workbook has already been imported.", 409);
      if (outcome.published) return bad(res, "This class term is already published.", 409);
      if (outcome.stale) return bad(res, "Enrollment or subject registration changed after preview. Upload again.", 409);
      if (outcome.forbidden) return bad(res, "You are not authorised for every subject in this workbook.", 403);
      if (outcome.locked) return bad(res, "A subject submission is already submitted or approved.", 409);
      if (outcome.conflict) return bad(res, "Existing scores were found. Imports never overwrite scores.", 409);
      return res.status(201).json({ message: "Scores imported as drafts for review.", ...outcome });
    } catch (error) { return validationFailure(res, error, "MARKSHEET IMPORT ERROR"); }
  });
}

function fail(res, error, label) {
  const status = statusCode(error);
  if (error?.code === "P2034") return res.status(409).json({ error: "Another result update conflicted with this request. Retry it." });
  if (status === 500) console.error(`${label}:`, error);
  return res.status(status).json({ error: status === 409 ? "A matching result record already exists." : status === 404 ? "Record not found." : status === 400 ? "A referenced record does not exist." : "Unable to complete the result request." });
}

function validScore(value, max) {
  return value == null || (Number.isInteger(value) && value >= 0 && value <= max);
}

const CA_COMPONENTS = ["ca1Score", "ca2Score", "ca3Score", "ca4Score"];
const LEGACY_UNVERSIONED_GRADES = [{ grade: "A", minimum: 70 }, { grade: "B", minimum: 60 }, { grade: "C", minimum: 50 }, { grade: "D", minimum: 45 }, { grade: "E", minimum: 40 }, { grade: "F", minimum: 0 }];
const DEFAULT_GRADES = [{ grade: "A", minimum: 75 }, { grade: "B", minimum: 65 }, { grade: "C", minimum: 55 }, { grade: "D", minimum: 45 }, { grade: "E", minimum: 40 }, { grade: "F", minimum: 0 }];
const gradeFor = (score, boundaries = DEFAULT_GRADES) => score == null ? null : [...boundaries].sort((a,b) => b.minimum-a.minimum).find(row => score >= row.minimum)?.grade ?? null;
const hasCompleteCA = result => CA_COMPONENTS.every(key => result[key] != null) || result.caScore != null;
const hasCompleteScore = result => result.examScore != null && hasCompleteCA(result);

function validateEntry(entry, policy = { caMaxima: [10,10,10,10], examinationMaximum: 60, totalMaximum: 100 }) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return "Each result entry must be an object.";
  if (!idValue(entry.enrollmentId)) return "Each result entry must identify an enrollment.";
  if (!ATTENDANCE.has(entry.attendance ?? "PRESENT")) return "Attendance must be PRESENT or ABSENT.";
  const attendance = entry.attendance ?? "PRESENT";
  const hasComponents = CA_COMPONENTS.some(key => Object.hasOwn(entry, key));
  if (hasComponents) {
    if (entry.caScore != null) return "CA subtotal is calculated from CA1 to CA4 and cannot be supplied.";
    for (const [index,key] of CA_COMPONENTS.entries()) if (!validScore(entry[key], policy.caMaxima[index])) return key.replace("Score", "").toUpperCase()+" must be an integer from 0 to "+policy.caMaxima[index]+".";
  } else if (!validScore(entry.caScore, policy.caMaxima.reduce((sum, value) => sum + value, 0))) return "CA subtotal is above the configured component maximum.";
  if (!validScore(entry.examScore, policy.examinationMaximum)) return "Examination score must be an integer from 0 to "+policy.examinationMaximum+".";
  if (attendance === "ABSENT" && ([...CA_COMPONENTS, "caScore", "examScore"].some(key => entry[key] != null))) return "Absent students cannot have scores.";
  return null;
}

async function periodAssessmentPolicy(prisma, period) {
  if (period?.settingsVersionId && prisma.schoolSettingsVersion) {
    const version = await prisma.schoolSettingsVersion.findUnique({ where: { id: period.settingsVersionId }, select: { config: true } });
    if (version?.config?.assessment) return version.config.assessment;
  }
  return { caMaxima: [10,10,10,10], examinationMaximum: 60, totalMaximum: 100, gradeBoundaries: LEGACY_UNVERSIONED_GRADES };
}

async function staffAssignment(prisma, userId, assignmentId, isAdmin = false) {
  if (isAdmin) {
    return prisma.teachingAssignment.findFirst({
      where: { id: assignmentId },
      include: { class: true, subject: true, session: true }
    });
  }
  const profile = await prisma.staffProfile.findUnique({ where: { userId }, select: { id: true, employmentStatus: true } });
  if (!profile || profile.employmentStatus !== "CURRENT") return null;
  return prisma.teachingAssignment.findFirst({
    where: { id: assignmentId, staffProfileId: profile.id, isPrimary: true },
    include: { class: true, subject: true, session: true }
  });
}

async function getOrCreateSubmission(tx, assignment, period) {
  let submission = await tx.resultSubmission.findFirst({
    where: { resultPeriodId: period.id, classId: assignment.classId, subjectId: assignment.subjectId }
  });
  if (!submission) {
    submission = await tx.resultSubmission.create({ data: {
      resultPeriodId: period.id,
      sessionId: assignment.sessionId,
      classId: assignment.classId,
      subjectId: assignment.subjectId,
      teachingAssignmentId: assignment.id
    } });
  } else if (submission.teachingAssignmentId !== assignment.id) {
    if (submission.status !== "DRAFT" && submission.status !== "RETURNED") return submission;
    submission = await tx.resultSubmission.update({
      where: { id: submission.id }, data: { teachingAssignmentId: assignment.id }
    });
  }
  return submission;
}

export function registerResultRoutes(app, prisma, auth, allow, requirePermission) {
  const admin = [auth, allow("ADMIN"), requirePermission("ACADEMICS_MANAGE")];
  const teacherResultEntry = [auth, allow("ADMIN", "STAFF"), requirePermission("RESULTS_ENTRY")];
  addMarksheetsRoutes(app, prisma, auth, allow, requirePermission);
  registerTc1CurriculumAvailabilityRoutes(app, prisma, { admin, serializable, fail });

  app.get("/api/admin/results/subjects", ...admin, async (_req, res) => {
    try { return res.json(await prisma.subject.findMany({ orderBy: { name: "asc" } })); }
    catch (error) { return fail(res, error, "RESULT SUBJECT LIST ERROR"); }
  });

  app.post("/api/admin/results/subjects", ...admin, async (req, res) => {
    const name = clean(req.body?.name);
    const code = req.body?.code == null ? null : clean(req.body.code) || null;
    if (!name || name.length > 120 || (code && code.length > 40)) return bad(res, "A subject name up to 120 characters and optional code up to 40 characters are required.");
    try { return res.status(201).json(await prisma.subject.create({ data: { name, code } })); }
    catch (error) { return fail(res, error, "RESULT SUBJECT CREATE ERROR"); }
  });

  app.patch("/api/admin/results/subjects/:subjectId", ...admin, async (req, res) => {
    const data = {};
    if (Object.hasOwn(req.body || {}, "name")) {
      const name = clean(req.body.name);
      if (!name || name.length > 120) return bad(res, "Subject name is required and must be at most 120 characters.");
      data.name = name;
    }
    if (Object.hasOwn(req.body || {}, "code")) {
      const code = req.body.code == null ? null : clean(req.body.code) || null;
      if (code && code.length > 40) return bad(res, "Subject code must be at most 40 characters.");
      data.code = code;
    }
    if (Object.hasOwn(req.body || {}, "isActive")) {
      if (typeof req.body.isActive !== "boolean") return bad(res, "isActive must be true or false.");
      data.isActive = req.body.isActive;
    }
    if (!Object.keys(data).length) return bad(res, "Provide at least one subject field to update.");
    try { return res.json(await prisma.subject.update({ where: { id: req.params.subjectId }, data })); }
    catch (error) { return fail(res, error, "RESULT SUBJECT UPDATE ERROR"); }
  });

  app.get("/api/admin/results/classes/:classId/subjects", ...admin, async (req, res) => {
    try {
      const rows = await prisma.classSubjectRequirement.findMany({ where: { classId: req.params.classId }, include: { subject: true, session: true }, orderBy: [{ session: { name: "desc" } }, { subject: { name: "asc" } }] });
      return res.json(rows);
    } catch (error) { return fail(res, error, "RESULT REQUIREMENT LIST ERROR"); }
  });

  app.put("/api/admin/results/classes/:classId/subjects", ...admin, async (req, res) => {
    const sessionId = idValue(req.body?.sessionId);
    const subjectIds = req.body?.subjectIds;
    if (!sessionId || !Array.isArray(subjectIds) || subjectIds.some(value => !idValue(value)) || new Set(subjectIds).size !== subjectIds.length) return bad(res, "Provide a session and a unique list of subject IDs.");
    try {
      const [classRow, session, subjects] = await Promise.all([
        prisma.class.findUnique({ where: { id: req.params.classId }, select: { id: true, name: true } }),
        prisma.session.findUnique({ where: { id: sessionId }, select: { id: true } }),
        prisma.subject.findMany({ where: { id: { in: subjectIds }, isActive: true }, select: { id: true } }),
      ]);
      if (!classRow || !session || subjects.length !== subjectIds.length) return bad(res, "Class, session, or subject was not found.", 404);
      if (isTc1Class(classRow.name)) return bad(res, "TC1 curriculum is term-specific. Use the approved TC1 First Term curriculum action so other terms remain unchanged.", 409);
      const updated = await serializable(prisma, async tx => {
        const published = await tx.classResultPublication.findFirst({ where: { classId: req.params.classId, resultPeriod: { sessionId } } });
        const submissions = await tx.resultSubmission.findFirst({ where: { classId: req.params.classId, sessionId } });
        if (published || submissions) return false;
        await tx.classSubjectRequirement.deleteMany({ where: { classId: req.params.classId, sessionId } });
        for (const subjectId of subjectIds) await tx.classSubjectRequirement.create({ data: { classId: req.params.classId, sessionId, subjectId } });
        return true;
      });
      if (!updated) return bad(res, "Required subjects cannot change after result entry has started.", 409);
      return res.json(await prisma.classSubjectRequirement.findMany({ where: { classId: req.params.classId, sessionId }, include: { subject: true } }));
    } catch (error) { return fail(res, error, "RESULT REQUIREMENT UPDATE ERROR"); }
  });

  app.post("/api/admin/results/classes/:classId/curriculum/tc1-first-term", ...admin, async (req, res) => {
    const sessionId = idValue(req.body?.sessionId);
    if (!sessionId) return bad(res, "Choose an academic session.");
    try {
      const [classRow, session] = await Promise.all([
        prisma.class.findUnique({ where: { id: req.params.classId }, select: { id: true, name: true } }),
        prisma.session.findUnique({ where: { id: sessionId }, select: { id: true } })
      ]);
      if (!classRow || !session) return bad(res, "Class or session was not found.", 404);
      if (!isTc1Class(classRow.name)) return bad(res, "This compulsory curriculum applies only to TC1.");
      const result = await serializable(prisma, async tx => {
        const period = await tx.resultPeriod.findUnique({ where: { sessionId_term: { sessionId, term: "FIRST" } }, select: { id: true } });
        if (period && (await tx.classResultPublication.findFirst({ where: { resultPeriodId: period.id, classId: classRow.id } }) || await tx.resultSubmission.findFirst({ where: { resultPeriodId: period.id, classId: classRow.id } }))) return { locked: true };
        return ensureTc1FirstTermCurriculum(tx, sessionId);
      });
      if (result.locked) return bad(res, "TC1 First Term requirements cannot change after result entry or publication has started.", 409);
      return res.json({ classId: classRow.id, sessionId, term: "FIRST", configuredSubjects: result.configured, createdRequirements: result.created, requiredSubjects: TC1_FIRST_TERM_SUBJECTS });
    } catch (error) {
      if (error?.code === "TC1_CURRICULUM_INVALID") return res.status(409).json({ error: error.message, missingSubjects: error.missingSubjects || [], ambiguousSubjects: error.ambiguousSubjects || [] });
      return fail(res, error, "TC1 FIRST TERM CURRICULUM APPLY ERROR");
    }
  });

  app.post("/api/admin/results/classes/:classId/registrations/required", ...admin, async (req, res) => {
    const sessionId = idValue(req.body?.sessionId), term = clean(req.body?.term).toUpperCase();
    if (!sessionId || !TERMS.has(term)) return bad(res, "Choose a session and valid term.");
    try {
      const classRow = await prisma.class.findUnique({ where: { id: req.params.classId }, select: { id: true, name: true } });
      if (!classRow) return bad(res, "Class was not found.", 404);
      const period = await prisma.resultPeriod.findUnique({ where: { sessionId_term: { sessionId, term } }, select: { id: true } });
      if (!period) return bad(res, "Create the result period before registering required subjects.", 409);
      let requirements = await prisma.classSubjectRequirement.findMany({ where: { classId: classRow.id, sessionId, OR: [{ term: null }, { term }] }, select: { subjectId: true, scopeKey: true, departmentId: true } });
      const notOfferedSubjectIds = await getNotOfferedTc1SubjectIds(prisma, { classId: classRow.id, className: classRow.name, sessionId, term, subjectIds: requirements.map(row => row.subjectId) });
      requirements = filterNotOfferedTc1FirstTermRequirements(requirements, { className: classRow.name, term, notOfferedSubjectIds });
      if (!requirements.length) return bad(res, "No required subjects are configured for this class and term.", 409);
      const enrollments = await prisma.enrollment.findMany({ where: { classId: classRow.id, sessionId, status: "ENROLLED" }, select: { id: true, studentId: true, student: { select: { status: true } }, departmentAssignments: { where: { term }, select: { departmentId: true } } } });
      const outcome = await serializable(prisma, async tx => {
        let created = 0, existing = 0;
        if (await tx.classResultPublication.findFirst({ where: { resultPeriodId: period.id, classId: classRow.id } })) return { published: true };
        for (const enrollment of enrollments.filter(row => row.student?.status !== "INACTIVE")) {
          const departmentId = enrollment.departmentAssignments[0]?.departmentId || null;
          const applicable = requirements.filter(row => row.departmentId == null || row.departmentId === departmentId);
          for (const requirement of applicable) {
          const prior = await tx.studentSubjectRegistration.findUnique({ where: { enrollmentId_term_subjectId: { enrollmentId: enrollment.id, term, subjectId: requirement.subjectId } } });
          if (prior) { existing++; continue; }
          const registration = await tx.studentSubjectRegistration.create({ data: { enrollmentId: enrollment.id, studentId: enrollment.studentId, classId: classRow.id, sessionId, term, subjectId: requirement.subjectId, scopeKey: requirement.scopeKey, registeredByUserId: req.user.sub } });
          await tx.studentSubjectRegistrationAudit.create({ data: { registrationId: registration.id, newStatus: "REGISTERED", actorUserId: req.user.sub, reason: "Required class curriculum registration" } });
          created++;
          }
        }
        return { created, existing };
      });
      if (outcome.published) return bad(res, "Published results cannot be changed by subject registration.", 409);
      const departmentPendingStudents = isTc1Class(classRow.name) && term === "FIRST" ? enrollments.filter(enrollment => !enrollment.departmentAssignments[0]?.departmentId).length : 0;
      return res.json({ ...outcome, students: enrollments.length, requiredSubjects: requirements.length, departmentPendingAllowed: isTc1Class(classRow.name) && term === "FIRST", departmentPendingStudents });
    } catch (error) { return fail(res, error, "REQUIRED SUBJECT REGISTRATION ERROR"); }
  });

  app.post("/api/admin/results/assignments", ...admin, async (req, res) => {
    const { staffProfileId, classId, subjectId, sessionId } = req.body || {};
    if (![staffProfileId, classId, subjectId, sessionId].every(idValue)) return bad(res, "Staff profile, class, subject, and session are required.");
    try {
      const [profile, subject] = await Promise.all([
        prisma.staffProfile.findUnique({ where: { id: staffProfileId }, select: { id: true, employmentStatus: true } }),
        prisma.subject.findUnique({ where: { id: subjectId }, select: { id: true, isActive: true } })
      ]);
      if (!profile || profile.employmentStatus !== "CURRENT" || !subject?.isActive) return bad(res, "A current staff profile and active subject are required.", 400);
      const existing = await prisma.teachingAssignment.findMany({ where: { classId, subjectId, sessionId } });
      const hasPrimary = existing.some(row => row.isPrimary);
      const isPrimary = !hasPrimary;
      if (req.body.isPrimary === true && hasPrimary) return bad(res, "Use the primary-teacher change endpoint to replace the current primary.", 409);
      const assignment = await serializable(prisma, async tx => {
        const created = await tx.teachingAssignment.create({ data: { staffProfileId, classId, subjectId, sessionId, isPrimary } });
        await tx.teachingAssignmentAudit.create({ data: { assignmentId: created.id, actorId: req.user.sub, action: "ASSIGNED", toAssignmentId: created.id } });
        return created;
      });
      return res.status(201).json(assignment);
    } catch (error) {
      if (error?.code === "P2002") return bad(res, "This teaching assignment already exists. Reuse it from the assignment list; if it is supporting, use Make primary when it should be the result-entry assignment.", 409);
      return fail(res, error, "TEACHING ASSIGNMENT CREATE ERROR");
    }
  });

  app.get("/api/admin/results/assignments", ...admin, async (req, res) => {
    const where = {};
    for (const key of ["classId", "subjectId", "sessionId"]) if (req.query[key]) where[key] = req.query[key];
    try { return res.json(await prisma.teachingAssignment.findMany({ where, include: { staffProfile: { select: { id: true, fullName: true, employmentStatus: true } }, class: true, subject: true, session: true }, orderBy: [{ class: { name: "asc" } }, { subject: { name: "asc" } }, { isPrimary: "desc" }] })); }
    catch (error) { return fail(res, error, "TEACHING ASSIGNMENT LIST ERROR"); }
  });

  app.patch("/api/admin/results/assignments/:assignmentId/primary", ...admin, async (req, res) => {
    const reason = clean(req.body?.reason);
    if (reason.length > 500) return bad(res, "Reason must be at most 500 characters.");
    try {
      const changed = await serializable(prisma, async tx => {
        const target = await tx.teachingAssignment.findUnique({ where: { id: req.params.assignmentId } });
        if (!target) return null;
        if (target.isPrimary) return { current: true, assignment: target };
        const targetStaff = await tx.staffProfile.findUnique({ where: { id: target.staffProfileId }, select: { employmentStatus: true } });
        if (targetStaff?.employmentStatus !== "CURRENT") return { formerStaff: true };
        const previous = await tx.teachingAssignment.findFirst({ where: { classId: target.classId, subjectId: target.subjectId, sessionId: target.sessionId, isPrimary: true } });
        if (previous) await tx.teachingAssignment.update({ where: { id: previous.id }, data: { isPrimary: false } });
        const assignment = await tx.teachingAssignment.update({ where: { id: target.id }, data: { isPrimary: true } });
        await tx.teachingAssignmentAudit.create({ data: { assignmentId: target.id, actorId: req.user.sub, action: "PRIMARY_CHANGED", fromAssignmentId: previous?.id || null, toAssignmentId: target.id, reason: reason || null } });
        return { assignment, previousAssignmentId: previous?.id || null };
      });
      if (!changed) return bad(res, "Teaching assignment not found.", 404);
      if (changed.formerStaff) return bad(res, "Only a current staff member can be the primary result-entry teacher.");
      return res.json(changed);
    } catch (error) { return fail(res, error, "PRIMARY TEACHER CHANGE ERROR"); }
  });

  app.get("/api/admin/results/assignments/:assignmentId/audit", ...admin, async (req, res) => {
    try { return res.json(await prisma.teachingAssignmentAudit.findMany({ where: { assignmentId: req.params.assignmentId }, include: { actor: { select: { id: true, email: true } }, fromAssignment: { include: { staffProfile: { select: { fullName: true } } } }, toAssignment: { include: { staffProfile: { select: { fullName: true } } } } }, orderBy: { createdAt: "asc" } })); }
    catch (error) { return fail(res, error, "PRIMARY TEACHER AUDIT ERROR"); }
  });

  app.post("/api/admin/results/periods", ...admin, async (req, res) => {
    const sessionId = idValue(req.body?.sessionId), term = req.body?.term;
    if (!sessionId || !TERMS.has(term)) return bad(res, "A valid session and FIRST, SECOND, or THIRD term are required.");
    try {
      const current = prisma.schoolSettingsCurrent ? await currentSchoolSettings(prisma, req.user.sub) : null;
      return res.status(201).json(await prisma.resultPeriod.create({ data: { sessionId, term, createdById: req.user.sub, ...(current?.id ? { settingsVersionId: current.id } : {}) } }));
    }
    catch (error) {
      if (error?.code === "P2002") return bad(res, "A result period already exists for this session and term. Select the existing period in the teacher workspace.", 409);
      return fail(res, error, "RESULT PERIOD CREATE ERROR");
    }
  });

  app.get("/api/admin/results/periods", ...admin, async (_req, res) => {
    try { return res.json(await prisma.resultPeriod.findMany({ include: { session: true }, orderBy: [{ session: { name: "desc" } }, { term: "asc" }] })); }
    catch (error) { return fail(res, error, "RESULT PERIOD LIST ERROR"); }
  });

  app.get("/api/admin/results/periods/:periodId/exemptions", ...admin, async (req, res) => {
    try {
      const period = await prisma.resultPeriod.findUnique({ where: { id: req.params.periodId } });
      if (!period) return bad(res, "Result period not found.", 404);
      return res.json(await prisma.resultSubjectExemption.findMany({ where: { resultPeriodId: period.id }, include: { requirement: { include: { subject: true, class: true } }, authorizedBy: { select: { id: true, email: true, username: true } } }, orderBy: { createdAt: "desc" } }));
    } catch (error) { return fail(res, error, "RESULT EXEMPTION LIST ERROR"); }
  });

  app.post("/api/admin/results/periods/:periodId/exemptions", ...admin, async (req, res) => {
    const requirementId = idValue(req.body?.requirementId), reason = clean(req.body?.reason);
    if (!requirementId || !reason || reason.length > 1000) return bad(res, "A required-subject ID and reason up to 1000 characters are required.");
    try {
      const created = await serializable(prisma, async tx => {
        const [period, requirement, published] = await Promise.all([
          tx.resultPeriod.findUnique({ where: { id: req.params.periodId } }),
          tx.classSubjectRequirement.findUnique({ where: { id: requirementId } }),
          tx.classResultPublication.findFirst({ where: { resultPeriodId: req.params.periodId } })
        ]);
        if (!period || !requirement) return { missing: true };
        if (period.sessionId !== requirement.sessionId) return { invalidSession: true };
        if (!await tx.class.findUnique({ where: { id: requirement.classId } })) return { missing: true };
        if (published) return { published: true };
        return { exemption: await tx.resultSubjectExemption.create({ data: { resultPeriodId: period.id, requirementId, reason, authorizedById: req.user.sub } }) };
      });
      if (created.missing) return bad(res, "Result period or required subject was not found.", 404);
      if (created.invalidSession) return bad(res, "The requirement is not configured for this academic session.");
      if (created.published) return bad(res, "A published class result cannot be changed.", 409);
      return res.status(201).json(created.exemption);
    } catch (error) { return fail(res, error, "RESULT EXEMPTION CREATE ERROR"); }
  });

  app.get("/api/teacher/results/assignments", ...teacherResultEntry, async (req, res) => {
    try {
      const currentProfiles = req.user.role === "ADMIN"
        ? await prisma.staffProfile.findMany({ select: { id: true } })
        : [await prisma.staffProfile.findUnique({ where: { userId: req.user.sub }, select: { id: true, employmentStatus: true } })].filter(profile => profile?.employmentStatus === "CURRENT");
      if (!currentProfiles.length) return req.user.role === "ADMIN" ? res.json([]) : bad(res, "A current staff profile is required for result entry.", 403);
      return res.json(await prisma.teachingAssignment.findMany({ where: { staffProfileId: { in: currentProfiles.map(profile => profile.id) }, isPrimary: true }, include: { class: true, subject: true, session: true }, orderBy: [{ session: { name: "desc" } }, { class: { name: "asc" } }, { subject: { name: "asc" } }] }));
    } catch (error) { return fail(res, error, "TEACHER ASSIGNMENT LIST ERROR"); }
  });

  app.get("/api/teacher/results/periods", ...teacherResultEntry, async (req, res) => {
    try {
      const currentProfiles = req.user.role === "ADMIN"
        ? await prisma.staffProfile.findMany({ select: { id: true } })
        : [await prisma.staffProfile.findUnique({ where: { userId: req.user.sub }, select: { id: true, employmentStatus: true } })].filter(profile => profile?.employmentStatus === "CURRENT");
      if (!currentProfiles.length) return req.user.role === "ADMIN" ? res.json([]) : bad(res, "A current staff profile is required for result entry.", 403);
      const assignments = await prisma.teachingAssignment.findMany({
        where: { staffProfileId: { in: currentProfiles.map(profile => profile.id) }, isPrimary: true, subject: { isActive: true } },
        select: { id: true, classId: true, sessionId: true }
      });
      if (!assignments.length) return res.json([]);
      const sessionIds = [...new Set(assignments.map(assignment => assignment.sessionId))];
      const periods = await prisma.resultPeriod.findMany({ where: { sessionId: { in: sessionIds } }, include: { session: true }, orderBy: [{ session: { name: "desc" } }, { term: "asc" }] });
      if (!periods.length) return res.json([]);
      const publications = await prisma.classResultPublication.findMany({
        where: { resultPeriodId: { in: periods.map(period => period.id) }, classId: { in: [...new Set(assignments.map(assignment => assignment.classId))] } },
        select: { resultPeriodId: true, classId: true }
      });
      return res.json(periods.map(period => {
        const matching = assignments.filter(assignment => assignment.sessionId === period.sessionId);
        const closedAssignmentIds = matching.filter(assignment => publications.some(publication => publication.resultPeriodId === period.id && publication.classId === assignment.classId)).map(assignment => assignment.id);
        return { ...period, assignmentIds: matching.map(assignment => assignment.id), closedAssignmentIds };
      }));
    } catch (error) { return fail(res, error, "TEACHER RESULT PERIOD LIST ERROR"); }
  });

  app.get("/api/teacher/results/assignments/:assignmentId/periods/:periodId/roster", ...teacherResultEntry, async (req, res) => {
    try {
      const [assignment, period] = await Promise.all([
        staffAssignment(prisma, req.user.sub, req.params.assignmentId, req.user.role === "ADMIN"),
        prisma.resultPeriod.findUnique({ where: { id: req.params.periodId } })
      ]);
      if (!assignment) return bad(res, "Primary teaching assignment not found.", 403);
      if (!period || period.sessionId !== assignment.sessionId) return bad(res, "Result period not found for this assignment.", 404);
      const requestedArm = clean(req.query.arm).toUpperCase() || null;
      const armError = validateEnrollmentArm(assignment.class?.name || (await prisma.class.findUnique({ where: { id: assignment.classId }, select: { name: true } }))?.name, requestedArm);
      if (armError) return bad(res, armError);
      const publication = await prisma.classResultPublication.findFirst({ where: { resultPeriodId: period.id, classId: assignment.classId } });
      if (publication) return bad(res, "This class term has already been published.", 409);
      if (await prisma.resultSubjectExemption.findFirst({ where: { resultPeriodId: period.id, requirement: { classId: assignment.classId, subjectId: assignment.subjectId } } })) return bad(res, "This subject is marked Not Taught for the selected class and term.", 409);
      const [submission, enrollments] = await Promise.all([
        prisma.resultSubmission.findFirst({ where: { resultPeriodId: period.id, classId: assignment.classId, subjectId: assignment.subjectId } }),
        prisma.enrollment.findMany({ where: { classId: assignment.classId, sessionId: assignment.sessionId, status: ACTIVE_ENROLLMENT, ...(requestedArm ? { arm: requestedArm } : {}) }, include: { student: { select: { id: true, studentId: true, firstName: true, middleName: true, lastName: true, status: true } } }, orderBy: [{ student: { lastName: "asc" } }, { student: { firstName: "asc" } }, { student: { middleName: "asc" } }] })
      ]);
      const requirements = await prisma.classSubjectRequirement.findMany({ where: { classId: assignment.classId, sessionId: period.sessionId, OR: [{ term: null }, { term: period.term }] }, select: { subjectId: true } });
      const notOffered = await getNotOfferedTc1SubjectIds(prisma, { classId: assignment.classId, className: assignment.class?.name, sessionId: period.sessionId, term: period.term, subjectIds: requirements.map(row => row.subjectId) });
      if (notOffered.has(assignment.subjectId)) return bad(res, "This subject is marked Not Offered for the selected class and term.", 409);
      const registrations = await prisma.studentSubjectRegistration.findMany({ where: { classId: assignment.classId, sessionId: assignment.sessionId, term: period.term, status: "REGISTERED" } });
      const registeredForSubject = registrations.length ? new Set(registrations.filter(row => row.subjectId === assignment.subjectId).map(row => row.enrollmentId)) : null;
      const rows = submission ? await prisma.studentSubjectResult.findMany({ where: { submissionId: submission.id } }) : [];
      const assessmentPolicy = await periodAssessmentPolicy(prisma, period);
      return res.json({ assignment, period, submission, arm: requestedArm, assessmentPolicy, roster: sortStudentsByName(enrollments.filter(enrollment => enrollment.student.status !== "INACTIVE" && (!registeredForSubject || registeredForSubject.has(enrollment.id)))).map(enrollment => ({ enrollmentId: enrollment.id, ...enrollment.student, result: rows.find(row => row.enrollmentId === enrollment.id) || null })) });
    } catch (error) { return fail(res, error, "TEACHER RESULT ROSTER ERROR"); }
  });

  app.put("/api/teacher/results/assignments/:assignmentId/periods/:periodId/draft", ...teacherResultEntry, async (req, res) => {
    const entries = req.body?.entries;
    if (!Array.isArray(entries) || entries.length > 1000) return bad(res, "Entries must be a list of at most 1000 results.");
    const enrollmentIds = entries.map(entry => entry.enrollmentId);
    if (new Set(enrollmentIds).size !== enrollmentIds.length) return bad(res, "An enrollment may appear only once in a submission.");
    try {
      const assignment = await staffAssignment(prisma, req.user.sub, req.params.assignmentId, req.user.role === "ADMIN");
      if (!assignment) return bad(res, "Primary teaching assignment not found.", 403);
      const requestedArm = clean(req.query.arm).toUpperCase() || null;
      const armError = validateEnrollmentArm(assignment.class?.name || (await prisma.class.findUnique({ where: { id: assignment.classId }, select: { name: true } }))?.name, requestedArm);
      if (armError) return bad(res, armError);
      const period = await prisma.resultPeriod.findUnique({ where: { id: req.params.periodId } });
      if (!period || period.sessionId !== assignment.sessionId) return bad(res, "Result period not found for this assignment.", 404);
      const assessmentPolicy = await periodAssessmentPolicy(prisma, period);
      if (period.settingsVersionId && entries.some(entry => (entry.attendance ?? "PRESENT") !== "ABSENT" && !CA_COMPONENTS.every(key => Object.hasOwn(entry, key)))) return bad(res, "Versioned result periods require all four CA components; aggregate-only entry is retained for historical periods only.");
      const validationError = entries.map(entry => validateEntry(entry, assessmentPolicy)).find(Boolean);
      if (validationError) return bad(res, validationError);
      const publication = await prisma.classResultPublication.findFirst({ where: { resultPeriodId: period.id, classId: assignment.classId } });
      if (publication) return bad(res, "This class term has already been published.", 409);
      const enrollments = await prisma.enrollment.findMany({ where: { id: { in: enrollmentIds }, classId: assignment.classId, sessionId: assignment.sessionId, status: ACTIVE_ENROLLMENT, ...(requestedArm ? { arm: requestedArm } : {}) }, select: { id: true, studentId: true, arm: true, student: { select: { status: true } } } });
      if (enrollments.some(row => row.student?.status === "INACTIVE")) return bad(res, "Archived or inactive student profiles cannot receive new result changes.", 409);
      if (enrollments.length !== enrollmentIds.length) return bad(res, "Every result must belong to an enrolled student in this assigned class and session.", 403);
      const registrations = await prisma.studentSubjectRegistration.findMany({ where: { classId: assignment.classId, sessionId: assignment.sessionId, term: period.term, status: "REGISTERED" } });
      if (registrations.length) {
        const allowedEnrollmentIds = new Set(registrations.filter(row => row.subjectId === assignment.subjectId).map(row => row.enrollmentId));
        if (enrollments.some(row => !allowedEnrollmentIds.has(row.id))) return bad(res, "A student can only receive scores for a subject registered to that enrollment and department.", 403);
      }
      const submission = await serializable(prisma, async tx => {
        if (await tx.classResultPublication.findFirst({ where: { resultPeriodId: period.id, classId: assignment.classId } })) return { published: true };
        const current = await getOrCreateSubmission(tx, assignment, period);
        if (current.status !== "DRAFT" && current.status !== "RETURNED") throw Object.assign(new Error("Submission is locked."), { code: "P2025" });
        const existingRows = await tx.studentSubjectResult.findMany({ where: { resultPeriodId: period.id, studentId: { in: enrollments.map(row => row.studentId) }, subjectId: assignment.subjectId } });
        const existingByEnrollment = new Map(existingRows.map(row => [row.enrollmentId, row]));
        const staleDraft = entries.some(entry => {
          if (!Object.hasOwn(entry, "expectedResultPresent")) return false;
          const existing = existingByEnrollment.get(entry.enrollmentId);
          if (Boolean(existing) !== Boolean(entry.expectedResultPresent)) return true;
          if (!existing || !entry.expectedResultUpdatedAt) return false;
          const expectedDate = new Date(entry.expectedResultUpdatedAt);
          return Number.isNaN(expectedDate.getTime()) || new Date(existing.updatedAt).toISOString() !== expectedDate.toISOString();
        });
        if (staleDraft) return { conflict: true };
        const resultVersions = [];
        for (const entry of entries) {
          const enrollment = enrollments.find(row => row.id === entry.enrollmentId);
          const existing = existingByEnrollment.get(entry.enrollmentId) || null;
          if (existing && existing.submissionId !== current.id) throw Object.assign(new Error("Duplicate student result."), { code: "P2002" });
          const attendance = entry.attendance ?? "PRESENT";
          const componentScores = Object.fromEntries(CA_COMPONENTS.map(key => [key, attendance === "ABSENT" ? null : entry[key] ?? null]));
          const allComponentsPresent = CA_COMPONENTS.every(key => componentScores[key] != null);
          const componentMode = CA_COMPONENTS.some(key => Object.hasOwn(entry, key));
          const legacyAggregate = attendance !== "ABSENT" && componentMode && !allComponentsPresent && existing ? existing.caScore : null;
          const caScore = attendance === "ABSENT" ? null : componentMode ? allComponentsPresent ? CA_COMPONENTS.reduce((sum, key) => sum + componentScores[key], 0) : legacyAggregate : entry.caScore ?? null;
          const examScore = attendance === "ABSENT" ? null : entry.examScore ?? null;
          const totalScore = caScore != null && examScore != null ? caScore + examScore : null;
          const calculated = { ...componentScores, caScore, examScore, totalScore, grade: gradeFor(totalScore, assessmentPolicy.gradeBoundaries) };
          const saved = await tx.studentSubjectResult.upsert({
            where: { resultPeriodId_studentId_subjectId: { resultPeriodId: period.id, studentId: enrollment.studentId, subjectId: assignment.subjectId } },
            create: { resultPeriodId: period.id, studentId: enrollment.studentId, enrollmentId: enrollment.id, classId: assignment.classId, sessionId: assignment.sessionId, subjectId: assignment.subjectId, submissionId: current.id, attendance, ...calculated },
            update: { enrollmentId: enrollment.id, submissionId: current.id, attendance, ...calculated }
          });
          resultVersions.push({ enrollmentId: enrollment.id, updatedAt: saved.updatedAt || null });
        }
        return { submission: await tx.resultSubmission.update({ where: { id: current.id }, data: { status: "DRAFT" } }), resultVersions };
      });
      if (submission.published) return bad(res, "This class term has already been published.", 409);
      if (submission.conflict) return bad(res, "Scores changed after this roster was opened. Reload the roster and compare the latest saved draft before retrying.", 409);
      return res.json({ ...submission.submission, resultVersions: submission.resultVersions || [] });
    } catch (error) { return fail(res, error, "RESULT DRAFT SAVE ERROR"); }
  });

  app.post("/api/teacher/results/assignments/:assignmentId/periods/:periodId/submit", ...teacherResultEntry, async (req, res) => {
    try {
      const assignment = await staffAssignment(prisma, req.user.sub, req.params.assignmentId, req.user.role === "ADMIN");
      if (!assignment) return bad(res, "Primary teaching assignment not found.", 403);
      const period = await prisma.resultPeriod.findUnique({ where: { id: req.params.periodId } });
      if (!period || period.sessionId !== assignment.sessionId) return bad(res, "Result period not found for this assignment.", 404);
      if (await prisma.classResultPublication.findFirst({ where: { resultPeriodId: period.id, classId: assignment.classId } })) return bad(res, "This class term has already been published.", 409);
      const enrollments = await prisma.enrollment.findMany({ where: { classId: assignment.classId, sessionId: assignment.sessionId, status: ACTIVE_ENROLLMENT }, select: { id: true, studentId: true } });
      const submitted = await serializable(prisma, async tx => {
        if (await tx.classResultPublication.findFirst({ where: { resultPeriodId: period.id, classId: assignment.classId } })) return { published: true };
        const submission = await getOrCreateSubmission(tx, assignment, period);
        if (submission.status !== "DRAFT" && submission.status !== "RETURNED") throw Object.assign(new Error("Submission is not editable."), { code: "P2025" });
        const rows = await tx.studentSubjectResult.findMany({ where: { submissionId: submission.id } });
        const byEnrollment = new Map(rows.map(row => [row.enrollmentId, row]));
        const incomplete = enrollments.filter(enrollment => {
          const row = byEnrollment.get(enrollment.id);
          return !row || (row.attendance === "PRESENT" && !hasCompleteScore(row));
        });
        if (incomplete.length) return { incomplete: incomplete.map(row => row.id) };
        const updated = await tx.resultSubmission.update({ where: { id: submission.id }, data: { status: "SUBMITTED" } });
        await tx.resultReview.create({ data: { submissionId: submission.id, actorId: req.user.sub, action: "SUBMITTED" } });
        return { submission: updated };
      });
      if (submitted.published) return bad(res, "This class term has already been published.", 409);
      if (submitted.incomplete) return bad(res, "Every enrolled student needs a complete score or an absent status before submission.", 409);
      return res.json(submitted.submission);
    } catch (error) { return fail(res, error, "RESULT SUBMIT ERROR"); }
  });

  app.get("/api/admin/results/submissions", auth, allow("ADMIN", "STAFF"), requirePermission("RESULTS_REVIEW"), async (req, res) => {
    const where = {};
    for (const key of ["resultPeriodId", "classId"]) if (req.query[key]) where[key] = req.query[key];
    if (req.query.status) {
      if (!["DRAFT", "SUBMITTED", "RETURNED", "APPROVED"].includes(req.query.status)) return bad(res, "Submission status is invalid.");
      where.status = req.query.status;
    }
    try { return res.json(await prisma.resultSubmission.findMany({ where, include: { subject: true, class: true, resultPeriod: { include: { session: true } }, teachingAssignment: { include: { staffProfile: { select: { fullName: true } } } }, reviews: { include: { actor: { select: { id: true, email: true } } }, orderBy: { createdAt: "asc" } } }, orderBy: { updatedAt: "desc" } })); }
    catch (error) { return fail(res, error, "RESULT REVIEW QUEUE ERROR"); }
  });

  app.post("/api/admin/results/submissions/:submissionId/review", auth, allow("ADMIN", "STAFF"), requirePermission("RESULTS_REVIEW"), async (req, res) => {
    const action = req.body?.action, reason = clean(req.body?.reason);
    if (!["RETURNED", "APPROVED"].includes(action)) return bad(res, "Review action must be RETURNED or APPROVED.");
    if (action === "RETURNED" && !reason) return bad(res, "A reason is required when returning a submission.");
    if (reason.length > 1000) return bad(res, "Reason must be at most 1000 characters.");
    try {
      const reviewed = await serializable(prisma, async tx => {
        const submission = await tx.resultSubmission.findUnique({ where: { id: req.params.submissionId } });
        if (!submission) return null;
        if (submission.status !== "SUBMITTED") return { conflict: true };
        if (await tx.classResultPublication.findFirst({ where: { resultPeriodId: submission.resultPeriodId, classId: submission.classId } })) return { conflict: true };
        let enrollments = [];
        if (action === "APPROVED") {
          const [period, activeEnrollments, rows] = await Promise.all([
            tx.resultPeriod.findUnique({ where: { id: submission.resultPeriodId } }),
            tx.enrollment.findMany({ where: { classId: submission.classId, sessionId: submission.sessionId, status: ACTIVE_ENROLLMENT }, select: { id: true, arm: true } }),
            tx.studentSubjectResult.findMany({ where: { submissionId: submission.id } })
          ]);
          enrollments = activeEnrollments;
          if (!period) return { conflict: true };
          const byEnrollment = new Map(rows.map(row => [row.enrollmentId, row]));
          const incomplete = enrollments.some(enrollment => {
            const row = byEnrollment.get(enrollment.id);
            return !row || (row.attendance === "PRESENT" && !hasCompleteScore(row));
          });
          if (incomplete) return { incomplete: true };
        }
        const updated = await tx.resultSubmission.update({ where: { id: submission.id }, data: { status: action } });
        await tx.resultReview.create({ data: { submissionId: submission.id, actorId: req.user.sub, action, reason: reason || null } });
        if (action === "APPROVED") {
          const approved = await tx.resultSubmission.findMany({ where: { resultPeriodId: submission.resultPeriodId, classId: submission.classId, subjectId: submission.subjectId, status: "APPROVED" } });
          const approvedIds = new Set(approved.map(item => item.id));
          const results = await tx.studentSubjectResult.findMany({ where: { resultPeriodId: submission.resultPeriodId, classId: submission.classId, subjectId: submission.subjectId } });
          const armByEnrollment = new Map(enrollments.map(enrollment => [enrollment.id, enrollment.arm || null]));
          const groups = new Map();
          for (const row of results) {
            const arm = armByEnrollment.get(row.enrollmentId) ?? null;
            if (!approvedIds.has(row.submissionId) || row.attendance !== "PRESENT" || row.totalScore == null || !armByEnrollment.has(row.enrollmentId)) continue;
            if (!groups.has(arm)) groups.set(arm, []);
            groups.get(arm).push(row);
          }
          const rankedIds = new Set();
          for (const ranked of groups.values()) {
            ranked.sort((a, b) => b.totalScore - a.totalScore);
            let previousScore = null, previousPosition = 0;
            for (let index = 0; index < ranked.length; index++) {
              const row = ranked[index];
              const position = row.totalScore === previousScore ? previousPosition : index + 1;
              previousScore = row.totalScore;
              previousPosition = position;
              rankedIds.add(row.id);
              await tx.studentSubjectResult.update({ where: { id: row.id }, data: { position } });
            }
          }
          for (const row of results) if (!rankedIds.has(row.id) && row.position != null) await tx.studentSubjectResult.update({ where: { id: row.id }, data: { position: null } });
        }
        return { submission: updated };
      });
      if (!reviewed) return bad(res, "Submission not found.", 404);
      if (reviewed.conflict) return bad(res, "Only unpublished submitted results can be reviewed.", 409);
      if (reviewed.incomplete) return bad(res, "The submission is missing scores or attendance for enrolled students.", 409);
      return res.json(reviewed.submission);
    } catch (error) { return fail(res, error, "RESULT REVIEW ERROR"); }
  });

  app.post("/api/admin/results/periods/:periodId/classes/:classId/publish", ...admin, async (req, res) => {
    try {
      const publication = await serializable(prisma, async tx => {
        const period = await tx.resultPeriod.findUnique({ where: { id: req.params.periodId } });
        if (!period) return { missingPeriod: true };
        const existing = await tx.classResultPublication.findFirst({ where: { resultPeriodId: period.id, classId: req.params.classId } });
        if (existing) return { existing };
        let requirements = await tx.classSubjectRequirement.findMany({ where: { classId: req.params.classId, sessionId: period.sessionId, OR: [{ term: null }, { term: period.term }] }, include: { exemptions: { where: { resultPeriodId: period.id } } } });
        const classRecord = await tx.class.findUnique({ where: { id: req.params.classId }, select: { id: true, name: true } });
        if (!classRecord) return { missingClass: true };
        const notOfferedSubjectIds = await getNotOfferedTc1SubjectIds(tx, { classId: classRecord.id, className: classRecord.name, sessionId: period.sessionId, term: period.term, subjectIds: requirements.map(row => row.subjectId) });
        requirements = filterNotOfferedTc1FirstTermRequirements(requirements, { className: classRecord.name, term: period.term, notOfferedSubjectIds });
        if (!requirements.length) return { unconfigured: true };
        const enrollments = await tx.enrollment.findMany({ where: { classId: req.params.classId, sessionId: period.sessionId, status: ACTIVE_ENROLLMENT }, select: { id: true } });
        const missing = [];
        for (const requirement of requirements) {
          if (requirement.exemptions.length) continue;
          // Approved work from a previous primary remains valid after an audited handoff.
          const submission = await tx.resultSubmission.findFirst({ where: { resultPeriodId: period.id, classId: req.params.classId, subjectId: requirement.subjectId, status: "APPROVED" } });
          if (!submission || submission.status !== "APPROVED") { missing.push(requirement.subjectId); continue; }
          const results = await tx.studentSubjectResult.findMany({ where: { submissionId: submission.id } });
          const byEnrollment = new Map(results.map(result => [result.enrollmentId, result]));
          if (enrollments.some(enrollment => {
            const result = byEnrollment.get(enrollment.id);
            return !result || (result.attendance === "PRESENT" && !hasCompleteScore(result));
          })) missing.push(requirement.subjectId);
        }
        if (missing.length) return { missing };
        const created = await tx.classResultPublication.create({ data: { resultPeriodId: period.id, classId: req.params.classId, publishedById: req.user.sub } });
        return { publication: created };
      });
      if (publication.missingPeriod) return bad(res, "Result period not found.", 404);
      if (publication.missingClass) return bad(res, "Class not found.", 404);
      if (publication.unconfigured) return bad(res, "Configure at least one required subject before publishing class results.", 409);
      if (publication.missing) return res.status(409).json({ error: "Required subjects are not approved or exempted.", missingSubjectIds: publication.missing });
      if (publication.existing) return bad(res, "Class results for this period are already published.", 409);
      return res.status(201).json(publication.publication);
    } catch (error) { return fail(res, error, "RESULT PUBLICATION ERROR"); }
  });

  app.get("/api/admin/results/periods/:periodId/classes/:classId/broadsheet", auth, allow("ADMIN", "STAFF"), requirePermission("RESULTS_REVIEW"), async (req, res) => {
    try {
      const requestedArm = clean(req.query.arm).toUpperCase() || null;
      const classRecord = requestedArm ? await prisma.class.findUnique({ where: { id: req.params.classId }, select: { name: true } }) : null;
      const armError = requestedArm ? validateEnrollmentArm(classRecord?.name, requestedArm) : null;
      if (armError) return bad(res, armError);
      const classTerm = await loadTermClassResults(prisma, { periodId: req.params.periodId, classId: req.params.classId, arm: requestedArm });
      if (!classTerm) return bad(res, "Result period or class not found.", 404);
      const requirements = [...new Map(classTerm.students.flatMap(student => student.results.map(result => [result.subjectId, { subjectId: result.subjectId, subject: { id: result.subjectId, name: result.subject } }]))).values()];
      return res.json({ period: classTerm.period, classId: req.params.classId, arm: requestedArm, published: classTerm.published, requirements, students: classTerm.students });
    } catch (error) { return fail(res, error, "RESULT BROADSHEET ERROR"); }
  });

  app.get("/api/student/results", auth, allow("STUDENT"), async (req, res) => {
    const requestedTerm = typeof req.query.term === "string" ? req.query.term.trim().toUpperCase() : "";
    const requestedSessionId = typeof req.query.sessionId === "string" ? req.query.sessionId.trim() : "";
    if (requestedTerm && !TERMS.has(requestedTerm)) return bad(res, "Term must be First, Second or Third.");
    try {
      const student = await prisma.student.findUnique({ where: { userId: req.user.sub }, select: { id: true } });
      if (!student) return bad(res, "Student profile not found.", 404);
      const results = await prisma.studentSubjectResult.findMany({
        where: { studentId: student.id, resultPeriod: { publications: { some: {} } } },
        include: { subject: { select: { id: true, name: true, code: true } }, resultPeriod: { include: { session: { select: { id: true, name: true } }, publications: true, settingsVersion: { select: { config: true } } } }, enrollment: { include: { class: { select: { id: true, name: true } } } } },
        orderBy: [{ resultPeriod: { session: { name: "desc" } } }, { subject: { name: "asc" } }]
      });
      const periodIds = [...new Set(results.map(result => result.resultPeriodId))];
      const classIds = [...new Set(results.map(result => result.enrollment.classId))];
      const exemptions = periodIds.length && classIds.length ? await prisma.resultSubjectExemption.findMany({ where: { resultPeriodId: { in: periodIds }, requirement: { classId: { in: classIds } } }, include: { requirement: { select: { classId: true, subjectId: true } } } }) : [];
      const ranked = new Map();
      for (const result of results) {
        const key = `${result.resultPeriodId}:${result.enrollment.classId}:${result.enrollment.arm || "MERGED"}`;
        if (!ranked.has(key)) ranked.set(key, await loadTermClassResults(prisma, { periodId: result.resultPeriodId, classId: result.enrollment.classId, arm: result.enrollment.arm || null }));
      }
      return res.json(results
        .filter(result => result.resultPeriod.publications.some(publication => publication.classId === result.enrollment.classId))
        .filter(result => !requestedSessionId || result.resultPeriod.sessionId === requestedSessionId)
        .filter(result => !requestedTerm || result.resultPeriod.term === requestedTerm)
        .map(result => ({
          term: result.resultPeriod.term,
          resultPolicies: result.resultPeriod.settingsVersion?.config?.resultPolicies || null,
          exemptSubjectIds: exemptions.filter(row => row.resultPeriodId === result.resultPeriodId && row.requirement.classId === result.enrollment.classId).map(row => row.requirement.subjectId),
          sessionId: result.resultPeriod.session.id,
          session: result.resultPeriod.session.name,
          class: result.enrollment.class,
          subject: result.subject,
          attendance: result.attendance,
          ca1Score: result.ca1Score,
          ca2Score: result.ca2Score,
          ca3Score: result.ca3Score,
          ca4Score: result.ca4Score,
          caScore: result.caScore,
          examScore: result.examScore,
          totalScore: result.totalScore,
          grade: result.grade,
          position: result.position,
          arm: result.enrollment.arm || null,
          overallPosition: ranked.get(`${result.resultPeriodId}:${result.enrollment.classId}:${result.enrollment.arm || "MERGED"}`)?.students.find(row => row.id === student.id)?.summary.overallPosition ?? null,
          overallPositionNumber: ranked.get(`${result.resultPeriodId}:${result.enrollment.classId}:${result.enrollment.arm || "MERGED"}`)?.students.find(row => row.id === student.id)?.summary.positionNumber ?? null,
          eligibleClassTotal: ranked.get(`${result.resultPeriodId}:${result.enrollment.classId}:${result.enrollment.arm || "MERGED"}`)?.students.find(row => row.id === student.id)?.summary.classSize ?? null
        })));
    } catch (error) { return fail(res, error, "STUDENT RESULT LIST ERROR"); }
  });
}
