export const IMAGE_STORAGE_UNAVAILABLE = "IMAGE_STORAGE_UNAVAILABLE";

export function imageStorageUnavailableError() {
  return Object.assign(new Error("Image storage is temporarily unavailable."), {
    code: IMAGE_STORAGE_UNAVAILABLE
  });
}

export function respondToImageStorageUnavailable(res, error, message = "Image uploads are temporarily unavailable.") {
  if (error?.code !== IMAGE_STORAGE_UNAVAILABLE) return false;
  res.status(503).json({ error: message });
  return true;
}
