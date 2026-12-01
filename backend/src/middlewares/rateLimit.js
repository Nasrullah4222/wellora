import { ApiError } from "../utils/ApiError.js";

const windows = new Map();
const cleanup = setInterval(() => {
  const now = Date.now();
  for (const [key, value] of windows) {
    if (value.resetAt <= now) windows.delete(key);
  }
}, 60_000);
cleanup.unref();

export function rateLimit({ limit, windowMs = 60_000, keyPrefix }) {
  return (req, _res, next) => {
    const identity = req.user?.id ?? req.ip;
    const key = `${keyPrefix}:${identity}`;
    const now = Date.now();
    const current = windows.get(key);
    if (!current || current.resetAt <= now) {
      windows.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    if (current.count >= limit) {
      return next(new ApiError(429, "Too many requests. Please try again shortly."));
    }
    current.count += 1;
    return next();
  };
}
