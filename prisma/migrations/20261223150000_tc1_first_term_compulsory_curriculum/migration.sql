-- Exact catalogue entries are reused. No subject is created or renamed by this migration; the Admin curriculum preset reports missing mappings before applying requirements.
WITH official(name) AS (VALUES
  ('English Language'), ('Mathematics'), ('Civic Education'), ('Biology'), ('Physics'), ('Chemistry'),
  ('Digital Technology'), ('Further Mathematics'), ('RME'), ('Technical Drawing'), ('General Metal Work (GMW)'),
  ('Building Drawing'), ('Introduction to Building (IBC)'), ('Basic Electricity'), ('Plumbing and Pipe Fitting'),
  ('Bricks (BBC)'), ('Carpentry and Joinery'), ('Fashion & Design'), ('Motor Vehicle Mechanical Works'),
  ('Computer Craft Practice'), ('Electrical Installation'), ('Welding and Fabrication'), ('Economics')
)
INSERT INTO "ClassSubjectRequirement" ("id", "classId", "sessionId", "subjectId", "term", "departmentId", "scopeKey", "createdAt")
SELECT 'tc1_first_requirement_' || lower(replace(class."id", '-', '_')) || '_' || lower(replace(session."id", '-', '_')) || '_' || printf('%02d', row_number() OVER (PARTITION BY class."id", session."id" ORDER BY official.name)), class."id", session."id", subject."id", 'FIRST', NULL, 'TC1_FIRST_COMPULSORY', CURRENT_TIMESTAMP
FROM "Class" class
CROSS JOIN "Session" session
CROSS JOIN official
JOIN "Subject" subject ON subject."name" = official.name
WHERE upper(replace(class."name", ' ', '')) = 'TC1'
  AND NOT EXISTS (
    SELECT 1 FROM "ClassSubjectRequirement" existing
    WHERE existing."classId" = class."id" AND existing."sessionId" = session."id"
      AND existing."subjectId" = subject."id" AND existing."departmentId" IS NULL
      AND (existing."term" IS NULL OR existing."term" = 'FIRST')
  );
