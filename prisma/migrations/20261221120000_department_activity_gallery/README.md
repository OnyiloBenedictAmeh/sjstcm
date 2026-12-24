# Retired department activity gallery migration

This migration previously failed in Neon before creating its expected table or
indexes. The activity gallery is retired; `Department.imageUrl` and the separate
school-wide `GalleryPhoto` feature remain supported.

The SQL is intentionally a no-op. Do not delete or rename this migration: doing
so would lose the local record of the failed migration and leave Neon migration
history inconsistent with the repository. After a fresh read-only preflight
confirms the failed attempt and confirms all expected gallery objects are absent,
recover the failed attempt with:

```powershell
npx.cmd prisma migrate resolve --rolled-back 20261221120000_department_activity_gallery
```

Then run the normal deployment command. Prisma will retry this migration as a
no-op and record a successful attempt without creating gallery schema objects:

```powershell
npx.cmd prisma migrate deploy
```

If any object exists or migration status differs from the preflight, stop and
reconcile the state before running either command.
