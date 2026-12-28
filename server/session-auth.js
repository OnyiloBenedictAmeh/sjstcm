import jwt from "jsonwebtoken";

const COOKIE_OPTIONS = {
  httpOnly: true,
  path: "/",
  sameSite: "lax",
  secure: process.env.NODE_ENV === "production"
};

export function createAuthMiddleware(prisma, verify = (token, secret) => jwt.verify(token, secret)) {
  return async function auth(req, res, next) {
    res.set("Cache-Control", "private, no-store");
    const token = req.cookies?.school_token;
    if (!token) return res.status(401).json({ error: "Authentication required" });
    let claims;
    try { claims = verify(token, process.env.JWT_SECRET); }
    catch {
      res.clearCookie("school_token", COOKIE_OPTIONS);
      return res.status(401).json({ error: "Invalid or expired session" });
    }
    try {
      const user = await prisma.user.findUnique({
        where: { id: claims.sub },
        select: { id: true, email: true, role: true, isActive: true, mustChangePassword: true, sessionVersion: true }
      });
      if (!user || user.isActive === false || (claims.sessionVersion ?? 0) !== (user.sessionVersion ?? 0)) {
        res.clearCookie("school_token", COOKIE_OPTIONS);
        return res.status(401).json({ error: "This account or session is no longer active. Sign in again." });
      }
      req.user = { sub: user.id, role: user.role, email: user.email, mustChangePassword: user.mustChangePassword === true, sessionVersion: user.sessionVersion ?? 0, sessionExpiresAt: claims.exp ? claims.exp * 1000 : null };
      const allowedWhileChanging = req.path === "/api/auth/change-password" || req.path === "/api/auth/me";
      if (req.user.mustChangePassword && !allowedWhileChanging) return res.status(403).json({ error: "Change your temporary password before continuing.", code: "PASSWORD_CHANGE_REQUIRED" });
      return next();
    } catch (error) {
      console.error("AUTH SESSION LOOKUP ERROR:", error);
      return res.status(500).json({ error: "Unable to verify account status." });
    }
  };
}
