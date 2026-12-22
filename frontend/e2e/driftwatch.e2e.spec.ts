import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const MOCK_TARGET_ADMIN = process.env.E2E_MOCK_TARGET_URL || "http://localhost:4080";
const MAILPIT_API = process.env.E2E_MAILPIT_URL || "http://localhost:8025/api/v1";
const MONITOR_TARGET_URL = process.env.E2E_MONITOR_TARGET_URL || "http://mock-target/";
const SCREENSHOTS_DIR = path.resolve(__dirname, "../../docs/screenshots");

interface MailpitMessageSummary {
  ID: string;
  Subject: string;
  To: Array<{ Address: string }>;
}

async function setMockMode(mode: "200" | "500" | "slow" | "invalid" | "schema-drift") {
  const res = await fetch(`${MOCK_TARGET_ADMIN}/_mode`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode }),
  });
  expect(res.ok).toBe(true);
}

async function findMailpitMessages(recipient: string, subjectIncludes: string) {
  const res = await fetch(`${MAILPIT_API}/messages?limit=50`);
  if (!res.ok) return [];
  const data = (await res.json()) as { messages?: MailpitMessageSummary[] };
  return (data.messages ?? []).filter(
    (m) =>
      m.To.some((to) => to.Address.toLowerCase() === recipient.toLowerCase()) &&
      m.Subject.includes(subjectIncludes),
  );
}

async function waitForMailpitMessage(
  recipient: string,
  subjectIncludes: string,
  timeoutMs = 150_000,
): Promise<{ id: string; subject: string; text: string }> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const matches = await findMailpitMessages(recipient, subjectIncludes);
    if (matches[0]) {
      const detailRes = await fetch(`${MAILPIT_API}/message/${matches[0].ID}`);
      if (detailRes.ok) {
        const detail = (await detailRes.json()) as { ID: string; Subject: string; Text: string };
        return { id: detail.ID, subject: detail.Subject, text: detail.Text };
      }
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`Timed out waiting for Mailpit email "${subjectIncludes}" to ${recipient}`);
}

async function signOutUser(page: Page) {
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL(/\/login/);
}

async function clickSidebarNav(
  page: Page,
  section: "Dashboard" | "Monitors" | "Incidents" | "Settings",
) {
  await page
    .locator('aside[aria-label="Workspace sidebar"]')
    .getByRole("button", { name: new RegExp(`^${section}`, "i") })
    .click();
}

