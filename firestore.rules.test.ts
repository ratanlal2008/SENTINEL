import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const blueprintPath = path.resolve(process.cwd(), 'firebase-blueprint.json');

test('firestore.rules enforces all Eight Pillars and Dirty Dozen invariants', () => {
  const rules = fs.readFileSync(rulesPath, 'utf-8');
  const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf-8')) as {
    firestore: Record<string, unknown>;
  };

  // 1. Default deny catch-all
  assert.ok(rules.includes('match /{document=**}'));
  assert.ok(rules.includes('allow read, write: if false;'));

  // 2. Email verification required for admin and writes
  assert.ok(rules.includes('request.auth.token.email_verified == true'));

  // 3. Path variable ID poisoning guard
  assert.ok(rules.includes("id.matches('^[a-zA-Z0-9_\\\\-]+$')"));

  // 4. Every blueprint collection has an explicit match block
  for (const collectionPath of Object.keys(blueprint.firestore)) {
    const base = collectionPath.split('/')[1];
    assert.ok(rules.includes(`match /${base}/`), `Missing match block for collection /${base}`);
  }

  // 5. Validation helpers and affectedKeys().hasOnly() on updates
  assert.ok(rules.includes('isValidUserProfile(incoming())'));
  assert.ok(rules.includes('isValidIncident(incoming())'));
  assert.ok(rules.includes('isValidFixHistory(incoming())'));
  assert.ok(rules.includes('affectedKeys().hasOnly('));

  // 6. Strict server timestamps and immutable audit logs
  assert.ok(rules.includes('incoming().createdAt == request.time'));
  assert.ok(rules.includes('incoming().updatedAt == request.time'));
  assert.ok(rules.includes('allow update, delete: if false;'));

  // 7. No blanket signed-in list queries
  assert.ok(!/allow\s+list:\s*if\s+isSignedIn\(\)\s*;/.test(rules));
  assert.ok(!/allow\s+read:\s*if\s+isSignedIn\(\)\s*;/.test(rules));
});
