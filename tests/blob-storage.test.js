import test from "node:test";
import assert from "node:assert/strict";
import {
  BLOB_STORAGE_NOT_CONFIGURED,
  blobTokenFor,
  respondToBlobStorageConfigurationError
} from "../server/blob-storage.js";

test("private and public image operations select their separately configured tokens", () => {
  const env = {
    BLOB_READ_WRITE_TOKEN: "private-token",
    CLASS_BLOB_READ_WRITE_TOKEN: "public-token"
  };

  assert.equal(blobTokenFor("private", env), "private-token");
  assert.equal(blobTokenFor("public", env), "public-token");
});

test("a configured public token does not substitute for missing private storage", () => {
  assert.throws(
    () => blobTokenFor("private", { CLASS_BLOB_READ_WRITE_TOKEN: "public-token" }),
    error => error.code === BLOB_STORAGE_NOT_CONFIGURED && /Private image storage/.test(error.message)
  );
});

test("missing public storage is classified without exposing a token", () => {
  assert.throws(
    () => blobTokenFor("public", { BLOB_READ_WRITE_TOKEN: "private-token" }),
    error => error.code === BLOB_STORAGE_NOT_CONFIGURED && /Class image storage/.test(error.message)
  );
});

test("storage configuration failures become service-unavailable responses", () => {
  const response = {
    statusCode: null,
    payload: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.payload = payload; return this; }
  };
  const error = Object.assign(new Error("Private image storage is not configured."), { code: BLOB_STORAGE_NOT_CONFIGURED });

  assert.equal(respondToBlobStorageConfigurationError(response, error, "Photo storage is unavailable."), true);
  assert.equal(response.statusCode, 503);
  assert.deepEqual(response.payload, { error: "Photo storage is unavailable." });
  assert.equal(respondToBlobStorageConfigurationError(response, new Error("other failure"), "ignored"), false);
});
