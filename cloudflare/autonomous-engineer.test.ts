import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeRecommendation } from "./autonomous-engineer";
import { autoMergeSafe, categoryCandidates, isSensitiveRepairRequest, safePath } from "./autonomous-repair";

test("the model cannot self-approve a pull request action", () => {
  const action = normalizeRecommendation({
    actionType: "create_pull_request",
    title: "Create a repair PR",
    description: "Prepare a narrow fix and run CI.",
    riskLevel: "low",
    requiresApproval: false,
  });
  assert.equal(action?.requiresApproval, true);
  assert.equal(action?.status, "approval_required");
  assert.match(String(action?.approvalReason), /explicit approval/i);
});

test("diagnostic recommendations do not require infrastructure approval", () => {
  const action = normalizeRecommendation({
    actionType: "diagnostic",
    title: "Inspect failed workflow",
    description: "Read the failed workflow summary.",
    riskLevel: "low",
  });
  assert.equal(action?.requiresApproval, false);
  assert.equal(action?.status, "proposed");
});

test("unknown action types are downgraded to approval-gated other actions", () => {
  const action = normalizeRecommendation({
    actionType: "delete_production_database",
    title: "Cleanup",
    description: "This should never be executable.",
    riskLevel: "critical",
    requiresApproval: false,
  });
  assert.equal(action?.actionType, "other");
  assert.equal(action?.requiresApproval, true);
});

test("safety exclusions do not turn a harmless investigation into a sensitive repair", () => {
  const task = [
    "Investigate why the dashboard returns an intermittent 503 error.",
    "Do not modify authentication, authorization, billing, Paystack, customer data, database schemas, secrets, security policies, or deployment configuration without explicit administrator approval.",
  ].join(" ");
  assert.equal(isSensitiveRepairRequest("technical", task), false);
});

test("a direct request to repair a login failure remains approval-gated", () => {
  assert.equal(isSensitiveRepairRequest("technical", "Please fix the login failure affecting business users."), true);
});

test("a reported authentication symptom remains approval-gated", () => {
  assert.equal(isSensitiveRepairRequest("technical", "The authentication flow is broken for returning users."), true);
});

test("billing and account categories always require manual review", () => {
  assert.equal(isSensitiveRepairRequest("billing", "Investigate a page rendering issue."), true);
  assert.equal(isSensitiveRepairRequest("account", "Investigate a page rendering issue."), true);
});


test("technical repair investigations include the shared NJS Assistant component", () => {
  const candidates = categoryCandidates("technical");
  assert.ok(candidates.includes("src/components/common/NJSAssistantWidget.tsx"));
  assert.ok(candidates.length <= 6);
  assert.equal(safePath("src/components/common/NJSAssistantWidget.tsx"), true);
  assert.equal(autoMergeSafe(["src/components/common/NJSAssistantWidget.tsx"]), true);
});

test("technical repair candidates retain sensitive-path exclusions", () => {
  for (const path of categoryCandidates("technical")) {
    assert.equal(safePath(path), true, `technical candidate must remain allowlisted: ${path}`);
  }
});
