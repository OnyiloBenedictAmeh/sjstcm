import test from "node:test";
import assert from "node:assert/strict";
import {
  IMAGE_STORAGE_UNAVAILABLE,
  imageStorageUnavailableError,
  respondToImageStorageUnavailable
} from "../server/blob-storage.js";

test("temporary image outage errors have a stable code and no storage details", () => {
  const error = imageStorageUnavailableError();
  assert.equal(error.code, IMAGE_STORAGE_UNAVAILABLE);
  assert.match(error.message, /temporarily unavailable/i);
  assert.doesNotMatch(error.message, /token|secret|blob/i);
});

test("temporary image outage becomes a service-unavailable response", () => {
  const response = {
    statusCode: null,
    payload: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.payload = payload; return this; }
  };
  const error = imageStorageUnavailableError();

  assert.equal(respondToImageStorageUnavailable(response, error, "Photo uploads are temporarily unavailable."), true);
  assert.equal(response.statusCode, 503);
  assert.deepEqual(response.payload, { error: "Photo uploads are temporarily unavailable." });
  assert.equal(respondToImageStorageUnavailable(response, new Error("other failure"), "ignored"), false);
});
