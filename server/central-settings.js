const TERMS = ["FIRST", "SECOND", "THIRD"];
const clone = value => value == null ? value : JSON.parse(JSON.stringify(value));
const text = value => typeof value === "string" ? value.trim() : "";
const reportSections = ["school", "period", "student", "results", "attendance", "performance", "domains", "comments", "signatures", "footer"];
const reportFields = [
  ["schoolLogo","School logo","school"],["schoolName","School name","school"],["abbreviation","Abbreviation","school"],["address","School address","school"],["contacts","Contact details","school"],["motto","Motto","school"],
  ["reportHeading","Report heading","period"],["session","Academic session","period"],["term","Term","period"],
  ["studentPhoto","Student photograph","student"],["studentName","Student name","student"],["studentId","Permanent student ID","student"],["class","Class","student"],["admissionDetails","Admission details","student"],
  ["daysPresent","Days present","attendance"],["daysAbsent","Days absent","attendance"],["totalSchoolDays","Total school days","attendance"],
  ["average","Average","performance"],["overallPosition","Overall position","performance"],["resultRemarks","Result remarks","performance"],
  ["affectiveAssessment","Affective assessment","domains"],["psychomotorAssessment","Psychomotor assessment","domains"],
  ["teacherComment","Form Master/class teacher comments","comments"],["principalComment","Principal/head teacher comments","comments"],
  ["principalName","Principal name","signatures"],["principalSignature","Principal signature","signatures"],
  ["footerText","Footer text","footer"]
];
const reportColumns = [["subject","Subject"],["caScore","CA (40)"],["examScore","Examination (60)"],["totalScore","Total (100)"],["grade","Grade"]];
export function defaultReportSheet() {
  return {
    pageLayout: "A4_PORTRAIT",
    heading: "OFFICIAL STUDENT REPORT SHEET",
    sections: reportSections.map((id, order) => ({ id, label: id.replace(/(^|[A-Z])/g, " $1").replace(/^./, x => x.toUpperCase()).trim(), visible: true, order: order + 1 })),
    fields: reportFields.map(([id,label,section], order) => ({ id,label,section,visible:true,order:order+1 })),
    columns: reportColumns.map(([id,label],order)=>({id,label,visible:true,order:order+1})),
    footerText: "This report contains results approved and published by the school.",
    customFields: []
  };
}
function normalizeReportSheet(value) {
  const source = value || defaultReportSheet(), supported = new Set(reportFields.map(row => row[0]));
  const fields = (source.fields || defaultReportSheet().fields).filter(field => supported.has(field.id)).sort((a,b) => a.order-b.order).map((field,index) => ({ ...field, order: index + 1 }));
  return { ...source, fields };
}
const DEFAULT_CONFIG = {
  schoolProfile: {
    name: "St. Joseph's Science and Technical College",
    abbreviation: "SJSTC",
    logoUrl: "/assets/images/logo.png",
    address: "Makurdi",
    phone: "",
    email: "",
    motto: "",
    principalName: "",
    principalTitle: "",
    principalSignatureUrl: "",
    principalSignatureSha256: "",
    principalPublic: false,
    colours: { navy: "#082b59", accent: "#0057b8", gold: "#f7c900" }
  },
  academic: { supportedTerms: TERMS, calendars: [] },
  assessment: { caMaxima: [10, 10, 10, 10], examinationMaximum: 60, totalMaximum: 100, gradeBoundaries: [{ grade: "A", minimum: 75 }, { grade: "B", minimum: 65 }, { grade: "C", minimum: 55 }, { grade: "D", minimum: 45 }, { grade: "E", minimum: 40 }, { grade: "F", minimum: 0 }] },
  promotion: { minimumAverage: 45, subjectRequirements: [], reviewSettings: { requireReason: true, allowOverride: true } },
  resultPolicies: { absent: null, exempt: null, incomplete: null, retake: null },
  finance: { price: 0, scope: "PER_TERM", paymentRequired: false, schoolAddress: "", receiptPrefix: "", receiptFooter: "" },
  assessmentDomains: [],
  reportSheet: defaultReportSheet()
};

export function defaultSchoolSettings() { return clone(DEFAULT_CONFIG); }

