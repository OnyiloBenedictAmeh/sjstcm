-- Seed the approved common TC1 First Term curriculum for every existing session.
-- This reuses active Subject catalogue rows and fails before inserting if the
-- TC1 class, any session, or any approved catalogue match is missing/ambiguous.
DO $tc1_curriculum$
DECLARE
  tc1_class_count INTEGER;
  session_count INTEGER;
  invalid_subjects TEXT;
BEGIN
  SELECT COUNT(*) INTO tc1_class_count
  FROM "Class"
  WHERE upper(replace("name", ' ', '')) = 'TC1';
  IF tc1_class_count <> 1 THEN
    RAISE EXCEPTION 'TC1 First Term curriculum requires exactly one TC1 class; found %', tc1_class_count;
  END IF;

  SELECT COUNT(*) INTO session_count FROM "Session";
  IF session_count = 0 THEN
    RAISE EXCEPTION 'TC1 First Term curriculum requires at least one academic session; found none';
  END IF;

  WITH official("approvedName", "catalogueName", "sortOrder") AS (VALUES
    ('English Language', 'English Language', 1), ('Mathematics', 'Mathematics', 2),
    ('Civic Education', 'Civic Education', 3), ('Biology', 'Biology', 4),
    ('Physics', 'Physics', 5), ('Chemistry', 'Chemistry', 6),
    ('Digital Technology', 'Digital Technology', 7), ('Further Mathematics', 'Further Mathematics', 8),
    ('RME', 'RME', 9), ('Technical Drawing', 'Technical Drawing', 10),
    ('General Metal Work (GMW)', 'General Metal Work (GMW)', 11), ('Building Drawing', 'Building Drawing', 12),
    ('Introduction to Building (IBC)', 'Introduction to Building (IBC)', 13), ('Basic Electricity', 'Basic Electricity', 14),
    ('Plumbing and Pipe Fitting', 'Plumbing and Pipe Fitting', 15),
    ('Bricks (BBC)', 'BRICKS/ BLOCKS LAYING AND CONCRETING (BBC)', 16),
    ('Carpentry and Joinery', 'Carpentry and Joinery', 17), ('Fashion & Design', 'GARMENT MAKING', 18),
    ('Motor Vehicle Mechanical Works', 'Motor Vehicle Mechanical Works', 19),
    ('Computer Craft Practice', 'Computer Craft Practice', 20),
    ('Electrical Installation', 'ELECTRICAL INSTALLATION AND MAINTENANCE WORKS', 21),
    ('Welding and Fabrication', 'Welding and Fabrication', 22), ('Economics', 'Economics', 23)
  ), match_counts AS (
    SELECT official."approvedName", official."sortOrder", COUNT(subject."id") AS "matchCount"
    FROM official
    LEFT JOIN "Subject" subject
      ON subject."isActive" = TRUE
     AND lower(btrim(subject."name")) = lower(btrim(official."catalogueName"))
    GROUP BY official."approvedName", official."sortOrder"
  )
  SELECT string_agg("approvedName" || ' (' || "matchCount"::TEXT || ' active matches)', ', ' ORDER BY "sortOrder")
  INTO invalid_subjects
  FROM match_counts
  WHERE "matchCount" <> 1;

  IF invalid_subjects IS NOT NULL THEN
    RAISE EXCEPTION 'TC1 First Term curriculum requires exactly one active catalogue match per approved subject: %', invalid_subjects;
  END IF;

  WITH official("approvedName", "catalogueName", "sortOrder") AS (VALUES
    ('English Language', 'English Language', 1), ('Mathematics', 'Mathematics', 2),
    ('Civic Education', 'Civic Education', 3), ('Biology', 'Biology', 4),
    ('Physics', 'Physics', 5), ('Chemistry', 'Chemistry', 6),
    ('Digital Technology', 'Digital Technology', 7), ('Further Mathematics', 'Further Mathematics', 8),
    ('RME', 'RME', 9), ('Technical Drawing', 'Technical Drawing', 10),
    ('General Metal Work (GMW)', 'General Metal Work (GMW)', 11), ('Building Drawing', 'Building Drawing', 12),
    ('Introduction to Building (IBC)', 'Introduction to Building (IBC)', 13), ('Basic Electricity', 'Basic Electricity', 14),
    ('Plumbing and Pipe Fitting', 'Plumbing and Pipe Fitting', 15),
    ('Bricks (BBC)', 'BRICKS/ BLOCKS LAYING AND CONCRETING (BBC)', 16),
    ('Carpentry and Joinery', 'Carpentry and Joinery', 17), ('Fashion & Design', 'GARMENT MAKING', 18),
    ('Motor Vehicle Mechanical Works', 'Motor Vehicle Mechanical Works', 19),
    ('Computer Craft Practice', 'Computer Craft Practice', 20),
    ('Electrical Installation', 'ELECTRICAL INSTALLATION AND MAINTENANCE WORKS', 21),
    ('Welding and Fabrication', 'Welding and Fabrication', 22), ('Economics', 'Economics', 23)
  ), target_class AS (
    SELECT "id" FROM "Class" WHERE upper(replace("name", ' ', '')) = 'TC1'
  ), mapped AS (
    SELECT official."sortOrder", subject."id" AS "subjectId"
    FROM official
    JOIN "Subject" subject
      ON subject."isActive" = TRUE
     AND lower(btrim(subject."name")) = lower(btrim(official."catalogueName"))
  )
  INSERT INTO "ClassSubjectRequirement"
    ("id", "classId", "sessionId", "subjectId", "term", "departmentId", "scopeKey", "createdAt")
  SELECT 'tc1_first_requirement_' || lower(replace(target_class."id", '-', '_')) || '_'
         || lower(replace(session."id", '-', '_')) || '_' || lpad(mapped."sortOrder"::TEXT, 2, '0'),
         target_class."id", session."id", mapped."subjectId", 'FIRST', NULL,
         'TC1_FIRST_COMPULSORY', CURRENT_TIMESTAMP
  FROM target_class
  CROSS JOIN "Session" session
  CROSS JOIN mapped
  WHERE NOT EXISTS (
    SELECT 1
    FROM "ClassSubjectRequirement" existing
    WHERE existing."classId" = target_class."id"
      AND existing."sessionId" = session."id"
      AND existing."subjectId" = mapped."subjectId"
      AND existing."departmentId" IS NULL
      AND (existing."term" IS NULL OR existing."term" = 'FIRST')
  );
END
$tc1_curriculum$;
