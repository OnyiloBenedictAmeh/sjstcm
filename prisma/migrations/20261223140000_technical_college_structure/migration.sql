-- Additive setup only: preserve all legacy class and department rows.
INSERT INTO "Class" ("id", "name", "createdAt", "updatedAt")
SELECT 'tc_class_' || lower("name"), "name", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM (VALUES ('TC1'), ('TC2'), ('TC3')) AS official("name")
WHERE NOT EXISTS (SELECT 1 FROM "Class" existing WHERE upper(replace(existing."name", ' ', '')) = official."name");

INSERT INTO "Department" ("id", "name", "createdAt")
SELECT 'official_' || lower(replace(replace("name", ' ', '_'), 'department', '')), "name", CURRENT_TIMESTAMP
FROM (VALUES
  ('Building Department'),
  ('Computer Department'),
  ('Electrical Department'),
  ('Fashion Design Department'),
  ('Motor Department'),
  ('Plumbing Department'),
  ('Carpentry Department'),
  ('Welding Department')
) AS official("name")
WHERE NOT EXISTS (SELECT 1 FROM "Department" existing WHERE existing."name" = official."name");
