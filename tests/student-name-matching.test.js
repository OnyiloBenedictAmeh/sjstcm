import test from "node:test";
import assert from "node:assert/strict";
import { duplicateOverrideIsRecorded, findExactStudentNameMatches, lockAndFindStudentNameMatches, normalizeStudentName, studentNameContainsNullByte } from "../server/student-name-matching.js";

const profile = (studentId, firstName, middleName, lastName, className) => ({ studentId, firstName, middleName, lastName, enrollments: [{ class: { name: className }, session: { name: "2026/2027" } }] });

test("duplicate matching trims, collapses spaces and ignores case across classes and sessions", () => {
  const existing = [profile("SJSTCM/0071", "ZEGE", "", "RAYMOND", "JSS 3")];
  assert.equal(normalizeStudentName({ firstName: " zege ", middleName: "", lastName: " raymond  " }), normalizeStudentName(existing[0]));
  assert.deepEqual(findExactStudentNameMatches(existing, { firstName: " zege ", middleName: "", lastName: " raymond  " }).map(row => row.studentId), ["SJSTCM/0071"]);
});

test("different first or middle names are siblings, not automatic duplicate blocks", () => {
  const existing = [profile("SJ-1", "Ada", "Grace", "Okafor", "JSS 1"), profile("SJ-2", "Ada", "", "Okafor", "JSS 2")];
  assert.deepEqual(findExactStudentNameMatches(existing, { firstName: "Ada", middleName: "Grace", lastName: "Okafor" }).map(row => row.studentId), ["SJ-1"]);
  assert.deepEqual(findExactStudentNameMatches(existing, { firstName: "Ada", middleName: "Joy", lastName: "Okafor" }), []);
  assert.deepEqual(findExactStudentNameMatches(existing, { firstName: "Ada", middleName: "", lastName: "Okafor" }).map(row => row.studentId), ["SJ-2"]);
});

test("an exact-name match proceeds only with a recorded Admin override reason", () => {
  const matches = [{ studentId: "SJSTCM/0071" }];
  assert.equal(duplicateOverrideIsRecorded(matches, ""), false);
  assert.equal(duplicateOverrideIsRecorded(matches, "Separate student, verified identity"), true);
  assert.equal(duplicateOverrideIsRecorded([], ""), true);
});

test("advisory lock key uses normalized, PostgreSQL-safe name data", async () => {
  let lockParameter;
  let lockResult;
  const tx = {
    async $queryRaw(strings, ...values) {
      assert.match(strings.join("?"), /SELECT \(pg_advisory_xact_lock\(hashtextextended\(\?, 0\)\) IS NULL\)::int AS "locked"/);
      lockParameter = values[0];
      lockResult = [{ locked: 1 }];
      return lockResult;
    },
    student: { async findMany() { return [profile("SJ-1", "Ada", "Grace", "Okafor", "JSS 1")]; } }
  };
  const matches = await lockAndFindStudentNameMatches(tx, { firstName: " ADA ", middleName: " Grace  ", lastName: "OKAFOR" });
  assert.equal(Number.isInteger(lockResult[0].locked), true, "the lock query returns a Prisma-supported integer scalar");
  assert.equal(typeof lockParameter, "string");
  assert.equal(lockParameter.includes("\u0000"), false);
  assert.deepEqual(matches.map(row => row.studentId), ["SJ-1"]);
  assert.deepEqual(JSON.parse(lockParameter), ["ada", "grace", "okafor"]);
});

test("different normalized names produce separate advisory-lock keys", async () => {
  const keys = [];
  const tx = {
    async $queryRaw(_strings, key) { keys.push(key); return [{ locked: 1 }]; },
    student: { async findMany() { return []; } }
  };
  await lockAndFindStudentNameMatches(tx, { firstName: "Ada", middleName: "Grace", lastName: "Okafor" });
  await lockAndFindStudentNameMatches(tx, { firstName: "Ada", middleName: "Joy", lastName: "Okafor" });
  assert.notEqual(keys[0], keys[1]);
});

test("null-byte names are rejected before they can reach a database parameter", () => {
  assert.equal(studentNameContainsNullByte({ firstName: "Ada\u0000Grace", lastName: "Okafor" }), true);
  assert.equal(studentNameContainsNullByte({ firstName: "Ada", middleName: "Grace", lastName: "Okafor" }), false);
});

test("concurrent exact-name creation serializes on the normalized advisory lock", async () => {
  const students = [];
  const tails = new Map();
  const makeTx = () => {
    let releaseLock;
    return {
      async $queryRaw(strings, key) {
        assert.match(strings.join("?"), /pg_advisory_xact_lock\(hashtextextended\(\?, 0\)\) IS NULL/);
        const previous = tails.get(key) || Promise.resolve();
        let release;
        const held = new Promise(resolve => { release = resolve; });
        tails.set(key, previous.then(() => held));
        await previous;
        releaseLock = release;
        return [{ locked: 1 }];
      },
      student: {
        async findMany() { return students.slice(); },
        async create({ data }) { const created = { ...data, studentId: `SJ-${students.length + 1}` }; students.push(created); return created; }
      },
      release() { releaseLock?.(); }
    };
  };
  const admit = async candidate => {
    const tx = makeTx();
    try {
      const matches = await lockAndFindStudentNameMatches(tx, candidate);
      if (matches.length) return "duplicate";
      await tx.student.create({ data: candidate });
      return "created";
    } finally { tx.release(); }
  };
  const results = await Promise.all([
    admit({ firstName: "Mina", middleName: "", lastName: "Bello" }),
    admit({ firstName: " mina ", middleName: "", lastName: "BELLO" })
  ]);
  assert.deepEqual(results.sort(), ["created", "duplicate"]);
  assert.equal(students.length, 1);
});
