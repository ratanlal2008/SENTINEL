import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, backup } from 'node:sqlite';
import { redactSensitiveData } from '../core/redaction';
import type {
  AgentFeedbackRecord,
  HealthIndicatorsSnapshot,
  IncidentMemoryRecord,
  IncidentRelationshipRecord,
  LearningAgentCharts,
  LearningAgentConfig,
  LearningAgentMetrics,
  LearningInsightRecord,
  OperatingMode,
  RecoveryAttemptRecord,
  RecoveryEffectivenessRecord,
  RecoveryVerificationOutcome,
  Severity,
  SimilarityMatchTier,
  SqliteBackupSummary,
} from '../../shared/types';

export interface UpsertIncidentMemoryInput {
  incidentId: string;
  mode: OperatingMode;
  projectId?: string;
  incidentTimestamp: string;
  serviceIdentifier: string;
  incidentType: string;
  errorCategory: string;
  errorSeverity: Severity;
  cpuUsage?: number | null;
  memoryUsage?: number | null;
  errorLogs: string;
  stackTrace?: string | null;
  identifiedRootCause?: string | null;
  rootCauseConfidence?: number | null;
  recommendedRecovery?: string | null;
  recoveryActionPerformed?: string | null;
  recoveryOutcome?: RecoveryVerificationOutcome | 'PENDING' | 'NOT_ATTEMPTED';
  recoveryDurationSec?: number | null;
  verificationResult?: string | null;
  agentExecutionDetails?: string | null;
  softwareVersion?: string | null;
  infrastructureContext?: string | null;
}

export interface RecordRecoveryFeedbackInput {
  incidentId: string;
  mode: OperatingMode;
  projectId?: string;
  recoveryMethod: string;
  recommendedBy: string;
  executedBy: string;
  executionSucceeded: boolean;
  verificationOutcome: RecoveryVerificationOutcome;
  durationSec?: number | null;
  preHealth?: HealthIndicatorsSnapshot | null;
  postHealth?: HealthIndicatorsSnapshot | null;
  failureReasons?: string[];
  verificationSummary: string;
  sourceAgent: string;
  healthImproved: boolean;
  failureAnalysis?: string | null;
  alternativeSuggested?: string | null;
  agentExecutionDetails?: string | null;
}

export interface LearningAuditRecord {
  id: number;
  timestamp: string;
  actor: string;
  role: string;
  action: string;
  targetId: string;
  mode: OperatingMode;
  projectId: string;
  details: string;
}

const DEFAULT_DB_DIR = path.resolve(process.cwd(), '.sentinel-data');
const DEFAULT_DB_PATH = path.join(DEFAULT_DB_DIR, 'sentinel_memory.sqlite');

export function sanitizeProjectId(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') return 'default';
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 64);
  return cleaned.length > 0 ? cleaned : 'default';
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function clampPercent(val: number | null | undefined): number | null {
  if (val === null || val === undefined || !Number.isFinite(val)) return null;
  return Math.max(0, Math.min(100, Math.round(val * 100) / 100));
}

function redactText(val: string | null | undefined, maxLen = 8000): string {
  if (!val) return '';
  const { redactedText } = redactSensitiveData(val);
  return redactedText.slice(0, maxLen);
}

function isFinalOutcome(
  outcome: RecoveryVerificationOutcome | 'PENDING' | 'NOT_ATTEMPTED'
): outcome is RecoveryVerificationOutcome {
  return (
    outcome === 'SUCCESSFUL' ||
    outcome === 'PARTIALLY_SUCCESSFUL' ||
    outcome === 'FAILED' ||
    outcome === 'INCONCLUSIVE'
  );
}

export class OperationalMemoryDB {
  private db: DatabaseSync;
  private readonly dbPath: string;
  private readonly backupDir: string;

