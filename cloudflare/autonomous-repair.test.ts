import assert from "node:assert/strict";
import { test } from "node:test";
import { autoMergeSafe, safePath } from "./autonomous-repair";

test("repair path policy rejects authentication, billing, admin and deployment files", () => {
  for (const path of [
    "cloudflare/billing-routes.ts",
    "cloudflare/admin-routes.ts",
    "cloudflare/worker.ts",
    "cloudflare/autonomous-engineer.ts",
    "src/pages/AdminDashboardPage.tsx",
    "src/pages/SettingsPage.tsx",
    "supabase/migrations/repair.sql",
    ".github/workflows/deploy.yml",
  ]) assert.equal(safePath(path), false, path);
});

test("repair path policy permits bounded application source files", () => {
  assert.equal(safePath("cloudflare/app-routes.ts"), true);
  assert.equal(safePath("src/pages/ConnectionsPage.tsx"), true);
  assert.equal(safePath("src/components/common/NJSAssistantWidget.tsx"), true);
});

test("unattended merge is limited to non-sensitive shared components", () => {
  assert.equal(autoMergeSafe(["src/components/common/NJSAssistantWidget.tsx"]), true);
  assert.equal(autoMergeSafe(["cloudflare/app-routes.ts"]), false);
  assert.equal(autoMergeSafe(["src/pages/ConnectionsPage.tsx"]), false);
  assert.equal(autoMergeSafe(["src/components/common/NJSAssistantWidget.tsx", "cloudflare/app-routes.ts"]), false);
});
