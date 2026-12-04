import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { env } from "../src/config/env.js";
import { readReportFile, removeReportFile, reportFileSize, storeReportFile } from "../src/services/reportStorage.js";

test("report storage uses private Supabase Storage and keeps legacy local files readable", async (t) => {
  const original = {
    uploadDir: env.uploadDir,
    nodeEnv: env.nodeEnv,
    supabaseUrl: env.supabaseUrl,
    supabaseServiceRoleKey: env.supabaseServiceRoleKey,
    supabaseReportsBucket: env.supabaseReportsBucket,
    fetch: globalThis.fetch,
  };
  const uploadDir = await fs.mkdtemp(path.join(os.tmpdir(), "wellora-report-storage-"));
  t.after(async () => {
    env.uploadDir = original.uploadDir;
    env.nodeEnv = original.nodeEnv;
    env.supabaseUrl = original.supabaseUrl;
    env.supabaseServiceRoleKey = original.supabaseServiceRoleKey;
    env.supabaseReportsBucket = original.supabaseReportsBucket;
    globalThis.fetch = original.fetch;
    await fs.rm(uploadDir, { recursive: true, force: true });
  });

  env.uploadDir = uploadDir;
  env.nodeEnv = "test";
  env.supabaseUrl = "";
  env.supabaseServiceRoleKey = "";

  const legacyBytes = Buffer.from("%PDF legacy report");
  const legacyPath = await storeReportFile(legacyBytes, ".pdf", "application/pdf");
  assert.deepEqual(await readReportFile(legacyPath), legacyBytes);
  assert.equal(await reportFileSize(legacyPath), legacyBytes.length);

  env.nodeEnv = "production";
  await assert.rejects(
    storeReportFile(legacyBytes, ".pdf", "application/pdf"),
    (error) => error.status === 503 && /SUPABASE_URL/.test(error.message),
  );
  env.nodeEnv = "test";

  env.supabaseUrl = "https://wellora-test.supabase.co";
  env.supabaseServiceRoleKey = "test-service-role-key";
  env.supabaseReportsBucket = "private-reports";
  const requests = [];
  let remoteFileMissing = false;
  globalThis.fetch = async (url, options) => {
    requests.push({ url: String(url), ...options });
    if (options.method === "POST") return new Response(null, { status: 200 });
    if (options.method === "HEAD") {
      if (remoteFileMissing) return new Response(null, { status: 404 });
      return new Response(null, { status: 200, headers: { "content-length": String(legacyBytes.length) } });
    }
    if (options.method === "DELETE") return new Response(null, { status: 200 });
    if (String(url).includes("/authenticated/")) {
      return remoteFileMissing
        ? new Response(null, { status: 404 })
        : new Response(legacyBytes, { status: 200 });
    }
    return new Response(null, { status: 404 });
  };

  remoteFileMissing = true;
  assert.deepEqual(await readReportFile(legacyPath), legacyBytes);
  assert.equal(await reportFileSize(legacyPath), legacyBytes.length);
  remoteFileMissing = false;

  const remotePath = await storeReportFile(legacyBytes, ".pdf", "application/pdf");
  assert.match(remotePath, /^[a-f0-9]{32}\.pdf$/);
  assert.deepEqual(await readReportFile(remotePath), legacyBytes);
  assert.equal(await reportFileSize(remotePath), legacyBytes.length);
  await removeReportFile(remotePath);

  const upload = requests.find((request) => request.method === "POST");
  assert.ok(upload);
  assert.match(upload.url, /\/storage\/v1\/object\/private-reports\//);
  assert.equal(upload.headers.Authorization, "Bearer test-service-role-key");
  assert.ok(requests.some((request) =>
    request.method === "GET"
      && request.url === `https://wellora-test.supabase.co/storage/v1/object/authenticated/private-reports/${remotePath}`));
  assert.ok(requests.some((request) =>
    request.method === "HEAD"
      && request.url === `https://wellora-test.supabase.co/storage/v1/object/info/private-reports/${remotePath}`));
  assert.ok(requests.some((request) =>
    request.method === "DELETE"
      && request.url === `https://wellora-test.supabase.co/storage/v1/object/private-reports/${remotePath}`));

  env.supabaseServiceRoleKey = "sb_secret_test";
  const secretPath = await storeReportFile(legacyBytes, ".pdf", "application/pdf");
  await removeReportFile(secretPath);
  const secretKeyUpload = requests.find((request) => request.url.endsWith(`/${secretPath}`) && request.method === "POST");
  assert.equal(secretKeyUpload.headers.apikey, "sb_secret_test");
  assert.equal(secretKeyUpload.headers.Authorization, undefined);

  const requestCount = requests.length;
  env.supabaseUrl = "postgresql://postgres:password@db.example.com:5432/postgres";
  await assert.rejects(
    storeReportFile(legacyBytes, ".pdf", "application/pdf"),
    (error) => error.status === 503 && /HTTPS project base URL/.test(error.message),
  );
  assert.equal(requests.length, requestCount);

  env.supabaseUrl = "https://wellora-test.supabase.co/rest/v1/";
  await assert.rejects(
    storeReportFile(legacyBytes, ".pdf", "application/pdf"),
    (error) => error.status === 503 && error.message.includes("without /rest/v1"),
  );
  assert.equal(requests.length, requestCount);

  env.supabaseUrl = "https://wellora-test.supabase.co";
  globalThis.fetch = async () => new Response(JSON.stringify({ message: "Bucket not found" }), {
    status: 400,
    headers: { "content-type": "application/json" },
  });
  const loggedErrors = [];
  const originalConsoleError = console.error;
  console.error = (...args) => loggedErrors.push(args.join(" "));
  try {
    await assert.rejects(
      storeReportFile(legacyBytes, ".pdf", "application/pdf"),
      (error) => error.status === 502 && error.message.includes("HTTP 400"),
    );
  } finally {
    console.error = originalConsoleError;
  }
  assert.ok(loggedErrors.some((message) => message.includes("Bucket not found")));
});
