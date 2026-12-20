import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  verifyPassword,
} from '../src/db/auth-service.js';
import {
  applicationWorkflowUpdateSchema,
  loginInputSchema,
  receiptInputSchema,
  registerInputSchema,
} from '../../../packages/contracts/src/auth.js';

test('scrypt password hashing and verification', async () => {
  const hash = await hashPassword('HackSangram2026!');
  assert.ok(hash.startsWith('scrypt$'));
  assert.ok(hash.length >= 20 && hash.length <= 512);
  assert.equal(await verifyPassword('HackSangram2026!', hash), true);
  assert.equal(await verifyPassword('WrongPassword123', hash), false);
});

test('session token generation and sha256 hashing', () => {
  const token = generateSessionToken();
  const digest = hashSessionToken(token);
  assert.equal(token.length, 64);
  assert.match(digest, /^[a-f0-9]{64}$/);
});

test('auth and receipt contracts validate expected payloads', () => {
  const reg = registerInputSchema.parse({
    name: 'Adipta Saha',
    email: 'ADIPTA@example.com',
    password: 'password123',
  });
  assert.equal(reg.email, 'adipta@example.com');
  assert.equal(reg.language, 'en');
  assert.equal(reg.scope, 'web');

  assert.throws(() => loginInputSchema.parse({ email: 'not-an-email', password: 'abc' }));

  const validHash = 'a'.repeat(64);
  const prepReceipt = receiptInputSchema.parse({
    kind: 'preparation',
    documentHashes: [validHash],
    workflowHash: validHash,
  });
  assert.equal(prepReceipt.kind, 'preparation');

  assert.throws(() =>
    receiptInputSchema.parse({
      kind: 'submitted_simulated',
      documentHashes: [validHash],
      workflowHash: validHash,
    }),
  );

  const wf = applicationWorkflowUpdateSchema.parse({
    revision: 1,
    status: 'review',
  });
  assert.equal(wf.status, 'review');
});
