import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";

const migrationDir = new URL("../prisma/migrations/", import.meta.url);

test("retired department activity migration is a safe no-op for rollback recovery", async () => {
  const bytes = await readFile(new URL("20261221120000_department_activity_gallery/migration.sql", migrationDir));
  assert.notDeepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  const sql = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  assert.match(sql, /Retired department activity gallery/);
  assert.doesNotMatch(sql, /\b(?:CREATE|ALTER|DROP)\s+(?:TABLE|INDEX|TYPE|SCHEMA)\b/i);
});

test("department cover and school gallery remain in the schema without the activity gallery model", async () => {
  const schema = await readFile(new URL("../prisma/schema.prisma", import.meta.url), "utf8");
  assert.match(schema, /model GalleryPhoto\s*\{/);
  assert.match(schema, /model Department\s*\{[\s\S]*?imageUrl\s+String\?[\s\S]*?\n\}/);
  assert.doesNotMatch(schema, /model DepartmentGalleryPhoto\s*\{/);
  assert.doesNotMatch(schema, /galleryPhotos\s+DepartmentGalleryPhoto/);
});

test("TC1 requirements reuse all approved catalogue entries and safe aliases", async () => {
  const sql = await readFile(new URL("20261223150000_tc1_first_term_compulsory_curriculum/migration.sql", migrationDir), "utf8");
  const approved = ["English Language", "Mathematics", "Civic Education", "Biology", "Physics", "Chemistry", "Digital Technology", "Further Mathematics", "RME", "Technical Drawing", "General Metal Work (GMW)", "Building Drawing", "Introduction to Building (IBC)", "Basic Electricity", "Plumbing and Pipe Fitting", "Bricks (BBC)", "Carpentry and Joinery", "Fashion & Design", "Motor Vehicle Mechanical Works", "Computer Craft Practice", "Electrical Installation", "Welding and Fabrication", "Economics"];
  for (const name of approved) assert.ok(sql.includes(`'${name}'`), `missing approved subject: ${name}`);
  assert.match(sql, /lower\(btrim\(subject\."name"\)\)\s*=\s*lower\(btrim\(official\."catalogueName"\)\)/i);
  assert.match(sql, /\('Bricks \(BBC\)', 'BRICKS\/ BLOCKS LAYING AND CONCRETING \(BBC\)', 16\)/);
  assert.match(sql, /\('Electrical Installation', 'ELECTRICAL INSTALLATION AND MAINTENANCE WORKS', 21\)/);
  assert.match(sql, /\('Fashion & Design', 'GARMENT MAKING', 18\)/);
  assert.match(sql, /lpad\(mapped\."sortOrder"::text, 2, '0'\)/i);
  assert.doesNotMatch(sql, /\bprintf\s*\(/i);
  assert.match(sql, /upper\(replace\("name", ' ', ''\)\) = 'TC1'/);
  assert.match(sql, /existing\."term" IS NULL OR existing\."term" = 'FIRST'/);
  assert.match(sql, /subject\."isActive" = TRUE/);
  assert.match(sql, /'FIRST:COMMON', CURRENT_TIMESTAMP/);
  assert.doesNotMatch(sql, /TC1_FIRST_COMPULSORY/);
  assert.doesNotMatch(sql, /INSERT INTO "(StudentSubjectResult|StudentSubjectRegistration|Result)"/i);
  assert.doesNotMatch(sql, /INSERT INTO "Subject"/i);
});

test("TC1 migration covers every existing session and fails before seeding on missing or ambiguous targets", async () => {
  const sql = await readFile(new URL("20261223150000_tc1_first_term_compulsory_curriculum/migration.sql", migrationDir), "utf8");
  const firstOfficialBlock = sql.match(/WITH official\([\s\S]*?\), match_counts/);
  assert.ok(firstOfficialBlock, "subject match validation CTE is present");
  assert.equal((firstOfficialBlock[0].match(/\('\w[^\n]*?, \d+\)/g) || []).length, 23);
  const officialRows = [...sql.matchAll(/\('([^']+)', '([^']+)', (\d+)\)/g)].map(match => match.slice(1));
  assert.equal(officialRows.length, 46, "validation and insertion use the same 23 approved rows");
  assert.deepEqual(officialRows.slice(0, 23), officialRows.slice(23));
  assert.match(sql, /DO \$tc1_curriculum\$/);
  assert.match(sql, /tc1_class_count <> 1/);
  assert.match(sql, /session_count = 0/);
  assert.match(sql, /"matchCount" <> 1/);
  assert.match(sql, /CROSS JOIN "Session"/);
  assert.doesNotMatch(sql, /session\."isCurrent"\s*=/i);
  assert.match(sql, /WHERE NOT EXISTS \([\s\S]*?existing\."departmentId" IS NULL[\s\S]*?existing\."term" IS NULL OR existing\."term" = 'FIRST'/);
  assert.doesNotMatch(sql, /INSERT INTO "(Student|Enrollment|StudentSubjectRegistration|StudentSubjectResult|Result|ResultCardPayment|User)"/i);
});

test("migrations in the requested range have ordered names and no invalid printf calls", async () => {
  const names = (await readdir(migrationDir)).filter(name => /^202612(21|22|23)/.test(name)).sort();
  const relevant = names.filter(name => name.slice(0, 14) >= "20261221120000" && name.slice(0, 14) <= "20261223180000");
  assert.ok(relevant.length > 0);
  assert.deepEqual(relevant, [...relevant].sort());
  for (const name of relevant) {
    const sql = await readFile(new URL(`${name}/migration.sql`, migrationDir), "utf8");
    assert.doesNotMatch(sql, /\bprintf\s*\(/i, `${name} contains non-PostgreSQL printf`);
  }
  const audit = await readFile(new URL("20261223120000_student_profile_audit/migration.sql", migrationDir), "utf8");
  const archive = await readFile(new URL("20261223170000_student_archive_workflow/migration.sql", migrationDir), "utf8");
  assert.match(audit, /StudentProfileAudit_studentId_fkey[\s\S]*?ON DELETE RESTRICT/);
  assert.match(archive, /StudentArchive_canonicalStudentId_fkey/);
  assert.match(archive, /FOREIGN KEY \("canonicalStudentId"\) REFERENCES "Student"\("id"\) ON DELETE RESTRICT/);
});
