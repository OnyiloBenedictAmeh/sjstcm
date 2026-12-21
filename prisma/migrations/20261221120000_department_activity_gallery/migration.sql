CREATE TABLE "DepartmentGalleryPhoto" (
  "id" TEXT NOT NULL,
  "departmentId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "caption" TEXT,
  "imageUrl" TEXT NOT NULL,
  "activityDate" TIMESTAMP(3) NOT NULL,
  "album" TEXT,
  "isPublished" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DepartmentGalleryPhoto_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "DepartmentGalleryPhoto_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "DepartmentGalleryPhoto_departmentId_isPublished_activityDate_idx" ON "DepartmentGalleryPhoto"("departmentId", "isPublished", "activityDate");
CREATE INDEX "DepartmentGalleryPhoto_departmentId_album_idx" ON "DepartmentGalleryPhoto"("departmentId", "album");
