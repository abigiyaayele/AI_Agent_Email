import { expect, test } from "@playwright/test";
import { quickAdd } from "./helpers";

test("AI routines run from Settings and the AI switch pauses the AI", async ({ page }) => {
  // Something to plan.
  await page.goto("/today");
  await quickAdd(page, "Write the project report", { minutes: 60 });

  await page.goto("/settings#ai");
  const card = page.locator("#ai");
  await card.getByLabel(/Morning plan, every day/).check();
  await card.getByRole("button", { name: "Save AI settings" }).click();
  await expect(card.getByText("AI settings saved.")).toBeVisible();

  await card.getByRole("button", { name: "Run morning plan now" }).click();
  await expect(card.getByRole("status").filter({ hasText: /^Done/ })).toBeVisible({ timeout: 30_000 });
  await expect(card.getByRole("listitem").filter({ hasText: "Morning plan" }).first()).toContainText("run by you");

  // The run's conversation holds the plan, which waits for Accept.
  await card.getByRole("link", { name: "Open" }).first().click();
  await expect(page).toHaveURL(/\/chat\?c=/);
  await expect(page.getByText(/Plan my day/).first()).toBeVisible();

  // Pause the AI: routines can't be started and the chat says the built-in assistant answers.
  await page.goto("/settings#ai");
  await card.getByLabel("Let the AI help me").uncheck();
  await card.getByRole("button", { name: "Save AI settings" }).click();
  await expect(card.getByText(/The AI is off/)).toBeVisible();
  await page.reload();
  await expect(card.getByText("Off", { exact: true })).toBeVisible();
  await expect(card.getByRole("button", { name: "Run morning plan now" })).toBeDisabled();
  await page.goto("/chat");
  await expect(page.getByText(/The AI is turned off in Settings/)).toBeVisible();

  // And back on.
  await page.goto("/settings#ai");
  await card.getByLabel("Let the AI help me").check();
  await card.getByRole("button", { name: "Save AI settings" }).click();
  await expect(card.getByText("AI settings saved.")).toBeVisible();
});
