import assert from "node:assert/strict";
import test, { after } from "node:test";
import { verifyMemberCode } from "../server/invites.ts";
import { USERS } from "../src/users.ts";

const previousCodes = process.env.UCL_MEMBER_CODES;
const codes = Object.fromEntries(USERS.map((name) => [name, `test-code-${name}`]));
process.env.UCL_MEMBER_CODES = JSON.stringify(codes);

after(() => {
  if (previousCodes === undefined) delete process.env.UCL_MEMBER_CODES;
  else process.env.UCL_MEMBER_CODES = previousCodes;
});

test("allows the same member code to sign in on multiple devices", () => {
  assert.doesNotThrow(() => verifyMemberCode("Shiuu", codes.Shiuu));
  assert.doesNotThrow(() => verifyMemberCode("Shiuu", codes.Shiuu));
});

test("rejects a code used with the wrong name or an incorrect code", () => {
  assert.throws(() => verifyMemberCode("Dev", codes.Shiuu), /Invalid name or friend code/);
  assert.throws(() => verifyMemberCode("Shiuu", "incorrect"), /Invalid name or friend code/);
});
