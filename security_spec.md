# Project Sentinel Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. Every document in `incidents`, `fixHistory`, `auditLogs`, and `settings` MUST belong to a verified authenticated user (`ownerId == request.auth.uid`) and use server timestamps (`request.time`).
2. User profiles in `/users/{userId}` contain PII (`email`) and are strictly readable only by the owner (`request.auth.uid == userId`) or a verified admin. Self-assigned `role: 'admin'` on creation is blocked for non-admin accounts, and `role` cannot be escalated on update.
3. Document IDs on all single-document operations (`get`, `create`, `update`, `delete`) must satisfy `isValidId(id)` (`<= 128` chars, `^[a-zA-Z0-9_\-]+$`).
4. `auditLogs` are append-only (updates and deletes denied for non-admins).
5. `fixHistory` records preserve permanent historical evidence (`delete` denied for non-admins; terminal outcomes locked for non-admins).
6. All `allow list` rules strictly evaluate `resource.data.ownerId == request.auth.uid || isAdmin()` without client delegation.
7. Every string field enforces explicit `.size()` boundaries synchronized verbatim with `firebase-blueprint.json`.

## 2. The Dirty Dozen Adversarial Payloads
1. **Unauthenticated read/write**: `auth == null` attempting `get` on `/incidents/INC-1`. -> MUST DENY.
2. **Unverified email admin spoof**: `auth.token.email == 'bluetech494@gmail.com'` with `email_verified == false`. -> MUST DENY.
3. **Self-assigned admin role on signup**: non-admin creating `/users/{uid}` with `role: 'admin'`. -> MUST DENY.
4. **Role privilege escalation on update**: engineer updating `/users/{uid}` changing `role` to `'admin'`. -> MUST DENY.
5. **Cross-user PII read**: user B reading `/users/userA`. -> MUST DENY.
6. **Shadow/Ghost field injection**: creating `/incidents/INC-2` with extra key `isApprovedBySystem: true`. -> MUST DENY.
7. **Owner spoofing**: user A creating `/incidents/INC-3` with `ownerId: 'userB'`. -> MUST DENY.
8. **ID poisoning**: creating `/incidents/<200-char-invalid-id!@#>` -> MUST DENY.
9. **Client timestamp forgery**: creating `/incidents/INC-4` with client-supplied `createdAt` != `request.time`. -> MUST DENY.
10. **Denial-of-Wallet oversized string**: creating `/incidents/INC-5` with `errorMessage` > 2000 chars. -> MUST DENY.
11. **Terminal state overwrite**: non-admin updating `/fixHistory/HIST-1` when `finalOutcome == 'VERIFIED'`. -> MUST DENY.
12. **Audit log tampering**: non-admin updating or deleting `/auditLogs/AUD-1`. -> MUST DENY.
