/**
 * Writing to the append-only audit log.
 */

import { trace } from "@opentelemetry/api";
import { auditEvents } from "../schema";
import type { Database } from "../client";

/** Anything that can run an insert: the db itself or an open transaction. */
type Executor = Pick<Database, "insert">;

export interface AuditEntry {
  actorType: "creator" | "operator" | "system";
  actorId?: string | null;
  action: string;
  entityType?: string;
  entityId?: string;
  before?: unknown;
  after?: unknown;
}

/**
 * Insert one audit row. Pass the transaction (`tx`) when the audit must commit
 * or roll back together with the change it describes, which is almost always.
 *
 * The current trace id is stored too, so the dashboard's Activity page can link
 * each row to its trace in Grafana.
 */
export async function recordAudit(executor: Executor, entry: AuditEntry): Promise<void> {
  const traceId = trace.getActiveSpan()?.spanContext().traceId ?? null;

  await executor.insert(auditEvents).values({
    actorType: entry.actorType,
    actorId: entry.actorId ?? null,
    action: entry.action,
    entityType: entry.entityType ?? null,
    entityId: entry.entityId ?? null,
    before: entry.before ?? null,
    after: entry.after ?? null,
    traceId,
  });
}