  constructor(customDbPath?: string) {
    this.dbPath = customDbPath || process.env.SENTINEL_SQLITE_PATH || DEFAULT_DB_PATH;
    const parentDir = path.dirname(this.dbPath);
    if (!fs.existsSync(parentDir)) {
      fs.mkdirSync(parentDir, { recursive: true });
    }
    this.backupDir = path.join(parentDir, 'backups');
    if (!fs.existsSync(this.backupDir)) {
      fs.mkdirSync(this.backupDir, { recursive: true });
    }

    this.db = new DatabaseSync(this.dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.initializeSchema();
  }

  public getDbPath(): string {
    return this.dbPath;
  }

  public close(): void {
    try {
      this.db.close();
    } catch {
      // Ignore already-closed errors
    }
  }

  private runInTransaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // Ignore rollback failure if connection aborted
      }
      throw err;
    }
  }

  private initializeSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS incident_memory (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        incident_id TEXT NOT NULL UNIQUE,
        mode TEXT NOT NULL CHECK (mode IN ('DEMO', 'LIVE')),
        project_id TEXT NOT NULL DEFAULT 'default',
        incident_timestamp TEXT NOT NULL,
        service_identifier TEXT NOT NULL,
        incident_type TEXT NOT NULL,
        error_category TEXT NOT NULL,
        error_severity TEXT NOT NULL CHECK (error_severity IN ('CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFORMATIONAL')),
        cpu_usage REAL CHECK (cpu_usage IS NULL OR (cpu_usage >= 0 AND cpu_usage <= 100)),
        memory_usage REAL CHECK (memory_usage IS NULL OR (memory_usage >= 0 AND memory_usage <= 100)),
        error_logs TEXT NOT NULL,
        stack_trace TEXT,
        identified_root_cause TEXT,
        root_cause_confidence REAL CHECK (root_cause_confidence IS NULL OR (root_cause_confidence >= 0 AND root_cause_confidence <= 100)),
        recommended_recovery TEXT,
        recovery_action_performed TEXT,
        recovery_outcome TEXT NOT NULL DEFAULT 'NOT_ATTEMPTED'
          CHECK (recovery_outcome IN ('SUCCESSFUL', 'PARTIALLY_SUCCESSFUL', 'FAILED', 'INCONCLUSIVE', 'PENDING', 'NOT_ATTEMPTED')),
        recovery_duration_sec REAL CHECK (recovery_duration_sec IS NULL OR recovery_duration_sec >= 0),
        verification_result TEXT,
        agent_execution_details TEXT,
        software_version TEXT,
        infrastructure_context TEXT,
        outcome_locked INTEGER NOT NULL DEFAULT 0 CHECK (outcome_locked IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_incident_memory_mode_project_ts
        ON incident_memory (mode, project_id, incident_timestamp DESC);
      CREATE INDEX IF NOT EXISTS idx_incident_memory_type
        ON incident_memory (mode, project_id, incident_type);
      CREATE INDEX IF NOT EXISTS idx_incident_memory_service
        ON incident_memory (mode, project_id, service_identifier);
      CREATE INDEX IF NOT EXISTS idx_incident_memory_outcome
        ON incident_memory (mode, project_id, recovery_outcome);

      CREATE TABLE IF NOT EXISTS recovery_attempts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        incident_id TEXT NOT NULL,
        mode TEXT NOT NULL CHECK (mode IN ('DEMO', 'LIVE')),
        project_id TEXT NOT NULL DEFAULT 'default',
        attempt_number INTEGER NOT NULL CHECK (attempt_number >= 1),
        recovery_method TEXT NOT NULL,
        recommended_by TEXT NOT NULL,
        executed_by TEXT NOT NULL,
        execution_succeeded INTEGER NOT NULL CHECK (execution_succeeded IN (0, 1)),
        verification_outcome TEXT NOT NULL
          CHECK (verification_outcome IN ('SUCCESSFUL', 'PARTIALLY_SUCCESSFUL', 'FAILED', 'INCONCLUSIVE')),
        duration_sec REAL CHECK (duration_sec IS NULL OR duration_sec >= 0),
        pre_health_json TEXT,
        post_health_json TEXT,
        failure_reasons_json TEXT NOT NULL DEFAULT '[]',
        verification_summary TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (incident_id) REFERENCES incident_memory(incident_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_recovery_attempts_incident
        ON recovery_attempts (incident_id, attempt_number DESC);
      CREATE INDEX IF NOT EXISTS idx_recovery_attempts_mode_project
        ON recovery_attempts (mode, project_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS learning_insights (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        mode TEXT NOT NULL CHECK (mode IN ('DEMO', 'LIVE')),
        project_id TEXT NOT NULL DEFAULT 'default',
        insight_key TEXT NOT NULL,
        insight_type TEXT NOT NULL CHECK (insight_type IN (
          'RECURRING_ROOT_CAUSE',
          'SUCCESSFUL_RECOVERY_PATTERN',
          'FAILED_RECOVERY_WARNING',
          'SYSTEM_BEHAVIOR_CHANGE',
          'IMPROVED_STRATEGY'
        )),
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        incident_type TEXT NOT NULL,
        root_cause TEXT,
        recovery_method TEXT,
        supporting_incident_ids_json TEXT NOT NULL DEFAULT '[]',
        sample_size INTEGER NOT NULL DEFAULT 0,
        success_rate_pct REAL,
        confidence_note TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (mode, project_id, insight_key)
      );

      CREATE INDEX IF NOT EXISTS idx_learning_insights_mode_project
        ON learning_insights (mode, project_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS incident_relationships (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        mode TEXT NOT NULL CHECK (mode IN ('DEMO', 'LIVE')),
        project_id TEXT NOT NULL DEFAULT 'default',
        source_incident_id TEXT NOT NULL,
        related_incident_id TEXT NOT NULL,
        similarity_score REAL NOT NULL CHECK (similarity_score >= 0 AND similarity_score <= 100),
        match_tier TEXT NOT NULL CHECK (match_tier IN ('EXACT', 'PARTIAL', 'WEAK')),
        explanation TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE (source_incident_id, related_incident_id),
        FOREIGN KEY (source_incident_id) REFERENCES incident_memory(incident_id) ON DELETE CASCADE,
        FOREIGN KEY (related_incident_id) REFERENCES incident_memory(incident_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_incident_relationships_source
        ON incident_relationships (source_incident_id, similarity_score DESC);
      CREATE INDEX IF NOT EXISTS idx_incident_relationships_mode_project
        ON incident_relationships (mode, project_id);

      CREATE TABLE IF NOT EXISTS agent_feedback (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        incident_id TEXT NOT NULL,
        attempt_id INTEGER,
        mode TEXT NOT NULL CHECK (mode IN ('DEMO', 'LIVE')),
        project_id TEXT NOT NULL DEFAULT 'default',
        source_agent TEXT NOT NULL,
        verification_outcome TEXT NOT NULL
          CHECK (verification_outcome IN ('SUCCESSFUL', 'PARTIALLY_SUCCESSFUL', 'FAILED', 'INCONCLUSIVE')),
        command_succeeded INTEGER NOT NULL CHECK (command_succeeded IN (0, 1)),
        health_improved INTEGER NOT NULL CHECK (health_improved IN (0, 1)),
        feedback_summary TEXT NOT NULL,
        failure_analysis TEXT,
        alternative_suggested TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (incident_id) REFERENCES incident_memory(incident_id) ON DELETE CASCADE,
        FOREIGN KEY (attempt_id) REFERENCES recovery_attempts(id) ON DELETE SET NULL
      );

      CREATE INDEX IF NOT EXISTS idx_agent_feedback_incident
        ON agent_feedback (incident_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS recovery_effectiveness (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        mode TEXT NOT NULL CHECK (mode IN ('DEMO', 'LIVE')),
        project_id TEXT NOT NULL DEFAULT 'default',
        incident_type TEXT NOT NULL,
        recovery_method TEXT NOT NULL,
        total_attempts INTEGER NOT NULL DEFAULT 0,
        successful_count INTEGER NOT NULL DEFAULT 0,
        partial_count INTEGER NOT NULL DEFAULT 0,
        failed_count INTEGER NOT NULL DEFAULT 0,
        inconclusive_count INTEGER NOT NULL DEFAULT 0,
        success_rate_pct REAL NOT NULL DEFAULT 0,
        avg_duration_sec REAL,
        last_outcome TEXT NOT NULL
          CHECK (last_outcome IN ('SUCCESSFUL', 'PARTIALLY_SUCCESSFUL', 'FAILED', 'INCONCLUSIVE')),
        last_used_at TEXT NOT NULL,
        UNIQUE (mode, project_id, incident_type, recovery_method)
      );

      CREATE INDEX IF NOT EXISTS idx_recovery_effectiveness_mode_project
        ON recovery_effectiveness (mode, project_id, success_rate_pct DESC);

      CREATE TABLE IF NOT EXISTS learning_recommendations_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        incident_id TEXT NOT NULL,
        mode TEXT NOT NULL CHECK (mode IN ('DEMO', 'LIVE')),
        project_id TEXT NOT NULL DEFAULT 'default',
        recommended_recovery TEXT,
        similar_count INTEGER NOT NULL DEFAULT 0,
        historical_analyzed_count INTEGER NOT NULL DEFAULT 0,
        sample_size INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        FOREIGN KEY (incident_id) REFERENCES incident_memory(incident_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_learning_rec_log_mode_project
        ON learning_recommendations_log (mode, project_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS learning_config (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
        retention_max_days INTEGER NOT NULL DEFAULT 180 CHECK (retention_max_days >= 1 AND retention_max_days <= 3650),
        retention_max_records INTEGER NOT NULL DEFAULT 5000 CHECK (retention_max_records >= 50 AND retention_max_records <= 100000),
        updated_at TEXT NOT NULL,
        updated_by TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS learning_audit_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        timestamp TEXT NOT NULL,
        actor TEXT NOT NULL,
        role TEXT NOT NULL,
        action TEXT NOT NULL,
        target_id TEXT NOT NULL,
        mode TEXT NOT NULL CHECK (mode IN ('DEMO', 'LIVE')),
        project_id TEXT NOT NULL DEFAULT 'default',
        details TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_learning_audit_ts
        ON learning_audit_log (timestamp DESC);
    `);

    const existingConfig = this.db.prepare('SELECT id FROM learning_config WHERE id = 1').get();
    if (!existingConfig) {
      this.db
        .prepare(
          `INSERT INTO learning_config (id, enabled, retention_max_days, retention_max_records, updated_at, updated_by)
           VALUES (1, 1, 180, 5000, ?, 'system')`
        )
        .run(new Date().toISOString());
    }
  }

  private mapIncidentRow(row: Record<string, unknown>): IncidentMemoryRecord {
    return {
      id: Number(row.id),
      incidentId: String(row.incident_id),
      mode: row.mode as OperatingMode,
      projectId: String(row.project_id),
      incidentTimestamp: String(row.incident_timestamp),
      serviceIdentifier: String(row.service_identifier),
      incidentType: String(row.incident_type),
      errorCategory: String(row.error_category),
      errorSeverity: row.error_severity as Severity,
      cpuUsage: row.cpu_usage === null ? null : Number(row.cpu_usage),
      memoryUsage: row.memory_usage === null ? null : Number(row.memory_usage),
      errorLogs: String(row.error_logs),
      stackTrace: row.stack_trace === null ? null : String(row.stack_trace),
      identifiedRootCause: row.identified_root_cause === null ? null : String(row.identified_root_cause),
      rootCauseConfidence: row.root_cause_confidence === null ? null : Number(row.root_cause_confidence),
      recommendedRecovery: row.recommended_recovery === null ? null : String(row.recommended_recovery),
      recoveryActionPerformed:
        row.recovery_action_performed === null ? null : String(row.recovery_action_performed),
      recoveryOutcome: row.recovery_outcome as IncidentMemoryRecord['recoveryOutcome'],
      recoveryDurationSec: row.recovery_duration_sec === null ? null : Number(row.recovery_duration_sec),
      verificationResult: row.verification_result === null ? null : String(row.verification_result),
      agentExecutionDetails:
        row.agent_execution_details === null ? null : String(row.agent_execution_details),
      softwareVersion: row.software_version === null ? null : String(row.software_version),
      infrastructureContext:
        row.infrastructure_context === null ? null : String(row.infrastructure_context),
      outcomeLocked: Number(row.outcome_locked) === 1,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  private mapAttemptRow(row: Record<string, unknown>): RecoveryAttemptRecord {
    return {
      id: Number(row.id),
      incidentId: String(row.incident_id),
      mode: row.mode as OperatingMode,
      projectId: String(row.project_id),
      attemptNumber: Number(row.attempt_number),
      recoveryMethod: String(row.recovery_method),
      recommendedBy: String(row.recommended_by),
      executedBy: String(row.executed_by),
      executionSucceeded: Number(row.execution_succeeded) === 1,
      verificationOutcome: row.verification_outcome as RecoveryVerificationOutcome,
      durationSec: row.duration_sec === null ? null : Number(row.duration_sec),
      preHealth: safeJsonParse<HealthIndicatorsSnapshot | null>(
        row.pre_health_json as string | null,
        null
      ),
      postHealth: safeJsonParse<HealthIndicatorsSnapshot | null>(
        row.post_health_json as string | null,
        null
      ),
      failureReasons: safeJsonParse<string[]>(row.failure_reasons_json as string | null, []),
      verificationSummary: String(row.verification_summary),
      createdAt: String(row.created_at),
    };
  }

  private mapInsightRow(row: Record<string, unknown>): LearningInsightRecord {
    return {
      id: Number(row.id),
      mode: row.mode as OperatingMode,
      projectId: String(row.project_id),
      insightKey: String(row.insight_key),
      insightType: row.insight_type as LearningInsightRecord['insightType'],
      title: String(row.title),
      summary: String(row.summary),
      incidentType: String(row.incident_type),
      rootCause: row.root_cause === null ? null : String(row.root_cause),
      recoveryMethod: row.recovery_method === null ? null : String(row.recovery_method),
      supportingIncidentIds: safeJsonParse<string[]>(
        row.supporting_incident_ids_json as string | null,
        []
      ),
      sampleSize: Number(row.sample_size),
      successRatePct: row.success_rate_pct === null ? null : Number(row.success_rate_pct),
      confidenceNote: String(row.confidence_note),
      updatedAt: String(row.updated_at),
    };
  }

  private mapEffectivenessRow(row: Record<string, unknown>): RecoveryEffectivenessRecord {
    return {
      id: Number(row.id),
      mode: row.mode as OperatingMode,
      projectId: String(row.project_id),
      incidentType: String(row.incident_type),
      recoveryMethod: String(row.recovery_method),
      totalAttempts: Number(row.total_attempts),
      successfulCount: Number(row.successful_count),
      partialCount: Number(row.partial_count),
      failedCount: Number(row.failed_count),
      inconclusiveCount: Number(row.inconclusive_count),
      successRatePct: Number(row.success_rate_pct),
      avgDurationSec: row.avg_duration_sec === null ? null : Number(row.avg_duration_sec),
      lastOutcome: row.last_outcome as RecoveryVerificationOutcome,
      lastUsedAt: String(row.last_used_at),
    };
  }

  private mapFeedbackRow(row: Record<string, unknown>): AgentFeedbackRecord {
    return {
      id: Number(row.id),
      incidentId: String(row.incident_id),
      attemptId: row.attempt_id === null ? null : Number(row.attempt_id),
      mode: row.mode as OperatingMode,
      projectId: String(row.project_id),
      sourceAgent: String(row.source_agent),
      verificationOutcome: row.verification_outcome as RecoveryVerificationOutcome,
      commandSucceeded: Number(row.command_succeeded) === 1,
      healthImproved: Number(row.health_improved) === 1,
      feedbackSummary: String(row.feedback_summary),
      failureAnalysis: row.failure_analysis === null ? null : String(row.failure_analysis),
      alternativeSuggested:
        row.alternative_suggested === null ? null : String(row.alternative_suggested),
      createdAt: String(row.created_at),
    };
  }

  // ---------------------------------------------------------------------------
  // Config & Audit
  // ---------------------------------------------------------------------------

  public getLearningConfig(): LearningAgentConfig {
    const row = this.db
      .prepare('SELECT enabled, retention_max_days, retention_max_records, updated_at, updated_by FROM learning_config WHERE id = 1')
      .get() as Record<string, unknown> | undefined;

    if (!row) {
      return {
        enabled: true,
        retentionMaxDays: 180,
        retentionMaxRecords: 5000,
        updatedAt: new Date().toISOString(),
        updatedBy: 'system',
      };
    }

    return {
      enabled: Number(row.enabled) === 1,
      retentionMaxDays: Number(row.retention_max_days),
      retentionMaxRecords: Number(row.retention_max_records),
      updatedAt: String(row.updated_at),
      updatedBy: String(row.updated_by),
    };
  }

  public setLearningConfig(
    patch: Partial<Pick<LearningAgentConfig, 'enabled' | 'retentionMaxDays' | 'retentionMaxRecords'>>,
    actor: string,
    role: string,
    mode: OperatingMode,
    projectId?: string
  ): LearningAgentConfig {
    const current = this.getLearningConfig();
    const next: LearningAgentConfig = {
      enabled: typeof patch.enabled === 'boolean' ? patch.enabled : current.enabled,
      retentionMaxDays:
        typeof patch.retentionMaxDays === 'number'
          ? Math.max(1, Math.min(3650, Math.round(patch.retentionMaxDays)))
          : current.retentionMaxDays,
      retentionMaxRecords:
        typeof patch.retentionMaxRecords === 'number'
          ? Math.max(50, Math.min(100000, Math.round(patch.retentionMaxRecords)))
          : current.retentionMaxRecords,
      updatedAt: new Date().toISOString(),
      updatedBy: actor,
    };

    const pid = sanitizeProjectId(projectId);

    this.runInTransaction(() => {
      this.db
        .prepare(
          `UPDATE learning_config
           SET enabled = ?, retention_max_days = ?, retention_max_records = ?, updated_at = ?, updated_by = ?
           WHERE id = 1`
        )
        .run(
          next.enabled ? 1 : 0,
          next.retentionMaxDays,
          next.retentionMaxRecords,
          next.updatedAt,
          next.updatedBy
        );

      this.insertAuditInternal({
        actor,
        role,
        action:
          typeof patch.enabled === 'boolean'
            ? patch.enabled
              ? 'LEARNING_AGENT_ENABLED'
              : 'LEARNING_AGENT_DISABLED'
            : 'LEARNING_CONFIG_UPDATED',
        targetId: 'LEARNING_AGENT',
        mode,
        projectId: pid,
        details: `enabled=${next.enabled}, retentionMaxDays=${next.retentionMaxDays}, retentionMaxRecords=${next.retentionMaxRecords}`,
      });
    });

    return next;
  }

  private insertAuditInternal(entry: {
    actor: string;
    role: string;
    action: string;
    targetId: string;
    mode: OperatingMode;
    projectId: string;
    details: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO learning_audit_log (timestamp, actor, role, action, target_id, mode, project_id, details)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        new Date().toISOString(),
        entry.actor.slice(0, 120),
        entry.role.slice(0, 40),
        entry.action.slice(0, 80),
        entry.targetId.slice(0, 120),
        entry.mode,
        sanitizeProjectId(entry.projectId),
        redactText(entry.details, 1000)
      );
  }

  public addLearningAudit(entry: {
    actor: string;
    role: string;
    action: string;
    targetId: string;
    mode: OperatingMode;
    projectId?: string;
    details: string;
  }): void {
    this.insertAuditInternal({
      ...entry,
      projectId: sanitizeProjectId(entry.projectId),
    });
  }

  public listLearningAudit(mode: OperatingMode, projectId?: string, limit = 50): LearningAuditRecord[] {
    const pid = sanitizeProjectId(projectId);
    const rows = this.db
      .prepare(
        `SELECT id, timestamp, actor, role, action, target_id, mode, project_id, details
         FROM learning_audit_log
         WHERE mode = ? AND project_id = ?
         ORDER BY id DESC
         LIMIT ?`
      )
      .all(mode, pid, Math.max(1, Math.min(200, limit))) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: Number(r.id),
      timestamp: String(r.timestamp),
      actor: String(r.actor),
      role: String(r.role),
      action: String(r.action),
      targetId: String(r.target_id),
      mode: r.mode as OperatingMode,
      projectId: String(r.project_id),
      details: String(r.details),
    }));
  }

  // ---------------------------------------------------------------------------
  // Incident Memory CRUD (Duplicate-safe, Outcome-lock protected)
  // ---------------------------------------------------------------------------

  public upsertIncidentMemory(input: UpsertIncidentMemoryInput): {
    record: IncidentMemoryRecord;
    created: boolean;
  } {
    const now = new Date().toISOString();
    const pid = sanitizeProjectId(input.projectId);
    const outcome = input.recoveryOutcome ?? 'NOT_ATTEMPTED';
    const shouldLock = isFinalOutcome(outcome) ? 1 : 0;

    return this.runInTransaction(() => {
      const existing = this.db
        .prepare('SELECT * FROM incident_memory WHERE incident_id = ?')
        .get(input.incidentId) as Record<string, unknown> | undefined;

      if (!existing) {
        this.db
          .prepare(
            `INSERT INTO incident_memory (
              incident_id, mode, project_id, incident_timestamp, service_identifier,
              incident_type, error_category, error_severity, cpu_usage, memory_usage,
              error_logs, stack_trace, identified_root_cause, root_cause_confidence,
              recommended_recovery, recovery_action_performed, recovery_outcome,
              recovery_duration_sec, verification_result, agent_execution_details,
              software_version, infrastructure_context, outcome_locked, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            input.incidentId.slice(0, 120),
            input.mode,
            pid,
            input.incidentTimestamp || now,
            input.serviceIdentifier.slice(0, 200),
            input.incidentType.slice(0, 160),
            input.errorCategory.slice(0, 120),
            input.errorSeverity,
            clampPercent(input.cpuUsage),
            clampPercent(input.memoryUsage),
            redactText(input.errorLogs, 8000),
            input.stackTrace ? redactText(input.stackTrace, 6000) : null,
            input.identifiedRootCause ? redactText(input.identifiedRootCause, 2000) : null,
            clampPercent(input.rootCauseConfidence),
            input.recommendedRecovery ? redactText(input.recommendedRecovery, 2000) : null,
            input.recoveryActionPerformed ? redactText(input.recoveryActionPerformed, 1000) : null,
            outcome,
            input.recoveryDurationSec !== undefined && input.recoveryDurationSec !== null && input.recoveryDurationSec >= 0
              ? Math.round(input.recoveryDurationSec * 100) / 100
              : null,
            input.verificationResult ? redactText(input.verificationResult, 2000) : null,
            input.agentExecutionDetails ? redactText(input.agentExecutionDetails, 4000) : null,
            input.softwareVersion ? input.softwareVersion.slice(0, 120) : null,
            input.infrastructureContext ? redactText(input.infrastructureContext, 500) : null,
            shouldLock,
            now,
            now
          );

        const inserted = this.db
          .prepare('SELECT * FROM incident_memory WHERE incident_id = ?')
          .get(input.incidentId) as Record<string, unknown>;
        return { record: this.mapIncidentRow(inserted), created: true };
      }

      // Duplicate protection + historical outcome lock:
      // Update diagnostic fields when newly enriched, but NEVER overwrite a locked historical outcome.
      const existingLocked = Number(existing.outcome_locked) === 1;
      const nextOutcome = existingLocked
        ? (existing.recovery_outcome as IncidentMemoryRecord['recoveryOutcome'])
        : input.recoveryOutcome ?? (existing.recovery_outcome as IncidentMemoryRecord['recoveryOutcome']);
      const nextAction = existingLocked
        ? (existing.recovery_action_performed as string | null)
        : input.recoveryActionPerformed ?? (existing.recovery_action_performed as string | null);
      const nextDuration = existingLocked
        ? (existing.recovery_duration_sec as number | null)
        : input.recoveryDurationSec !== undefined
          ? input.recoveryDurationSec
          : (existing.recovery_duration_sec as number | null);
      const nextVerification = existingLocked
        ? (existing.verification_result as string | null)
        : input.verificationResult ?? (existing.verification_result as string | null);
      const nextLocked = existingLocked || isFinalOutcome(nextOutcome) ? 1 : 0;

      this.db
        .prepare(
          `UPDATE incident_memory SET
            service_identifier = COALESCE(NULLIF(?, ''), service_identifier),
            incident_type = COALESCE(NULLIF(?, ''), incident_type),
            error_category = COALESCE(NULLIF(?, ''), error_category),
            error_severity = ?,
            cpu_usage = COALESCE(?, cpu_usage),
            memory_usage = COALESCE(?, memory_usage),
            error_logs = CASE WHEN length(?) > length(error_logs) THEN ? ELSE error_logs END,
            stack_trace = COALESCE(?, stack_trace),
            identified_root_cause = COALESCE(?, identified_root_cause),
            root_cause_confidence = COALESCE(?, root_cause_confidence),
            recommended_recovery = COALESCE(?, recommended_recovery),
            recovery_action_performed = ?,
            recovery_outcome = ?,
            recovery_duration_sec = ?,
            verification_result = ?,
            agent_execution_details = COALESCE(?, agent_execution_details),
            software_version = COALESCE(?, software_version),
            infrastructure_context = COALESCE(?, infrastructure_context),
            outcome_locked = ?,
            updated_at = ?
           WHERE incident_id = ?`
        )
        .run(
          input.serviceIdentifier.slice(0, 200),
          input.incidentType.slice(0, 160),
          input.errorCategory.slice(0, 120),
          input.errorSeverity,
          clampPercent(input.cpuUsage),
          clampPercent(input.memoryUsage),
          redactText(input.errorLogs, 8000),
          redactText(input.errorLogs, 8000),
          input.stackTrace ? redactText(input.stackTrace, 6000) : null,
          input.identifiedRootCause ? redactText(input.identifiedRootCause, 2000) : null,
          clampPercent(input.rootCauseConfidence),
          input.recommendedRecovery ? redactText(input.recommendedRecovery, 2000) : null,
          nextAction ? redactText(nextAction, 1000) : null,
          nextOutcome,
          nextDuration !== null && nextDuration >= 0 ? Math.round(nextDuration * 100) / 100 : null,
          nextVerification ? redactText(nextVerification, 2000) : null,
          input.agentExecutionDetails ? redactText(input.agentExecutionDetails, 4000) : null,
          input.softwareVersion ? input.softwareVersion.slice(0, 120) : null,
          input.infrastructureContext ? redactText(input.infrastructureContext, 500) : null,
          nextLocked,
          now,
          input.incidentId
        );

      const updated = this.db
        .prepare('SELECT * FROM incident_memory WHERE incident_id = ?')
        .get(input.incidentId) as Record<string, unknown>;
      return { record: this.mapIncidentRow(updated), created: false };
    });
  }

  public getIncidentMemoryById(
    incidentId: string,
    mode?: OperatingMode,
    projectId?: string
  ): IncidentMemoryRecord | null {
    const row =
      mode && projectId
        ? (this.db
            .prepare(
              'SELECT * FROM incident_memory WHERE incident_id = ? AND mode = ? AND project_id = ?'
            )
            .get(incidentId, mode, sanitizeProjectId(projectId)) as Record<string, unknown> | undefined)
        : (this.db
            .prepare('SELECT * FROM incident_memory WHERE incident_id = ?')
            .get(incidentId) as Record<string, unknown> | undefined);

    return row ? this.mapIncidentRow(row) : null;
  }

  public listIncidentMemory(
    mode: OperatingMode,
    projectId?: string,
    limit = 200
  ): IncidentMemoryRecord[] {
    const pid = sanitizeProjectId(projectId);
    const rows = this.db
      .prepare(
        `SELECT * FROM incident_memory
         WHERE mode = ? AND project_id = ?
         ORDER BY incident_timestamp DESC, id DESC
         LIMIT ?`
      )
      .all(mode, pid, Math.max(1, Math.min(2000, limit))) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapIncidentRow(r));
  }

  // ---------------------------------------------------------------------------
  // Recovery Attempts, Feedback & Effectiveness (Atomic Transaction)
  // ---------------------------------------------------------------------------

  public recordRecoveryAttemptAndFeedback(input: RecordRecoveryFeedbackInput): {
    incident: IncidentMemoryRecord;
    attempt: RecoveryAttemptRecord;
    feedback: AgentFeedbackRecord;
    effectiveness: RecoveryEffectivenessRecord;
  } {
    const now = new Date().toISOString();
    const pid = sanitizeProjectId(input.projectId);

    return this.runInTransaction(() => {
      const incidentRow = this.db
        .prepare('SELECT * FROM incident_memory WHERE incident_id = ?')
        .get(input.incidentId) as Record<string, unknown> | undefined;

      if (!incidentRow) {
        throw new Error(`Incident ${input.incidentId} does not exist in incident_memory.`);
      }

      const incident = this.mapIncidentRow(incidentRow);
      const countRow = this.db
        .prepare('SELECT COUNT(*) AS cnt FROM recovery_attempts WHERE incident_id = ?')
        .get(input.incidentId) as { cnt: number };
      const attemptNumber = Number(countRow?.cnt ?? 0) + 1;

      const safeMethod = redactText(input.recoveryMethod.trim(), 500) || 'Unspecified Recovery Action';
      const safeDuration =
        input.durationSec !== undefined && input.durationSec !== null && input.durationSec >= 0
          ? Math.round(input.durationSec * 100) / 100
          : null;

      const attemptResult = this.db
        .prepare(
          `INSERT INTO recovery_attempts (
            incident_id, mode, project_id, attempt_number, recovery_method,
            recommended_by, executed_by, execution_succeeded, verification_outcome,
            duration_sec, pre_health_json, post_health_json, failure_reasons_json,
            verification_summary, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          input.incidentId,
          incident.mode,
          incident.projectId || pid,
          attemptNumber,
          safeMethod,
          input.recommendedBy.slice(0, 120),
          input.executedBy.slice(0, 120),
          input.executionSucceeded ? 1 : 0,
          input.verificationOutcome,
          safeDuration,
          input.preHealth ? JSON.stringify(input.preHealth) : null,
          input.postHealth ? JSON.stringify(input.postHealth) : null,
          JSON.stringify((input.failureReasons ?? []).slice(0, 10)),
          redactText(input.verificationSummary, 2000),
          now
        );

      const attemptId = Number(attemptResult.lastInsertRowid);

      const feedbackResult = this.db
        .prepare(
          `INSERT INTO agent_feedback (
            incident_id, attempt_id, mode, project_id, source_agent,
            verification_outcome, command_succeeded, health_improved,
            feedback_summary, failure_analysis, alternative_suggested, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          input.incidentId,
          attemptId,
          incident.mode,
          incident.projectId || pid,
          input.sourceAgent.slice(0, 120),
          input.verificationOutcome,
          input.executionSucceeded ? 1 : 0,
          input.healthImproved ? 1 : 0,
          redactText(input.verificationSummary, 2000),
          input.failureAnalysis ? redactText(input.failureAnalysis, 2000) : null,
          input.alternativeSuggested ? redactText(input.alternativeSuggested, 1000) : null,
          now
        );

      const feedbackId = Number(feedbackResult.lastInsertRowid);

      // Update incident_memory summary safely:
      // Never downgrade an already verified SUCCESSFUL outcome to a worse one;
      // prior attempt history remains intact in recovery_attempts.
      const keepExistingSuccess =
        incident.outcomeLocked &&
        incident.recoveryOutcome === 'SUCCESSFUL' &&
        input.verificationOutcome !== 'SUCCESSFUL';

      if (!keepExistingSuccess) {
        this.db
          .prepare(
            `UPDATE incident_memory SET
              recovery_action_performed = ?,
              recovery_outcome = ?,
              recovery_duration_sec = COALESCE(?, recovery_duration_sec),
              verification_result = ?,
              agent_execution_details = COALESCE(?, agent_execution_details),
              outcome_locked = 1,
              updated_at = ?
             WHERE incident_id = ?`
          )
          .run(
            safeMethod,
            input.verificationOutcome,
            safeDuration,
            redactText(input.verificationSummary, 2000),
            input.agentExecutionDetails ? redactText(input.agentExecutionDetails, 4000) : null,
            now,
            input.incidentId
          );
      }

      // Recompute recovery_effectiveness directly from recovery_attempts JOIN incident_memory
      const statsRow = this.db
        .prepare(
          `SELECT
             COUNT(*) AS total_attempts,
             SUM(CASE WHEN ra.verification_outcome = 'SUCCESSFUL' THEN 1 ELSE 0 END) AS successful_count,
             SUM(CASE WHEN ra.verification_outcome = 'PARTIALLY_SUCCESSFUL' THEN 1 ELSE 0 END) AS partial_count,
             SUM(CASE WHEN ra.verification_outcome = 'FAILED' THEN 1 ELSE 0 END) AS failed_count,
             SUM(CASE WHEN ra.verification_outcome = 'INCONCLUSIVE' THEN 1 ELSE 0 END) AS inconclusive_count,
             AVG(ra.duration_sec) AS avg_duration_sec
           FROM recovery_attempts ra
           INNER JOIN incident_memory im ON im.incident_id = ra.incident_id
           WHERE ra.mode = ? AND ra.project_id = ? AND im.incident_type = ? AND ra.recovery_method = ?`
        )
        .get(incident.mode, incident.projectId, incident.incidentType, safeMethod) as Record<
        string,
        unknown
      >;

      const totalAttempts = Number(statsRow.total_attempts ?? 0);
      const successfulCount = Number(statsRow.successful_count ?? 0);
      const partialCount = Number(statsRow.partial_count ?? 0);
      const failedCount = Number(statsRow.failed_count ?? 0);
      const inconclusiveCount = Number(statsRow.inconclusive_count ?? 0);
      const successRatePct =
        totalAttempts > 0 ? Math.round((successfulCount / totalAttempts) * 1000) / 10 : 0;
      const avgDurationSec =
        statsRow.avg_duration_sec === null || statsRow.avg_duration_sec === undefined
          ? null
          : Math.round(Number(statsRow.avg_duration_sec) * 100) / 100;

      this.db
        .prepare(
          `INSERT INTO recovery_effectiveness (
            mode, project_id, incident_type, recovery_method,
            total_attempts, successful_count, partial_count, failed_count, inconclusive_count,
            success_rate_pct, avg_duration_sec, last_outcome, last_used_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT (mode, project_id, incident_type, recovery_method)
          DO UPDATE SET
            total_attempts = excluded.total_attempts,
            successful_count = excluded.successful_count,
            partial_count = excluded.partial_count,
            failed_count = excluded.failed_count,
            inconclusive_count = excluded.inconclusive_count,
            success_rate_pct = excluded.success_rate_pct,
            avg_duration_sec = excluded.avg_duration_sec,
            last_outcome = excluded.last_outcome,
            last_used_at = excluded.last_used_at`
        )
        .run(
          incident.mode,
          incident.projectId,
          incident.incidentType,
          safeMethod,
          totalAttempts,
          successfulCount,
          partialCount,
          failedCount,
          inconclusiveCount,
          successRatePct,
          avgDurationSec,
          input.verificationOutcome,
          now
        );

      const updatedIncident = this.db
        .prepare('SELECT * FROM incident_memory WHERE incident_id = ?')
        .get(input.incidentId) as Record<string, unknown>;
      const attemptRow = this.db
        .prepare('SELECT * FROM recovery_attempts WHERE id = ?')
        .get(attemptId) as Record<string, unknown>;
      const feedbackRow = this.db
        .prepare('SELECT * FROM agent_feedback WHERE id = ?')
        .get(feedbackId) as Record<string, unknown>;
      const effRow = this.db
        .prepare(
          `SELECT * FROM recovery_effectiveness
           WHERE mode = ? AND project_id = ? AND incident_type = ? AND recovery_method = ?`
        )
        .get(incident.mode, incident.projectId, incident.incidentType, safeMethod) as Record<
        string,
        unknown
      >;

      return {
        incident: this.mapIncidentRow(updatedIncident),
        attempt: this.mapAttemptRow(attemptRow),
        feedback: this.mapFeedbackRow(feedbackRow),
        effectiveness: this.mapEffectivenessRow(effRow),
      };
    });
  }

  public getRecoveryAttemptsForIncident(incidentId: string): RecoveryAttemptRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM recovery_attempts
         WHERE incident_id = ?
         ORDER BY attempt_number ASC, id ASC`
      )
      .all(incidentId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapAttemptRow(r));
  }

  public listAllRecoveryAttempts(mode: OperatingMode, projectId?: string): RecoveryAttemptRecord[] {
    const pid = sanitizeProjectId(projectId);
    const rows = this.db
      .prepare(
        `SELECT * FROM recovery_attempts
         WHERE mode = ? AND project_id = ?
         ORDER BY created_at DESC, id DESC
         LIMIT 2000`
      )
      .all(mode, pid) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapAttemptRow(r));
  }

  public getAgentFeedbackForIncident(incidentId: string): AgentFeedbackRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM agent_feedback
         WHERE incident_id = ?
         ORDER BY created_at DESC, id DESC`
      )
      .all(incidentId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapFeedbackRow(r));
  }

  public getRecoveryEffectiveness(
    mode: OperatingMode,
    projectId?: string
  ): RecoveryEffectivenessRecord[] {
    const pid = sanitizeProjectId(projectId);
    const rows = this.db
      .prepare(
        `SELECT * FROM recovery_effectiveness
         WHERE mode = ? AND project_id = ?
         ORDER BY total_attempts DESC, success_rate_pct DESC`
      )
      .all(mode, pid) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapEffectivenessRow(r));
  }

  // ---------------------------------------------------------------------------
  // Relationships, Insights & Recommendation Logging
  // ---------------------------------------------------------------------------

  public saveIncidentRelationships(
    mode: OperatingMode,
    projectId: string,
    sourceIncidentId: string,
    matches: Array<{
      relatedIncidentId: string;
      similarityScore: number;
      matchTier: SimilarityMatchTier;
      explanation: string;
    }>
  ): void {
    const pid = sanitizeProjectId(projectId);
    const now = new Date().toISOString();

    this.runInTransaction(() => {
      const stmt = this.db.prepare(
        `INSERT INTO incident_relationships (
          mode, project_id, source_incident_id, related_incident_id,
          similarity_score, match_tier, explanation, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (source_incident_id, related_incident_id)
        DO UPDATE SET
          similarity_score = excluded.similarity_score,
          match_tier = excluded.match_tier,
          explanation = excluded.explanation,
          created_at = excluded.created_at`
      );

      for (const m of matches) {
        if (m.relatedIncidentId === sourceIncidentId) continue;
        stmt.run(
          mode,
          pid,
          sourceIncidentId,
          m.relatedIncidentId,
          Math.max(0, Math.min(100, Math.round(m.similarityScore * 10) / 10)),
          m.matchTier,
          redactText(m.explanation, 800),
          now
        );
      }
    });
  }

  public listRelationshipsForIncident(sourceIncidentId: string): IncidentRelationshipRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM incident_relationships
         WHERE source_incident_id = ?
         ORDER BY similarity_score DESC`
      )
      .all(sourceIncidentId) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: Number(r.id),
      mode: r.mode as OperatingMode,
      projectId: String(r.project_id),
      sourceIncidentId: String(r.source_incident_id),
      relatedIncidentId: String(r.related_incident_id),
      similarityScore: Number(r.similarity_score),
      matchTier: r.match_tier as SimilarityMatchTier,
      explanation: String(r.explanation),
      createdAt: String(r.created_at),
    }));
  }

  public logRecommendationGeneration(input: {
    incidentId: string;
    mode: OperatingMode;
    projectId?: string;
    recommendedRecovery: string | null;
    similarCount: number;
    historicalAnalyzedCount: number;
    sampleSize: number;
  }): void {
    const pid = sanitizeProjectId(input.projectId);
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO learning_recommendations_log (
          incident_id, mode, project_id, recommended_recovery,
          similar_count, historical_analyzed_count, sample_size, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.incidentId,
        input.mode,
        pid,
        input.recommendedRecovery ? redactText(input.recommendedRecovery, 1000) : null,
        Math.max(0, input.similarCount),
        Math.max(0, input.historicalAnalyzedCount),
        Math.max(0, input.sampleSize),
        now
      );
  }

  public replaceLearningInsights(
    mode: OperatingMode,
    projectId: string,
    insights: Array<Omit<LearningInsightRecord, 'id' | 'mode' | 'projectId' | 'updatedAt'>>
  ): void {
    const pid = sanitizeProjectId(projectId);
    const now = new Date().toISOString();

    this.runInTransaction(() => {
      this.db
        .prepare('DELETE FROM learning_insights WHERE mode = ? AND project_id = ?')
        .run(mode, pid);

      const stmt = this.db.prepare(
        `INSERT INTO learning_insights (
          mode, project_id, insight_key, insight_type, title, summary,
          incident_type, root_cause, recovery_method, supporting_incident_ids_json,
          sample_size, success_rate_pct, confidence_note, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );

      for (const ins of insights) {
        stmt.run(
          mode,
          pid,
          ins.insightKey.slice(0, 160),
          ins.insightType,
          ins.title.slice(0, 220),
          redactText(ins.summary, 1500),
          ins.incidentType.slice(0, 160),
          ins.rootCause ? redactText(ins.rootCause, 500) : null,
          ins.recoveryMethod ? redactText(ins.recoveryMethod, 400) : null,
          JSON.stringify(ins.supportingIncidentIds.slice(0, 50)),
          ins.sampleSize,
          ins.successRatePct,
          ins.confidenceNote.slice(0, 400),
          now
        );
      }
    });
  }

  public listLearningInsights(
    mode: OperatingMode,
    projectId?: string,
    limit = 40
  ): LearningInsightRecord[] {
    const pid = sanitizeProjectId(projectId);
    const rows = this.db
      .prepare(
        `SELECT * FROM learning_insights
         WHERE mode = ? AND project_id = ?
         ORDER BY sample_size DESC, updated_at DESC
         LIMIT ?`
      )
      .all(mode, pid, Math.max(1, Math.min(200, limit))) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapInsightRow(r));
  }

  // ---------------------------------------------------------------------------
  // Real SQLite Metrics & 5 Interactive Chart Datasets (Zero Fabricated Data)
  // ---------------------------------------------------------------------------

  public computeDashboardMetricsAndCharts(
    mode: OperatingMode,
    projectId?: string
  ): { metrics: LearningAgentMetrics; charts: LearningAgentCharts } {
    const pid = sanitizeProjectId(projectId);

    const totalRow = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM incident_memory WHERE mode = ? AND project_id = ?')
      .get(mode, pid) as { cnt: number };
    const totalHistoricalIncidents = Number(totalRow?.cnt ?? 0);

    const similarRow = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM incident_relationships WHERE mode = ? AND project_id = ?')
      .get(mode, pid) as { cnt: number };
    const similarIncidentsFound = Number(similarRow?.cnt ?? 0);

    const effRows = this.getRecoveryEffectiveness(mode, pid);
    const successfulRecoveryPatterns = effRows.filter(
      (r) => r.successfulCount > 0 && r.successRatePct >= 50
    ).length;
    const failedRecoveryPatterns = effRows.filter(
      (r) => r.failedCount > 0 && (r.failedCount >= r.successfulCount || r.successRatePct < 50)
    ).length;

    const repeatedRootCauseRows = this.db
      .prepare(
        `SELECT
           identified_root_cause AS root_cause,
           COUNT(*) AS cnt,
           AVG(root_cause_confidence) AS avg_conf
         FROM incident_memory
         WHERE mode = ? AND project_id = ?
           AND identified_root_cause IS NOT NULL
           AND trim(identified_root_cause) != ''
         GROUP BY lower(trim(identified_root_cause))
         HAVING COUNT(*) >= 2
         ORDER BY cnt DESC
         LIMIT 10`
      )
      .all(mode, pid) as Array<{ root_cause: string; cnt: number; avg_conf: number | null }>;

    const repeatedRootCauses = repeatedRootCauseRows.length;

    // Verified outcomes come from recovery_attempts (with fallback to verified incident_memory rows without attempts)
    const attemptOutcomeRows = this.db
      .prepare(
        `SELECT verification_outcome, COUNT(*) AS cnt
         FROM recovery_attempts
         WHERE mode = ? AND project_id = ?
         GROUP BY verification_outcome`
      )
      .all(mode, pid) as Array<{ verification_outcome: RecoveryVerificationOutcome; cnt: number }>;

    const outcomeCounts: Record<RecoveryVerificationOutcome, number> = {
      SUCCESSFUL: 0,
      PARTIALLY_SUCCESSFUL: 0,
      FAILED: 0,
      INCONCLUSIVE: 0,
    };

    for (const r of attemptOutcomeRows) {
      if (r.verification_outcome in outcomeCounts) {
        outcomeCounts[r.verification_outcome] = Number(r.cnt);
      }
    }

    // Include historical incident_memory rows that have a verified outcome but no recovery_attempts rows yet
    const orphanOutcomeRows = this.db
      .prepare(
        `SELECT im.recovery_outcome, COUNT(*) AS cnt
         FROM incident_memory im
         WHERE im.mode = ? AND im.project_id = ?
           AND im.recovery_outcome IN ('SUCCESSFUL', 'PARTIALLY_SUCCESSFUL', 'FAILED', 'INCONCLUSIVE')
           AND NOT EXISTS (
             SELECT 1 FROM recovery_attempts ra WHERE ra.incident_id = im.incident_id
           )
         GROUP BY im.recovery_outcome`
      )
      .all(mode, pid) as Array<{ recovery_outcome: RecoveryVerificationOutcome; cnt: number }>;

    for (const r of orphanOutcomeRows) {
      if (r.recovery_outcome in outcomeCounts) {
        outcomeCounts[r.recovery_outcome] += Number(r.cnt);
      }
    }

    const recoverySampleSize =
      outcomeCounts.SUCCESSFUL +
      outcomeCounts.PARTIALLY_SUCCESSFUL +
      outcomeCounts.FAILED +
      outcomeCounts.INCONCLUSIVE;

    const recoverySuccessRatePct =
      recoverySampleSize > 0
        ? Math.round((outcomeCounts.SUCCESSFUL / recoverySampleSize) * 1000) / 10
        : null;

    const recStatsRow = this.db
      .prepare(
        `SELECT
           COUNT(*) AS rec_count,
           COALESCE(SUM(historical_analyzed_count), 0) AS analyzed_sum
         FROM learning_recommendations_log
         WHERE mode = ? AND project_id = ?`
      )
      .get(mode, pid) as { rec_count: number; analyzed_sum: number };

    const recommendationsGenerated = Number(recStatsRow?.rec_count ?? 0);
    const historicalIncidentsAnalyzed = Math.max(
      Number(recStatsRow?.analyzed_sum ?? 0),
      totalHistoricalIncidents
    );

    // Chart 1: Incident Trends (grouped by date)
    const trendRows = this.db
      .prepare(
        `SELECT
           substr(incident_timestamp, 1, 10) AS bucket_date,
           COUNT(*) AS total,
           SUM(CASE WHEN recovery_outcome = 'SUCCESSFUL' THEN 1 ELSE 0 END) AS successful,
           SUM(CASE WHEN recovery_outcome = 'FAILED' THEN 1 ELSE 0 END) AS failed
         FROM incident_memory
         WHERE mode = ? AND project_id = ?
         GROUP BY substr(incident_timestamp, 1, 10)
         ORDER BY bucket_date ASC
         LIMIT 30`
      )
      .all(mode, pid) as Array<{
      bucket_date: string;
      total: number;
      successful: number;
      failed: number;
    }>;

    const incidentTrends = trendRows.map((r) => ({
      date: r.bucket_date,
      total: Number(r.total),
      successful: Number(r.successful),
      failed: Number(r.failed),
    }));

    // Chart 2: Recovery Success vs Failure
    const recoveryOutcomes: LearningAgentCharts['recoveryOutcomes'] = [
      { outcome: 'Successful', count: outcomeCounts.SUCCESSFUL },
      { outcome: 'Partially Successful', count: outcomeCounts.PARTIALLY_SUCCESSFUL },
      { outcome: 'Failed', count: outcomeCounts.FAILED },
      { outcome: 'Inconclusive', count: outcomeCounts.INCONCLUSIVE },
    ];

    // Chart 3: Repeated Root Causes (fallback to top identified root causes if none repeat yet)
    const topRootCauseRows =
      repeatedRootCauseRows.length > 0
        ? repeatedRootCauseRows
        : (this.db
            .prepare(
              `SELECT
                 identified_root_cause AS root_cause,
                 COUNT(*) AS cnt,
                 AVG(root_cause_confidence) AS avg_conf
               FROM incident_memory
               WHERE mode = ? AND project_id = ?
                 AND identified_root_cause IS NOT NULL
                 AND trim(identified_root_cause) != ''
               GROUP BY lower(trim(identified_root_cause))
               ORDER BY cnt DESC
               LIMIT 8`
            )
            .all(mode, pid) as Array<{ root_cause: string; cnt: number; avg_conf: number | null }>);

    const repeatedRootCausesChart = topRootCauseRows.map((r) => ({
      rootCause:
        r.root_cause.length > 48 ? `${r.root_cause.slice(0, 45).trim()}...` : r.root_cause,
      count: Number(r.cnt),
      avgConfidence:
        r.avg_conf === null || r.avg_conf === undefined
          ? null
          : Math.round(Number(r.avg_conf) * 10) / 10,
    }));

    // Chart 4: Recovery Effectiveness by method
    const methodMap = new Map<
      string,
      { attempts: number; successful: number; failed: number; durationSum: number; durationCount: number }
    >();
    for (const eff of effRows) {
      const existing = methodMap.get(eff.recoveryMethod) ?? {
        attempts: 0,
        successful: 0,
        failed: 0,
        durationSum: 0,
        durationCount: 0,
      };
      existing.attempts += eff.totalAttempts;
      existing.successful += eff.successfulCount;
      existing.failed += eff.failedCount;
      if (eff.avgDurationSec !== null) {
        existing.durationSum += eff.avgDurationSec * eff.totalAttempts;
        existing.durationCount += eff.totalAttempts;
      }
      methodMap.set(eff.recoveryMethod, existing);
    }

    const recoveryEffectivenessChart = Array.from(methodMap.entries())
      .map(([method, stats]) => ({
        method: method.length > 36 ? `${method.slice(0, 33).trim()}...` : method,
        successRatePct:
          stats.attempts > 0 ? Math.round((stats.successful / stats.attempts) * 1000) / 10 : 0,
        attempts: stats.attempts,
        successful: stats.successful,
        failed: stats.failed,
        avgDurationSec:
          stats.durationCount > 0
            ? Math.round((stats.durationSum / stats.durationCount) * 10) / 10
            : null,
      }))
      .sort((a, b) => b.attempts - a.attempts || b.successRatePct - a.successRatePct)
      .slice(0, 8);

    // Chart 5: Incident Pattern Analysis
    const patternRows = this.db
      .prepare(
        `SELECT
           incident_type,
           COUNT(*) AS cnt,
           SUM(CASE WHEN recovery_outcome = 'SUCCESSFUL' THEN 1 ELSE 0 END) AS resolved_cnt
         FROM incident_memory
         WHERE mode = ? AND project_id = ?
         GROUP BY incident_type
         ORDER BY cnt DESC
         LIMIT 8`
      )
      .all(mode, pid) as Array<{ incident_type: string; cnt: number; resolved_cnt: number }>;

    const incidentPatterns = patternRows.map((r) => ({
      incidentType:
        r.incident_type.length > 32 ? `${r.incident_type.slice(0, 29).trim()}...` : r.incident_type,
      count: Number(r.cnt),
      repeatedCount: Math.max(0, Number(r.cnt) - 1),
      resolvedCount: Number(r.resolved_cnt),
    }));

    return {
      metrics: {
        totalHistoricalIncidents,
        similarIncidentsFound,
        successfulRecoveryPatterns,
        failedRecoveryPatterns,
        repeatedRootCauses,
        recoverySuccessRatePct,
        recoverySampleSize,
        recommendationsGenerated,
        historicalIncidentsAnalyzed,
      },
      charts: {
        incidentTrends,
        recoveryOutcomes,
        repeatedRootCauses: repeatedRootCausesChart,
        recoveryEffectiveness: recoveryEffectivenessChart,
        incidentPatterns,
      },
    };
  }

  // ---------------------------------------------------------------------------
  // Backup & Retention Controls (Path-Confined, Audited)
  // ---------------------------------------------------------------------------

  public async createDatabaseBackup(
    actor: string,
    role: string,
    mode: OperatingMode,
    projectId?: string
  ): Promise<SqliteBackupSummary> {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const fileName = `sentinel_memory_${stamp}.sqlite`;
    const resolvedTarget = path.resolve(this.backupDir, fileName);
    const resolvedRoot = path.resolve(this.backupDir);

    if (!resolvedTarget.startsWith(`${resolvedRoot}${path.sep}`)) {
      throw new Error('Invalid backup path.');
    }

    await backup(this.db, resolvedTarget);
    const stat = fs.statSync(resolvedTarget);

    this.addLearningAudit({
      actor,
      role,
      action: 'SQLITE_BACKUP_CREATED',
      targetId: fileName,
      mode,
      projectId,
      details: `Backup created (${stat.size} bytes)`,
    });

    return {
      fileName,
      createdAt: stat.mtime.toISOString(),
      sizeBytes: stat.size,
    };
  }

  public listDatabaseBackups(): SqliteBackupSummary[] {
    if (!fs.existsSync(this.backupDir)) return [];
    const entries = fs
      .readdirSync(this.backupDir)
      .filter((name) => name.startsWith('sentinel_memory_') && name.endsWith('.sqlite'));

    return entries
      .map((fileName) => {
        const full = path.join(this.backupDir, fileName);
        const stat = fs.statSync(full);
        return {
          fileName,
          createdAt: stat.mtime.toISOString(),
          sizeBytes: stat.size,
        };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 15);
  }

  public applyRetentionPolicy(
    mode: OperatingMode,
    projectId: string,
    maxDays: number,
    maxRecords: number,
    actor: string,
    role: string
  ): { deletedCount: number } {
    const pid = sanitizeProjectId(projectId);
    const safeDays = Math.max(1, Math.min(3650, Math.round(maxDays)));
    const safeRecords = Math.max(50, Math.min(100000, Math.round(maxRecords)));
    const cutoffIso = new Date(Date.now() - safeDays * 24 * 60 * 60 * 1000).toISOString();

    return this.runInTransaction(() => {
      const ageRes = this.db
        .prepare(
          `DELETE FROM incident_memory
           WHERE mode = ? AND project_id = ? AND incident_timestamp < ?`
        )
        .run(mode, pid, cutoffIso);

      const capRes = this.db
        .prepare(
          `DELETE FROM incident_memory
           WHERE id IN (
             SELECT id FROM incident_memory
             WHERE mode = ? AND project_id = ?
             ORDER BY incident_timestamp DESC, id DESC
             LIMIT -1 OFFSET ?
           )`
        )
        .run(mode, pid, safeRecords);

      const deletedCount = Number(ageRes.changes ?? 0) + Number(capRes.changes ?? 0);

      this.insertAuditInternal({
        actor,
        role,
        action: 'RETENTION_POLICY_APPLIED',
        targetId: `${mode}:${pid}`,
        mode,
        projectId: pid,
        details: `maxDays=${safeDays}, maxRecords=${safeRecords}, deleted=${deletedCount}`,
      });

      return { deletedCount };
    });
  }
}

let singletonDb: OperationalMemoryDB | null = null;

export function getOperationalMemoryDb(): OperationalMemoryDB {
  if (!singletonDb) {
    singletonDb = new OperationalMemoryDB();
  }
  return singletonDb;
}