export async function currentSchoolSettings(prisma, actorUserId) {
  let current = await prisma.schoolSettingsCurrent.findUnique({ where: { id: "default" }, include: { version: true } });
  if (current) return { ...current.version, config: { ...current.version.config, schoolProfile: { ...DEFAULT_CONFIG.schoolProfile, ...current.version.config.schoolProfile }, reportSheet: normalizeReportSheet(current.version.config.reportSheet) } };
  const [finance, promotion] = await Promise.all([
    prisma.resultCardSettings.findUnique({ where: { id: "default" } }).catch(() => null),
    prisma.promotionPolicy.findUnique({ where: { id: "default" }, include: { subjectRequirements: true } }).catch(() => null)
  ]);
  const config = defaultSchoolSettings();
  if (finance) Object.assign(config.finance, { price: Number(finance.price), scope: finance.scope, paymentRequired: finance.paymentRequired, schoolAddress: finance.schoolAddress || "" });
  if (promotion) Object.assign(config.promotion, { minimumAverage: promotion.minimumAverage, subjectRequirements: promotion.subjectRequirements.map(row => ({ subjectId: row.subjectId, minimumScore: row.minimumScore })) });
  try {
    await prisma.$transaction(async tx => {
      const version = await tx.schoolSettingsVersion.create({ data: { revision: 1, config, createdById: actorUserId } });
      await tx.schoolSettingsCurrent.create({ data: { id: "default", versionId: version.id } });
      await tx.schoolSettingsAudit.create({ data: { versionId: version.id, actorUserId, section: "INITIAL", reason: "Initial central settings snapshot", before: {}, after: config } });
    }, { isolationLevel: "Serializable" });
  } catch (error) { if (error?.code !== "P2002" && error?.code !== "P2034") throw error; }
  current = await prisma.schoolSettingsCurrent.findUnique({ where: { id: "default" }, include: { version: true } });
  return current?.version ? { ...current.version, config: { ...current.version.config, schoolProfile: { ...DEFAULT_CONFIG.schoolProfile, ...current.version.config.schoolProfile }, reportSheet: normalizeReportSheet(current.version.config.reportSheet) } } : null;
}

async function syncLegacySettings(tx, section, config, actorUserId, reason) {
  if (section === "finance") {
    const before = await tx.resultCardSettings.upsert({ where: { id: "default" }, create: { id: "default" }, update: {} });
    const after = await tx.resultCardSettings.update({ where: { id: "default" }, data: { price: config.finance.price, scope: config.finance.scope, paymentRequired: config.finance.paymentRequired, schoolAddress: config.finance.schoolAddress || null, updatedByUserId: actorUserId } });
    await tx.resultCardSettingsAudit.create({ data: { actorUserId, reason, before: clone(before), after: clone(after) } });
  }
  if (section === "promotion") {
    const before = await tx.promotionPolicy.upsert({ where: { id: "default" }, create: { id: "default" }, update: {}, include: { subjectRequirements: true } });
    await tx.promotionSubjectRequirement.deleteMany({ where: { policyId: "default" } });
    await tx.promotionPolicy.update({ where: { id: "default" }, data: { minimumAverage: config.promotion.minimumAverage, updatedByUserId: actorUserId } });
    for (const item of config.promotion.subjectRequirements) await tx.promotionSubjectRequirement.create({ data: { policyId: "default", subjectId: item.subjectId, minimumScore: item.minimumScore } });
    const after = await tx.promotionPolicy.findUnique({ where: { id: "default" }, include: { subjectRequirements: true } });
    await tx.promotionPolicyAudit.create({ data: { actorUserId, reason, before: clone(before), after: clone(after) } });
  }
}

export async function saveSettingsVersion(prisma, { actorUserId, section, reason, config }) {
  const current = await currentSchoolSettings(prisma, actorUserId);
  const before = current.config;
  const version = await prisma.$transaction(async tx => {
    // Freeze pre-central periods against the policy that was active immediately
    // before this explicit change; later edits then apply only to future periods.
    if (tx.resultPeriod?.updateMany) await tx.resultPeriod.updateMany({ where: { settingsVersionId: null }, data: { settingsVersionId: current.id } });
    const created = await tx.schoolSettingsVersion.create({ data: { revision: current.revision + 1, config, createdById: actorUserId } });
    await tx.schoolSettingsCurrent.update({ where: { id: "default" }, data: { versionId: created.id } });
    await tx.schoolSettingsAudit.create({ data: { versionId: created.id, actorUserId, section, reason, before: clone(before), after: clone(config) } });
    await syncLegacySettings(tx, section, config, actorUserId, reason);
    return created;
  }, { isolationLevel: "Serializable" });
  return version;
}

