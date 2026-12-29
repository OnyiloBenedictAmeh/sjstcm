import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { createLoginRateLimiter } from "../server/login-rate-limit.js";

test("login throttles repeated failures while successful logins do not consume the allowance", async t => {
  const app = express();
  app.use(express.json());
  app.post("/login", createLoginRateLimiter({ windowMs: 60_000, limit: 2 }), (req, res) => {
    if (!req.body?.identifier || !req.body?.password) return res.sendStatus(400);
    res.sendStatus(req.body?.success ? 200 : 401);
  });
  const server = createServer(app);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const login = success => fetch(`${origin}/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier: "person", password: "attempt", success })
  });
  const malformed = fetch(`${origin}/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier: "", password: "" })
  });

  assert.equal((await login(true)).status, 200);
  assert.equal((await malformed).status, 400);
  assert.equal((await login(false)).status, 401);
  assert.equal((await login(false)).status, 401);
  const limited = await login(false);
  assert.equal(limited.status, 429);
});
