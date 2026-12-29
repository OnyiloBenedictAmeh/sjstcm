import { createHash } from "node:crypto";
import { currentSchoolSettings, defaultReportSheet, defaultSchoolSettings, saveSettingsVersion, validateSettingsSection } from "./central-settings.js";
import { respondToImageStorageUnavailable } from "./blob-storage.js";

const errorResponse = (res, message, status = 400) => res.status(status).json({ error: message });
const imageUploadError = (res, error, label) => {
  if (error?.code === "LIMIT_FILE_SIZE") return errorResponse(res, "Image exceeds the 4 MB upload limit.", 413);
  if (error?.code?.startsWith("LIMIT_")) return errorResponse(res, "Upload one JPG, PNG or WebP image.", 400);
  console.error(`${label}:`, error);
  return errorResponse(res, "Upload one valid JPG, PNG or WebP image.", 400);
};
const signatureMatches = (buffer, mime) => {
  if (!buffer) return false;
  if (mime === "image/jpeg") return buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  if (mime === "image/png") return buffer.length > 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (mime === "image/webp") return buffer.length > 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP";
  return false;
};
const publicProfile = profile => ({
  schoolName: profile.name,
  abbreviation: profile.abbreviation,
  logoUrl: profile.logoUrl,
  address: profile.address,
  phone: profile.phone,
  email: profile.email,
  motto: profile.motto,
  colours: profile.colours,
  ...(profile.principalPublic && profile.principalName ? { principalName: profile.principalName, principalTitle: profile.principalTitle } : {})
});

