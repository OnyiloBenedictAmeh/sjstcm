export const BLOB_STORAGE_NOT_CONFIGURED = "BLOB_STORAGE_NOT_CONFIGURED";

export function blobTokenFor(access, env = process.env) {
  const name = access === "private"
    ? "BLOB_READ_WRITE_TOKEN"
    : "CLASS_BLOB_READ_WRITE_TOKEN";
  const token = env[name];

  if (!token) {
    const error = new Error(
      access === "private"
        ? "Private image storage is not configured."
        : "Class image storage is not configured."
    );
    error.code = BLOB_STORAGE_NOT_CONFIGURED;
    throw error;
  }

  return token;
}

export function respondToBlobStorageConfigurationError(res, error, message) {
  if (error?.code !== BLOB_STORAGE_NOT_CONFIGURED) return false;
  res.status(503).json({ error: message });
  return true;
}
