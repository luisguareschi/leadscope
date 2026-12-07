import type { Logger } from "../lib/logger.js";
import { reportError, withBackgroundTrace } from "../lib/monitoring.js";

export type PushEvent =
  | {
      kind: "needs_human";
      companyId: string;
      threadId: string;
      leadLabel: string;
      reason: string | null;
    }
  | {
      kind: "handed_off";
      companyId: string;
      threadId: string;
      leadLabel: string;
      summary: string | null;
    }
  | {
      kind: "paused_reply";
      companyId: string;
      threadId: string;
      assignedToId: string | null;
      leadLabel: string;
      preview: string;
    }
  | {
      kind: "new_lead";
      companyId: string;
      threadId: string;
      leadLabel: string;
      preview: string;
      source: "whatsapp" | "form";
    };

/**
 * Dispatches Web Push notifications in the background so webhooks and bot turns never wait on
 * push services. Tracks in-flight deliveries so tests and shutdown can drain them deterministically.
 */
export class PushQueue {
  private readonly inflight = new Set<Promise<void>>();

  constructor(
    private readonly handler: (event: PushEvent) => Promise<void>,
    private readonly logger: Logger,
  ) {}

  enqueue(event: PushEvent): void {
    const task = withBackgroundTrace(
      "push.notify",
      "task.push",
      {
        "leadscope.company_id": event.companyId,
        "leadscope.thread_id": event.threadId,
        "leadscope.push_event": event.kind,
      },
      () => this.handler(event),
      (error) => {
        this.logger.error(
          {
            err: error,
            companyId: event.companyId,
            threadId: event.threadId,
            kind: event.kind,
          },
          "push notification dispatch failed",
        );
        reportError(error, {
          job: "push_queue",
          companyId: event.companyId,
          threadId: event.threadId,
          kind: event.kind,
        });
      },
    ).finally(() => {
      this.inflight.delete(task);
    });
    this.inflight.add(task);
  }

  /** Resolves when every queued push delivery has settled. Tests and shutdown use it. */
  async drain(): Promise<void> {
    while (this.inflight.size > 0) {
      await Promise.all([...this.inflight]);
    }
  }
}
