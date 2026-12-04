import fs from "node:fs/promises";
import path from "node:path";
import { env } from "../config/env.js";
import { randomHex } from "../utils/helpers.js";
import { ApiError } from "../utils/ApiError.js";

function supabaseConfig() {
  const { supabaseUrl, supabaseServiceRoleKey, supabaseReportsBucket } = env;
  if (!supabaseUrl && !supabaseServiceRoleKey) return null;
  if (!supabaseUrl || !supabaseServiceRoleKey) {
    throw new ApiError(503, "report storage is not fully configured");
  }
  let parsedUrl;
  try {
    parsedUrl = new URL(supabaseUrl);
  } catch {
    throw new ApiError(503, "SUPABASE_URL must be the HTTPS project base URL, without /rest/v1 or query parameters");
  }
  const isLocalHttp = env.nodeEnv !== "production"
    && parsedUrl.protocol === "http:"
    && ["localhost", "127.0.0.1", "[::1]"].includes(parsedUrl.hostname);
  if (
    (parsedUrl.protocol !== "https:" && !isLocalHttp)
    || parsedUrl.pathname !== "/"
    || parsedUrl.search
    || parsedUrl.hash
    || parsedUrl.username
    || parsedUrl.password
  ) {
    throw new ApiError(503, "SUPABASE_URL must be the HTTPS project base URL, without /rest/v1 or query parameters");
  }
  return {
    baseUrl: parsedUrl.origin,
    key: supabaseServiceRoleKey,
    bucket: supabaseReportsBucket,
  };
}

function safeFileName(filePath) {
  return typeof filePath === "string"
    && filePath.length > 0
    && path.basename(filePath) === filePath
    && !filePath.includes("\\")
    && !filePath.includes("/");
}

function localFilePath(filePath) {
  if (!safeFileName(filePath)) throw new ApiError(500, "stored report file path is invalid");
  const root = path.resolve(env.uploadDir);
  const fullPath = path.resolve(root, filePath);
  return fullPath.startsWith(root + path.sep) ? fullPath : null;
}

function objectUrl(config, route, filePath) {
  if (!safeFileName(filePath)) throw new ApiError(500, "stored report file path is invalid");
  const bucket = encodeURIComponent(config.bucket);
  const objectName = encodeURIComponent(filePath);
  const routePrefix = route ? `${route}/` : "";
  return `${config.baseUrl}/storage/v1/object/${routePrefix}${bucket}/${objectName}`;
}

async function storageRequest(config, route, filePath, options = {}) {
  let response;
  try {
    const headers = {
      apikey: config.key,
      ...(config.key.startsWith("sb_secret_") ? {} : { Authorization: `Bearer ${config.key}` }),
      ...(options.contentType ? { "Content-Type": options.contentType } : {}),
      ...(options.method === "POST" ? { "x-upsert": "false" } : {}),
    };
    response = await fetch(objectUrl(config, route, filePath), {
      method: options.method ?? "GET",
      headers,
      ...(options.body ? { body: options.body } : {}),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (error) {
    console.error("Supabase report storage request failed:", error.message);
    throw new ApiError(503, "report storage is unavailable; please try again later");
  }

  if (response.status === 404 && options.allowMissing) return null;
  if (!response.ok) {
    const details = (await response.clone().text()).replace(/\s+/g, " ").slice(0, 300);
    console.error(`Supabase report storage returned HTTP ${response.status}${details ? `: ${details}` : ""}`);
    const isUpload = options.method === "POST";
    throw new ApiError(
      response.status === 404 && !isUpload ? 404 : 502,
      response.status === 404 && !isUpload
        ? "the selected report file is no longer available"
        : `report storage could not complete the request (HTTP ${response.status})`,
    );
  }
  return response;
}

async function readLocalFile(filePath) {
  const fullPath = localFilePath(filePath);
  if (!fullPath) throw new ApiError(500, "stored report file path is invalid");
  try {
    return await fs.readFile(fullPath);
  } catch (error) {
    if (error.code === "ENOENT") throw new ApiError(404, "the selected report file is no longer available");
    throw error;
  }
}

export async function storeReportFile(buffer, extension, mimeType) {
  const filePath = `${randomHex(16)}${extension}`;
  const config = supabaseConfig();
  if (!config) {
    if (env.isProduction) {
      throw new ApiError(503, "configure SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY on the backend, and create the private reports bucket");
    }
    await fs.mkdir(env.uploadDir, { recursive: true });
    await fs.writeFile(localFilePath(filePath), buffer, { flag: "wx", mode: 0o640 });
    return filePath;
  }

  await storageRequest(config, "", filePath, { method: "POST", contentType: mimeType, body: buffer });
  return filePath;
}

export async function readReportFile(filePath) {
  const config = supabaseConfig();
  if (config) {
    const response = await storageRequest(config, "authenticated", filePath, { allowMissing: true });
    if (response) return Buffer.from(await response.arrayBuffer());
  }
  return readLocalFile(filePath);
}

export async function reportFileSize(filePath) {
  const config = supabaseConfig();
  if (config) {
    const response = await storageRequest(config, "info", filePath, {
      method: "HEAD",
      allowMissing: true,
    });
    if (response) return Number(response.headers.get("content-length")) || 0;
  }

  const fullPath = localFilePath(filePath);
  if (!fullPath) return 0;
  try {
    return (await fs.stat(fullPath)).size;
  } catch (error) {
    if (error.code === "ENOENT") return 0;
    throw error;
  }
}

export async function removeReportFile(filePath) {
  const config = supabaseConfig();
  if (config) {
    await storageRequest(config, "", filePath, {
      method: "DELETE",
      allowMissing: true,
    });
  }

  const fullPath = localFilePath(filePath);
  if (fullPath) await fs.rm(fullPath, { force: true });
}