const validDate = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
const validColor = value => /^#[0-9a-f]{6}$/i.test(value);
const boundedText = (value, max, optional = false) => typeof value === "string" && value.trim().length <= max && (optional || Boolean(value.trim()));

export async function validateSettingsSection(prisma, section, input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return "Provide a settings object.";
  if (section === "schoolProfile") {
    const p = input;
    for (const [key, max] of [["name", 160], ["abbreviation", 40], ["address", 300], ["phone", 80], ["email", 160], ["motto", 240], ["principalName", 160], ["principalTitle", 120]]) if (!boundedText(p[key], max, ["phone", "email", "motto", "principalName", "principalTitle"].includes(key))) return `${key} is missing or too long.`;
    if (p.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email)) return "School email is invalid.";
    if (!p.colours || !["navy", "accent", "gold"].every(key => validColor(p.colours[key]))) return "Enter six-digit hex values for navy, accent and gold colours.";
    if (typeof p.principalPublic !== "boolean") return "Principal visibility must be enabled or disabled explicitly.";
    if (typeof p.logoUrl !== "string" || p.logoUrl.length > 2048 || !(p.logoUrl.startsWith("/assets/images/") || p.logoUrl.startsWith("/uploads/content/") || /^https:\/\//i.test(p.logoUrl))) return "Logo must use an existing school asset, shared content upload, or HTTPS URL.";
    if (typeof p.principalSignatureUrl !== "string" || p.principalSignatureUrl.length > 2048 || (p.principalSignatureUrl && !(p.principalSignatureUrl.startsWith("/uploads/content/") || /^https:\/\//i.test(p.principalSignatureUrl)))) return "Principal signature must use a shared content upload or HTTPS URL.";
    if (p.principalSignatureSha256 !== undefined && p.principalSignatureSha256 !== "" && !/^[a-f0-9]{64}$/i.test(p.principalSignatureSha256)) return "Principal signature fingerprint is invalid.";
    return null;
  }
  if (section === "academic") {
    if (!Array.isArray(input.supportedTerms) || input.supportedTerms.length !== 3 || TERMS.some(term => !input.supportedTerms.includes(term))) return "The current result system supports First, Second and Third terms.";
    if (!Array.isArray(input.calendars) || input.calendars.length > 1000) return "Academic calendars must be a list.";
    const sessions = await prisma.session.findMany({ select: { id: true } });
    const sessionIds = new Set(sessions.map(row => row.id));
    const seen = new Set();
    for (const row of input.calendars) {
      const key = `${row.sessionId}:${row.term}`;
      if (!sessionIds.has(row.sessionId) || !TERMS.includes(row.term) || !validDate(row.startsOn) || !validDate(row.endsOn) || row.endsOn < row.startsOn || seen.has(key)) return "Each calendar entry needs a real session, unique term, and valid ordered dates.";
      seen.add(key);
    }
    return null;
  }
  if (section === "assessment") {
    const a = input;
    if (!Array.isArray(a.caMaxima) || a.caMaxima.length !== 4 || a.caMaxima.some(value => !Number.isInteger(value) || value < 1 || value > 10)) return "The four stored CA components must each have a maximum from 1 to 10.";
    if (!Number.isInteger(a.examinationMaximum) || a.examinationMaximum < 1 || a.examinationMaximum > 60 || a.totalMaximum !== a.caMaxima.reduce((sum, value) => sum + value, 0) + a.examinationMaximum || a.totalMaximum > 100) return "Total maximum must equal the four CA maximums plus the examination maximum, and remain within 100.";
    if (!Array.isArray(a.gradeBoundaries) || !a.gradeBoundaries.length || a.gradeBoundaries.some(row => !boundedText(row.grade, 12) || !Number.isInteger(row.minimum) || row.minimum < 0 || row.minimum > a.totalMaximum) || new Set(a.gradeBoundaries.map(row => row.grade)).size !== a.gradeBoundaries.length || new Set(a.gradeBoundaries.map(row => row.minimum)).size !== a.gradeBoundaries.length || !a.gradeBoundaries.some(row => row.minimum === 0)) return "Grade boundaries need unique labels and minimums, including a boundary at zero.";
    return null;
  }
  if (section === "promotion") {
    if (!Number.isFinite(input.minimumAverage) || input.minimumAverage < 0 || input.minimumAverage > 100 || !Array.isArray(input.subjectRequirements) || !input.reviewSettings || typeof input.reviewSettings.requireReason !== "boolean" || typeof input.reviewSettings.allowOverride !== "boolean") return "Promotion average, subject rules and review settings are invalid.";
    if (input.subjectRequirements.some(row => !boundedText(row.subjectId, 100) || !Number.isInteger(row.minimumScore) || row.minimumScore < 0 || row.minimumScore > 100) || new Set(input.subjectRequirements.map(row => row.subjectId)).size !== input.subjectRequirements.length) return "Subject pass rules need unique subjects and integer scores from 0 to 100.";
    const subjects = await prisma.subject.findMany({ where: { id: { in: input.subjectRequirements.map(row => row.subjectId) } }, select: { id: true } });
    if (subjects.length !== input.subjectRequirements.length) return "A subject pass rule refers to an unknown subject.";
    return null;
  }
  if (section === "resultPolicies") {
    const allowed = ["EXCLUDE_FROM_AVERAGE", "COUNT_AS_ZERO", "REVIEW_REQUIRED", "RETAKE_REQUIRED", "INCLUDE_IF_APPROVED"];
    for (const key of ["absent", "exempt", "incomplete", "retake"]) if (input[key] != null && !allowed.includes(input[key])) return `Unsupported ${key} handling policy.`;
    return null;
  }
  if (section === "finance") {
    if (!Number.isFinite(input.price) || input.price < 0 || input.price > 10000000 || (input.paymentRequired && input.price <= 0) || !["PER_TERM", "PER_SESSION"].includes(input.scope) || typeof input.paymentRequired !== "boolean" || !boundedText(input.schoolAddress || "", 300, true) || !boundedText(input.receiptPrefix || "", 24, true) || !boundedText(input.receiptFooter || "", 240, true)) return "Finance settings are invalid; a payment requirement needs a price above zero.";
    return null;
  }
  if (section === "assessmentDomains") {
    if (!Array.isArray(input) || input.length > 40) return "Assessment domains must be a list of at most 40 categories.";
    const keys = new Set();
    for (const domain of input) {
      if (!["AFFECTIVE", "PSYCHOMOTOR"].includes(domain.type) || !boundedText(domain.name, 100) || !Array.isArray(domain.criteria) || !domain.criteria.length || domain.criteria.length > 40 || domain.criteria.some(item => !boundedText(item, 120)) || !Array.isArray(domain.scale) || !domain.scale.length || domain.scale.length > 20 || domain.scale.some(item => !Number.isFinite(item.score) || item.score < 0 || item.score > 100 || !boundedText(item.label, 80)) || new Set(domain.scale.map(item => item.score)).size !== domain.scale.length) return "Each domain needs a name, criteria and unique scale values from 0 to 100.";
      const key = `${domain.type}:${domain.name.toLowerCase()}`;
      if (keys.has(key)) return "Assessment domain names must be unique within each domain type.";
      keys.add(key);
    }
    return null;
  }
  if (section === "reportSheet") {
    if (!input || !["A4_PORTRAIT","A4_LANDSCAPE"].includes(input.pageLayout) || !boundedText(input.heading,120) || !Array.isArray(input.sections) || !Array.isArray(input.fields) || !Array.isArray(input.columns) || !Array.isArray(input.customFields) || !boundedText(input.footerText, 500, true)) return "Report sheet layout is invalid.";
    const validOrdered = (rows, ids, labelMax) => rows.length === ids.length && new Set(rows.map(row => row.id)).size === rows.length && new Set(rows.map(row => row.order)).size === rows.length && rows.every(row => ids.includes(row.id) && boundedText(row.label, labelMax) && typeof row.visible === "boolean" && Number.isInteger(row.order) && row.order >= 1 && row.order <= rows.length);
    if (!validOrdered(input.sections, reportSections, 80) || !validOrdered(input.fields, reportFields.map(row => row[0]), 120) || input.fields.some(field => field.section !== reportFields.find(row => row[0] === field.id)?.[2]) || !validOrdered(input.columns, reportColumns.map(row => row[0]), 80)) return "Report sections, fields and table columns must use supported IDs, labels, visibility values and unique display positions.";
    if (input.customFields.length > 20 || input.customFields.some((field,index) => !boundedText(field.id,40) || !/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(field.id) || !boundedText(field.label,120) || !reportSections.some(section => section.id === field.section) || typeof field.visible !== "boolean" || !Number.isInteger(field.order) || field.order < 1 || field.order > 20) || new Set(input.customFields.map(field=>field.id)).size !== input.customFields.length) return "Additional fields must have unique safe IDs, labels, supported sections and display positions.";
    return null;
  }
  return "Unknown settings section.";
}