test.describe("DriftWatch End-to-End Flow", () => {
  test.beforeAll(async () => {
    fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
    await setMockMode("200");
  });

  test.afterAll(async () => {
    await setMockMode("200").catch(() => {});
  });

  test("register, login, verified alerts, monitor failure & recovery, schema drift & accept, logout, and cross-user isolation", async ({
    page,
  }) => {
    const suffix = crypto.randomBytes(4).toString("hex");
    const user1Email = `e2e_u1_${suffix}@example.com`;
    const user2Email = `e2e_u2_${suffix}@example.com`;
    const alertEmail = `e2e_alerts_${suffix}@example.com`;
    const password = `StrongPass!${crypto.randomBytes(6).toString("hex")}`;
    const captureScreenshots = process.env.CAPTURE_SCREENSHOTS === "1";

    // 1. Public routes check (no unauthenticated 401 polling or /_vercel/insights errors) & screenshot
    const publicHttpErrors: string[] = [];
    const publicConsoleErrors: string[] = [];
    const onResponse = (res: { status: () => number; url: () => string }) => {
      const url = res.url();
      if (
        res.status() === 401 &&
        /\/api\/v1\/(dashboard|monitors|incidents|auth\/refresh)/.test(url)
      ) {
        publicHttpErrors.push(`${res.status()} ${url}`);
      }
      if (res.status() >= 400 && url.includes("/_vercel/insights")) {
        publicHttpErrors.push(`${res.status()} ${url}`);
      }
    };
    const onConsole = (msg: { type: () => string; text: () => string }) => {
      if (msg.type() === "error") {
        publicConsoleErrors.push(msg.text());
      }
    };
    page.on("response", onResponse);
    page.on("console", onConsole);

    await page.goto("/");
    await expect(page.getByText("Know when your API")).toBeVisible();
    await page.waitForTimeout(1500);
    if (captureScreenshots) {
      await page.screenshot({ path: path.join(SCREENSHOTS_DIR, "landing.png") });
    }
    await page.goto("/login");
    await expect(page.getByRole("button", { name: "Login", exact: true })).toBeVisible();
    await page.goto("/register");
    await expect(page.getByRole("button", { name: "Create account" })).toBeVisible();

    page.off("response", onResponse);
    page.off("console", onConsole);
    expect(publicHttpErrors).toEqual([]);
    expect(publicConsoleErrors).toEqual([]);

    // 2. Register User 1 -> lands on /dashboard
    await page.goto("/register");
    await page.getByLabel("Full name").fill("E2E Operator One");
    await page.getByLabel("Email").fill(user1Email);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Create account" }).click();
    await page.waitForURL(/\/dashboard/);
    await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();

    // 3. Log out and log back in as User 1
    await signOutUser(page);
    await page.getByLabel("Email").fill(user1Email);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Login", exact: true }).click();
    await page.waitForURL(/\/dashboard/);
    await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();

    // 4. Add Email alert channel & verify via Mailpit link
    await clickSidebarNav(page, "Settings");
    await page.waitForURL(/\/settings/);
    await page.getByRole("button", { name: "Add channel" }).click();
    await page.getByPlaceholder("alerts@company.dev").fill(alertEmail);
    await page.getByRole("button", { name: "Save channel" }).click();
    await expect(page.getByText("Resend verification")).toBeVisible();

    const verifyEmail = await waitForMailpitMessage(alertEmail, "Verify your alert email address", 30_000);
    const urlMatch = verifyEmail.text.match(/https?:\/\/[^\s]+token=[^\s]+/);
    expect(urlMatch).not.toBeNull();
    await page.goto(urlMatch![0]);
    await page.waitForURL(/\/settings/);
    await expect(page.getByText("Verified", { exact: true }).first()).toBeVisible();

    // 5. Add a 1-minute monitor pointing to the mock target (failureThreshold = 1)
    await clickSidebarNav(page, "Monitors");
    await page.waitForURL(/\/monitors/);
    await page.getByRole("button", { name: "Add monitor" }).click();
    await page.waitForURL(/\/monitors\/new/);
    await page.getByLabel("Monitor name").fill("E2E Mock Orders");
    await page.getByLabel("Endpoint URL").fill(MONITOR_TARGET_URL);
    await page.getByLabel("Check interval").selectOption("1");
    await page.getByLabel("Failure threshold").selectOption("1");
    await page.getByRole("button", { name: "Save monitor" }).click();
    await page.waitForURL(/\/monitors\/(?!new$)[a-z0-9]+$/i);
    const monitorUrl = page.url();
    const monitorId = monitorUrl.split("/").pop()!;

    // Capture baseline schema v1
    await page.getByRole("button", { name: "Capture baseline" }).click();
    await expect(page.getByText("v1 · active")).toBeVisible();

    // 6. Trigger failure (mock mode = 500) -> opens 1 AVAILABILITY incident + sends 1 OPENED alert
    await setMockMode("500");
    await waitForMailpitMessage(alertEmail, "INCIDENT OPENED: E2E Mock Orders (AVAILABILITY)", 120_000);
    const openedAvailMsgs = await findMailpitMessages(
      alertEmail,
      "INCIDENT OPENED: E2E Mock Orders (AVAILABILITY)",
    );
    expect(openedAvailMsgs).toHaveLength(1);

    await clickSidebarNav(page, "Dashboard");
    await page.waitForURL(/\/dashboard/);
    await expect(page.getByText("E2E Mock Orders availability failure")).toBeVisible({
      timeout: 35_000,
    });
    if (captureScreenshots) {
      await page.screenshot({ path: path.join(SCREENSHOTS_DIR, "dashboard.png") });
    }

    await clickSidebarNav(page, "Incidents");
    await page.waitForURL(/\/incidents/);
    await expect(page.getByText("E2E Mock Orders availability failure").first()).toBeVisible();
    if (captureScreenshots) {
      await page.screenshot({ path: path.join(SCREENSHOTS_DIR, "incidents.png") });
    }

    // 7. Restore mock target -> 2 healthy checks resolve incident + emit 1 RESOLVED alert
    await setMockMode("200");
    await waitForMailpitMessage(alertEmail, "INCIDENT RESOLVED: E2E Mock Orders (AVAILABILITY)", 160_000);
    const resolvedAvailMsgs = await findMailpitMessages(
      alertEmail,
      "INCIDENT RESOLVED: E2E Mock Orders (AVAILABILITY)",
    );
    expect(resolvedAvailMsgs).toHaveLength(1);

    await page.getByRole("tab", { name: /Resolved/i }).click();
    await expect(page.getByText("E2E Mock Orders availability failure").first()).toBeVisible({
      timeout: 35_000,
    });

    // 8. Trigger schema drift -> detect path diffs -> accept change in UI
    await setMockMode("schema-drift");
    await waitForMailpitMessage(alertEmail, "INCIDENT OPENED: E2E Mock Orders (SCHEMA)", 120_000);

    await clickSidebarNav(page, "Monitors");
    await page.waitForURL(/\/monitors/);
    await page.getByText("E2E Mock Orders").first().click();
    await page.waitForURL(/\/monitors\/(?!new$)[a-z0-9]+$/i);
    await expect(page.getByText("$.user.id")).toBeVisible({ timeout: 35_000 });
    await expect(page.getByText("Type changed")).toBeVisible();
    if (captureScreenshots) {
      await page.getByText("$.user.id").scrollIntoViewIfNeeded();
      await page.waitForTimeout(400);
      await page.screenshot({ path: path.join(SCREENSHOTS_DIR, "monitor-detail.png") });
    }

    await page.getByRole("button", { name: "Accept change" }).click();
    await expect(page.getByText("v2 · active")).toBeVisible();
    await waitForMailpitMessage(alertEmail, "INCIDENT RESOLVED: E2E Mock Orders (SCHEMA)", 30_000);

    await setMockMode("200");

    // 9. Log out User 1 -> Register User 2 -> Verify cross-user isolation
    await signOutUser(page);
    await page.goto("/register");
    await page.getByLabel("Full name").fill("E2E Operator Two");
    await page.getByLabel("Email").fill(user2Email);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Create account" }).click();
    await page.waitForURL(/\/dashboard/);

    await expect(page.getByText("E2E Mock Orders")).toHaveCount(0);
    await clickSidebarNav(page, "Monitors");
    await page.waitForURL(/\/monitors/);
    await expect(page.getByText("No monitors yet")).toBeVisible();

    await clickSidebarNav(page, "Incidents");
    await page.waitForURL(/\/incidents/);
    await expect(page.getByText("No open incidents")).toBeVisible();

    await page.goto(`/monitors/${monitorId}`);
    await expect(page.getByText("Unable to load monitor")).toBeVisible();

    // Clean up both E2E accounts cleanly via UI Delete account
    await clickSidebarNav(page, "Settings");
    await page.waitForURL(/\/settings/);
    await page.getByRole("button", { name: "Delete account" }).click();
    await page.getByPlaceholder("DELETE").fill("DELETE");
    await page.getByRole("button", { name: "Confirm delete" }).click();
    await page.waitForURL(/\/login/);

    await page.getByLabel("Email").fill(user1Email);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Login", exact: true }).click();
    await page.waitForURL(/\/dashboard/);
    await clickSidebarNav(page, "Settings");
    await page.waitForURL(/\/settings/);
    await page.getByRole("button", { name: "Delete account" }).click();
    await page.getByPlaceholder("DELETE").fill("DELETE");
    await page.getByRole("button", { name: "Confirm delete" }).click();
    await page.waitForURL(/\/login/);
  });
});
