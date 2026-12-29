import rateLimit from "express-rate-limit";

export function createLoginRateLimiter(options = {}) {
  return rateLimit({
    windowMs: options.windowMs ?? 15 * 60 * 1000,
    limit: options.limit ?? 20,
    standardHeaders: true,
    legacyHeaders: false,
    skip: req => {
      const identifier = req.body?.identifier ?? req.body?.email;
      return typeof identifier !== "string" || !identifier.trim()
        || typeof req.body?.password !== "string" || !req.body.password;
    },
    skipSuccessfulRequests: true
  });
}
