import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db, OperationType } from '../firebase';
import type { FixHistoryEntry, Incident, OperatingMode, RepairMode } from '../shared/types';

export interface FirestoreSyncResult {
  ok: boolean;
  skipped?: boolean;
  error?: string;
}

function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned || `doc_${Date.now()}`;
}

function isBootstrappedAdmin(): boolean {
  const user = auth.currentUser;
  return Boolean(
    user &&
      user.emailVerified &&
      user.email?.toLowerCase() === 'bluetech494@gmail.com'
  );
}

function logFirestoreSyncWarning(operation: OperationType, path: string, err: unknown): FirestoreSyncResult {
  const message = err instanceof Error ? err.message : String(err);
  console.warn(`[Sentinel:Firestore] ${operation} ${path} failed: ${message}`);
  return { ok: false, error: message };
}

/**
 * Syncs verified user profile while strictly respecting immutable createdAt & role rules.
 */
export async function syncUserProfileToFirestore(): Promise<FirestoreSyncResult> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return { ok: false, skipped: true };

  const uid = sanitizeId(user.uid);
  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);

  try {
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, {
        uid,
        email: (user.email ?? '').slice(0, 254),
        displayName: (user.displayName ?? 'Operator').slice(0, 120),
        role: isBootstrappedAdmin() ? 'admin' : 'engineer',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        displayName: (user.displayName ?? 'Operator').slice(0, 120),
        updatedAt: serverTimestamp(),
      });
    }
    return { ok: true };
  } catch (err) {
    return logFirestoreSyncWarning(OperationType.WRITE, path, err);
  }
}

/**
 * Persists an incident record to Firestore:
 * - Creates with full schema + createdAt/updatedAt when new
 * - Updates strictly allowed mutable fields (preserving createdAt) when already present
 */
export async function persistIncidentToFirestore(incident: Incident): Promise<FirestoreSyncResult> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return { ok: false, skipped: true };

  const id = sanitizeId(incident.id);
  const path = `incidents/${id}`;
  const ref = doc(db, 'incidents', id);
  const confidence = Math.max(0, Math.min(100, Math.round(incident.rca?.confidenceScore ?? 0)));
  const occurrenceCount = Math.max(1, Math.round(incident.occurrenceCount || 1));

  try {
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, {
        id,
        ownerId: sanitizeId(user.uid),
        mode: incident.mode,
        severity: incident.severity,
        status: incident.status,
        service: (incident.service || 'Backend').slice(0, 80),
        errorType: (incident.errorType || 'Application Error').slice(0, 120),
        errorMessage: (incident.errorMessage || 'Unknown error').slice(0, 2000),
        primaryRootCause: (incident.rca?.primaryRootCause ?? 'Pending analysis').slice(0, 2000),
        confidenceScore: confidence,
        occurrenceCount,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existingData = existing.data() as { status?: string; ownerId?: string };
      const canModify = isBootstrappedAdmin() || existingData.ownerId === sanitizeId(user.uid);
      if (!canModify || (!isBootstrappedAdmin() && existingData.status === 'VERIFIED')) {
        return { ok: true, skipped: true };
      }
      await updateDoc(ref, {
        status: incident.status,
        severity: incident.severity,
        primaryRootCause: (incident.rca?.primaryRootCause ?? 'Pending analysis').slice(0, 2000),
        confidenceScore: confidence,
        occurrenceCount,
        updatedAt: serverTimestamp(),
      });
    }
    return { ok: true };
  } catch (err) {
    return logFirestoreSyncWarning(OperationType.WRITE, path, err);
  }
}

/**
 * Persists a fix history record to Firestore while preserving createdAt and immutable fields.
 */
export async function persistFixHistoryToFirestore(entry: FixHistoryEntry): Promise<FirestoreSyncResult> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return { ok: false, skipped: true };

  const id = sanitizeId(entry.id);
  const path = `fixHistory/${id}`;
  const ref = doc(db, 'fixHistory', id);

  try {
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, {
        id,
        ownerId: sanitizeId(user.uid),
        incidentId: sanitizeId(entry.incidentId),
        mode: entry.mode,
        errorType: (entry.errorType || 'Application Error').slice(0, 120),
        rootCause: (entry.rootCause || 'Pending analysis').slice(0, 2000),
        repairAction: (entry.repairAction || 'Pending repair').slice(0, 500),
        agentResponsible: (entry.agentResponsible || 'HAWKEYE_AGENT').slice(0, 100),
        testResult: entry.testResult,
        deploymentStatus: entry.deploymentStatus,
        finalOutcome: (entry.finalOutcome || 'NEW').slice(0, 40),
        diffSummary: (entry.diffPreview || '').slice(0, 4000),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existingData = existing.data() as { finalOutcome?: string; ownerId?: string };
      const canModify = isBootstrappedAdmin() || existingData.ownerId === sanitizeId(user.uid);
      if (!canModify || (!isBootstrappedAdmin() && existingData.finalOutcome === 'VERIFIED')) {
        return { ok: true, skipped: true };
      }
      await updateDoc(ref, {
        rootCause: (entry.rootCause || 'Pending analysis').slice(0, 2000),
        repairAction: (entry.repairAction || 'Pending repair').slice(0, 500),
        testResult: entry.testResult,
        deploymentStatus: entry.deploymentStatus,
        finalOutcome: (entry.finalOutcome || 'NEW').slice(0, 40),
        diffSummary: (entry.diffPreview || '').slice(0, 4000),
        updatedAt: serverTimestamp(),
      });
    }
    return { ok: true };
  } catch (err) {
    return logFirestoreSyncWarning(OperationType.WRITE, path, err);
  }
}

export async function persistSettingsToFirestore(settings: {
  operatingMode: OperatingMode;
  defaultRepairMode: RepairMode;
  retentionDays: number;
  autoRollbackOnHealthFail: boolean;
}): Promise<FirestoreSyncResult> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return { ok: false, skipped: true };

  const uid = sanitizeId(user.uid);
  const path = `settings/${uid}`;
  const ref = doc(db, 'settings', uid);
  const retentionDays = Math.min(365, Math.max(7, Math.round(settings.retentionDays)));

  try {
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, {
        ownerId: uid,
        operatingMode: settings.operatingMode,
        defaultRepairMode: settings.defaultRepairMode,
        retentionDays,
        autoRollbackOnHealthFail: Boolean(settings.autoRollbackOnHealthFail),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        operatingMode: settings.operatingMode,
        defaultRepairMode: settings.defaultRepairMode,
        retentionDays,
        autoRollbackOnHealthFail: Boolean(settings.autoRollbackOnHealthFail),
        updatedAt: serverTimestamp(),
      });
    }
    return { ok: true };
  } catch (err) {
    return logFirestoreSyncWarning(OperationType.WRITE, path, err);
  }
}

export async function loadUserFixHistoryCountFromFirestore(): Promise<number> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return 0;
  const path = 'fixHistory';
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', sanitizeId(user.uid)),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.size;
  } catch (err) {
    logFirestoreSyncWarning(OperationType.LIST, path, err);
    return 0;
  }
}