export function registerSchoolSettingsRoutes(app, prisma, auth, allow, requirePermission, uploadTools) {
  const admin = [auth, allow("ADMIN"), requirePermission("SYSTEM_MANAGE")];
  app.get("/api/admin/settings", ...admin, async (req, res) => {
    try {
      const [version, sessions, subjects] = await Promise.all([
        currentSchoolSettings(prisma, req.user.sub),
        prisma.session.findMany({ orderBy: { name: "desc" }, select: { id: true, name: true, startDate: true, endDate: true, isCurrent: true } }),
        prisma.subject.findMany({ where: { isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true } })
      ]);
      return res.json({ revision: version.revision, versionId: version.id, settings: version.config, defaultReportSheet: defaultReportSheet(), sessions, subjects });
    } catch (error) { console.error("CENTRAL SETTINGS LOAD ERROR:", error); return errorResponse(res, "Unable to load central settings.", 500); }
  });
  app.get("/api/admin/settings/audit", ...admin, async (req, res) => {
    const section = typeof req.query.section === "string" ? req.query.section : undefined;
    try { return res.json(await prisma.schoolSettingsAudit.findMany({ where: section ? { section } : {}, include: { actor: { select: { id: true, email: true } }, version: { select: { revision: true } } }, orderBy: { createdAt: "desc" }, take: 100 })); }
    catch (error) { console.error("CENTRAL SETTINGS AUDIT ERROR:", error); return errorResponse(res, "Unable to load settings history.", 500); }
  });
  app.put("/api/admin/settings/:section", ...admin, async (req, res) => {
    const { section } = req.params, reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "", input = req.body?.settings;
    if (reason.length < 4 || reason.length > 1000) return errorResponse(res, "A change reason between 4 and 1000 characters is required.");
    try {
      const current = await currentSchoolSettings(prisma, req.user.sub);
      if (section === "schoolProfile" && input?.principalSignatureUrl !== current.config.schoolProfile?.principalSignatureUrl) {
        return errorResponse(res, "Principal signature changes must use the validated signature upload or removal action.");
      }
      const invalid = await validateSettingsSection(prisma, section, input);
      if (invalid) return errorResponse(res, invalid);
      const config = JSON.parse(JSON.stringify(current.config));
      config[section] = section === "schoolProfile"
        ? { ...input, principalSignatureSha256: current.config.schoolProfile?.principalSignatureSha256 || "" }
        : input;
      const version = await saveSettingsVersion(prisma, { actorUserId: req.user.sub, section, reason, config });
      return res.json({ revision: version.revision, versionId: version.id, settings: config[section] });
    } catch (error) { console.error("CENTRAL SETTINGS SAVE ERROR:", error); return errorResponse(res, error?.code === "P2002" ? "Settings changed concurrently. Reload and try again." : "Unable to save settings.", error?.code === "P2002" ? 409 : 500); }
  });

  if (uploadTools?.imageUpload) {
    app.post("/api/admin/settings/profile/logo", ...admin, (req, res, next) => {
      if (uploadTools?.imageUploadsAvailable === false) return errorResponse(res, "School logo uploads are temporarily unavailable.", 503);
      req.uploadType = "content";
      uploadTools.imageUpload.single("image")(req, res, async error => {
        if (error) return imageUploadError(res, error, "SCHOOL LOGO UPLOAD ERROR");
        if (!req.file) return errorResponse(res, "Choose a school logo image.");
        const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
        if (reason.length < 4 || reason.length > 1000) { await uploadTools.cleanupNewImage({ localPath: req.file.path }); return errorResponse(res, "A logo change reason between 4 and 1000 characters is required."); }
        let uploadedAsset = null;
        try {
          const bytes = req.file.buffer || await import("node:fs/promises").then(fs => fs.readFile(req.file.path));
          if (!signatureMatches(bytes, req.file.mimetype)) {
            await uploadTools.cleanupNewImage({ localPath: req.file.path });
            return errorResponse(res, "The logo must be a valid JPG, PNG or WebP image.");
          }
          const stored = uploadedAsset = await uploadTools.storeUploadedImage(req.file, "content", "public");
          const current = await currentSchoolSettings(prisma, req.user.sub), config = JSON.parse(JSON.stringify(current.config));
          config.schoolProfile.logoUrl = stored.photoUrl;
          const version = await saveSettingsVersion(prisma, { actorUserId: req.user.sub, section: "schoolProfile", reason, config });
          return res.json({ revision: version.revision, settings: config.schoolProfile });
      } catch (saveError) {
          console.error("SCHOOL LOGO SAVE ERROR:", saveError);
          if (uploadedAsset) await uploadTools.cleanupNewImage?.(uploadedAsset);
          else await uploadTools.cleanupNewImage?.({ localPath: req.file?.path });
          if (respondToImageStorageUnavailable(res, saveError, "School logo uploads are temporarily unavailable.")) return;
          if (["P2002", "P2034"].includes(saveError?.code)) return errorResponse(res, "School settings changed while the logo was being saved. The logo was not applied; reload settings and retry.", 409);
          return errorResponse(res, "Unable to save the school logo.", 500);
        }
      });
    });
    app.post("/api/admin/settings/profile/principal-signature", ...admin, (req, res, next) => {
      if (uploadTools?.imageUploadsAvailable === false) return errorResponse(res, "Principal signature uploads are temporarily unavailable.", 503);
      req.uploadType = "content";
      uploadTools.imageUpload.single("image")(req, res, async error => {
        if (error) return imageUploadError(res, error, "PRINCIPAL SIGNATURE UPLOAD ERROR");
        if (!req.file) return errorResponse(res, "Choose a principal signature image.");
        const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
        if (reason.length < 4 || reason.length > 1000) { await uploadTools.cleanupNewImage({ localPath: req.file.path }); return errorResponse(res, "A signature change reason between 4 and 1000 characters is required."); }
        let uploadedAsset = null;
        try {
          const bytes = req.file.buffer || await import("node:fs/promises").then(fs => fs.readFile(req.file.path));
          if (!signatureMatches(bytes, req.file.mimetype)) { await uploadTools.cleanupNewImage({ localPath: req.file.path }); return errorResponse(res, "The signature must be a valid JPG, PNG or WebP image."); }
          const digest = createHash("sha256").update(bytes).digest("hex");
          const current = await currentSchoolSettings(prisma, req.user.sub);
          const currentProfile = current.config.schoolProfile || {};
          if (currentProfile.principalSignatureUrl && currentProfile.principalSignatureSha256 === digest) {
            return res.json({ revision: current.revision, versionId: current.id, settings: currentProfile, unchanged: true });
          }
          uploadedAsset = await uploadTools.storeUploadedImage(req.file, "content", "public");
          const config = JSON.parse(JSON.stringify(current.config));
          config.schoolProfile.principalSignatureUrl = uploadedAsset.photoUrl;
          config.schoolProfile.principalSignatureSha256 = digest;
          const version = await saveSettingsVersion(prisma, { actorUserId: req.user.sub, section: "schoolProfile", reason, config });
          return res.json({ revision: version.revision, versionId: version.id, settings: config.schoolProfile, unchanged: false });
        } catch (saveError) {
          console.error("PRINCIPAL SIGNATURE SAVE ERROR:", saveError);
          if (uploadedAsset) await uploadTools.cleanupNewImage?.(uploadedAsset); else await uploadTools.cleanupNewImage?.({ localPath: req.file?.path });
          if (respondToImageStorageUnavailable(res, saveError, "Principal signature uploads are temporarily unavailable.")) return;
          if (["P2002", "P2034"].includes(saveError?.code)) return errorResponse(res, "School settings changed while the signature was being saved. The signature was not applied; reload settings and retry.", 409);
          return errorResponse(res, "Unable to save the principal signature.", 500);
        }
      });
    });
    app.post("/api/admin/settings/profile/principal-signature/remove", ...admin, async (req, res) => {
      const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
      if (reason.length < 4 || reason.length > 1000) return errorResponse(res, "A signature removal reason between 4 and 1000 characters is required.");
      try {
        const current = await currentSchoolSettings(prisma, req.user.sub), config = JSON.parse(JSON.stringify(current.config));
        config.schoolProfile.principalSignatureUrl = "";
        config.schoolProfile.principalSignatureSha256 = "";
        const version = await saveSettingsVersion(prisma, { actorUserId: req.user.sub, section: "schoolProfile", reason, config });
        return res.json({ revision: version.revision, settings: config.schoolProfile });
      } catch (error) { console.error("PRINCIPAL SIGNATURE REMOVE ERROR:", error); return errorResponse(res, "Unable to remove the principal signature.", 500); }
    });
  }

  app.get("/api/settings/public", async (_req, res) => {
    try {
      const current = await prisma.schoolSettingsCurrent.findUnique({ where: { id: "default" }, include: { version: true } });
      const profile = current?.version?.config?.schoolProfile || defaultSchoolSettings().schoolProfile;
      return res.set("Cache-Control", "public, max-age=300").json(publicProfile(profile));
    } catch { return errorResponse(res, "Unable to load public school settings.", 500); }
  });
}
