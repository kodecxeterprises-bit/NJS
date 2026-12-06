// Regression coverage for Gemini replies, human takeover, and safe escalation.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { maybeAutoReplySupportTicket } from "./support-ai";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function createSupportDb(initialMode = "ai", initialReplies: Record<string, unknown>[] = []) {
  const state = {
    ticket: {
      id: "ticket-123",
      support_mode: initialMode,
      assigned_agent_id: null as string | null,
      human_requested_at: null as string | null,
    },
    replies: [...initialReplies],
  };

  class Query {
    table: string;
    operation = "select";
    values: Record<string, unknown> | null = null;
    filters: Array<[string, string, unknown]> = [];

    constructor(table: string) {
      this.table = table;
    }

    select(_columns?: string) { return this; }
    eq(column: string, value: unknown) { this.filters.push(["eq", column, value]); return this; }
    neq(column: string, value: unknown) { this.filters.push(["neq", column, value]); return this; }
    order(_column: string, _options?: unknown) { return this; }
    limit(_count: number) { return this; }
    update(values: Record<string, unknown>) { this.operation = "update"; this.values = values; return this; }
    insert(values: Record<string, unknown>) { this.operation = "insert"; this.values = values; return this; }
    maybeSingle() { return Promise.resolve(this.execute()); }
    single() { return Promise.resolve(this.execute()); }
    then<TResult1 = any, TResult2 = never>(
      onfulfilled?: ((value: any) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null,
    ): Promise<TResult1 | TResult2> {
      return Promise.resolve(this.execute()).then(onfulfilled ?? undefined, onrejected ?? undefined);
    }

    execute() {
      if (this.table === "support_replies" && this.operation === "select") {
        const ticketId = this.filters.find(([kind, column]) => kind === "eq" && column === "ticket_id")?.[2];
        const rows = state.replies
          .filter((row) => ticketId === undefined || row.ticket_id === ticketId)
          .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
        return { data: rows, error: null };
      }

      if (this.table === "support_tickets" && this.operation === "select") {
        return { data: state.ticket, error: null };
      }

      if (this.table === "support_tickets" && this.operation === "update") {
        const matches = this.filters.every(([kind, column, value]) => {
          const current = (state.ticket as any)[column];
          return kind === "eq" ? current === value : current !== value;
        });
        if (!matches) return { data: null, error: null };
        Object.assign(state.ticket, this.values);
        return { data: { id: state.ticket.id }, error: null };
      }

      if (this.table === "support_replies" && this.operation === "insert") {
        const row = {
          id: "ai-reply-" + (state.replies.length + 1),
          created_at: new Date().toISOString(),
          ...(this.values ?? {}),
        };
        state.replies.push(row);
        return { data: row, error: null };
      }

      throw new Error("Unexpected fake support query: " + this.table + " " + this.operation);
    }
  }

  return {
    state,
    from(table: string) {
      return new Query(table);
    },
  };
}

const customerReply = {
  id: "customer-reply-1",
  ticket_id: "ticket-123",
  sender_name: "Customer",
  is_admin: false,
  message: "Where can I find business opportunities?",
  created_at: "2026-12-06T10:00:00.000Z",
};

test("Gemini answers a routine support question and identifies itself as the AI agent", async () => {
  const db = createSupportDb("ai", [customerReply]);
  let calledGemini = false;

  globalThis.fetch = async (input) => {
    calledGemini = String(input).includes("generativelanguage.googleapis.com");
    return new Response(JSON.stringify({
      candidates: [{
        content: {
          parts: [{
            text: JSON.stringify({
              reply: "Open Opportunities from the NJS navigation to browse available business opportunities.",
              confidence: 0.94,
              needsHuman: false,
            }),
          }],
        },
      }],
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  };

  const result = await maybeAutoReplySupportTicket(
    db,
    { GEMINI_API_KEY: "test-gemini-key" },
    { id: "ticket-123", subject: "Finding opportunities", category: "general", support_mode: "ai" },
    { id: customerReply.id, message: customerReply.message },
  );

  assert.equal(calledGemini, true);
  assert.equal(result.mode, "ai");
  assert.equal(db.state.replies.length, 2);
  assert.equal(db.state.replies[1].sender_name, "NJS AI Support Agent");
  assert.equal(db.state.replies[1].sender_id, null);
  assert.equal(db.state.replies[1].is_admin, true);
});

test("billing tickets are handed to a human without asking Gemini to guess", async () => {
  const db = createSupportDb("ai", [{
    ...customerReply,
    message: "I was charged twice for my subscription. Please refund one payment.",
  }]);

  globalThis.fetch = async () => {
    throw new Error("Gemini must not be called for billing disputes");
  };

  const result = await maybeAutoReplySupportTicket(
    db,
    {},
    { id: "ticket-123", subject: "Duplicate subscription charge", category: "billing", support_mode: "ai" },
    { id: customerReply.id, message: "I was charged twice for my subscription. Please refund one payment." },
  );

  assert.equal(result.mode, "human_requested");
  assert.equal(db.state.ticket.support_mode, "human_requested");
  assert.equal(db.state.replies.length, 2);
  assert.match(String(db.state.replies[1].message), /human support agent/i);
});

test("a human-owned ticket never receives another AI response", async () => {
  const db = createSupportDb("human", [customerReply]);
  let calledGemini = false;
  globalThis.fetch = async () => {
    calledGemini = true;
    throw new Error("Gemini must not be called after human takeover");
  };

  const result = await maybeAutoReplySupportTicket(
    db,
    { GEMINI_API_KEY: "test-gemini-key" },
    { id: "ticket-123", subject: "Human support", category: "general", support_mode: "human" },
    { id: customerReply.id, message: customerReply.message },
  );

  assert.equal(result.mode, "human");
  assert.equal(db.state.replies.length, 1);
  assert.equal(calledGemini, false);
});

test("low-confidence AI answers are escalated rather than sent", async () => {
  const db = createSupportDb("ai", [customerReply]);

  globalThis.fetch = async () => new Response(JSON.stringify({
    candidates: [{
      content: {
        parts: [{
          text: JSON.stringify({
            reply: "Possibly something about your account.",
            confidence: 0.22,
            needsHuman: false,
          }),
        }],
      },
    }],
  }), { status: 200, headers: { "Content-Type": "application/json" } });

  const result = await maybeAutoReplySupportTicket(
    db,
    { GEMINI_API_KEY: "test-gemini-key" },
    { id: "ticket-123", subject: "Unclear request", category: "general", support_mode: "ai" },
    { id: customerReply.id, message: customerReply.message },
  );

  assert.equal(result.mode, "human_requested");
  assert.equal(db.state.ticket.support_mode, "human_requested");
  assert.match(String(db.state.replies[1].message), /human NJS support agent/i);
});
