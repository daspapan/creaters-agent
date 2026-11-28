/**
 * Typed domain errors.
 *
 * Each error carries a stable `code` string. The API maps codes to HTTP status
 * codes in one place (apps/api/src/plugins/errors.ts), so business code never
 * needs to know about HTTP.
 */

export class DomainError extends Error {
  /** Machine-readable error code, e.g. "INVALID_TRANSITION". */
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = new.target.name;
    this.code = code;
  }
}

/** The requested status change is not in the transition table. */
export class InvalidTransitionError extends DomainError {
  constructor(from: string, to: string) {
    super("INVALID_TRANSITION", `Cannot move a story from ${from} to ${to}.`);
  }
}

/** The status change exists, but this actor is not allowed to make it. */
export class ForbiddenTransitionError extends DomainError {
  constructor(from: string, to: string, actor: string) {
    super("FORBIDDEN_TRANSITION", `The ${actor} role cannot move a story from ${from} to ${to}.`);
  }
}

/** A record was not found (story, post, render job...). */
export class NotFoundError extends DomainError {
  constructor(entity: string, id: string) {
    super("NOT_FOUND", `${entity} ${id} was not found.`);
  }
}

/** Someone else changed the record first (optimistic locking). */
export class ConflictError extends DomainError {
  constructor(message: string) {
    super("CONFLICT", message);
  }
}
