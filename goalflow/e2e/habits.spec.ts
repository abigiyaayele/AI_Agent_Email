import { expect, test } from "@playwright/test";
import { expectNoHorizontalScroll } from "./helpers";

test("create a habit, check it off, and see the streak and calendar", async ({ page }) => {
  const name = `Meditate ${Date.now().toString(36)}`;
  await page.goto("/habits");
  await page.getByRole("button", { name: /New habit|Create your first habit/ }).first().click();
  const dialog = page.getByRole("dialog", { name: "New habit" });
  await dialog.getByLabel("Habit").fill(name);
  await dialog.getByRole("button", { name: "Add habit" }).click();
  await expect(page.getByRole("link", { name }).first()).toBeVisible();

  await page.getByRole("button", { name: `Mark ${name} done today` }).click();
  await expect(page.getByRole("button", { name: new RegExp(`${name}: done today`) })).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(page.getByRole("button", { name: new RegExp(`${name}: done today`) })).toHaveAttribute("aria-pressed", "true");
  await expectNoHorizontalScroll(page);

  await page.getByRole("link", { name }).first().click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
  await expect(page.getByText("1 day", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("table")).toBeVisible();
  await expectNoHorizontalScroll(page);
});

test("progress page shows today's completion and trends", async ({ page }) => {
  await page.goto("/progress");
  await expect(page.getByText("Today's completion")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Weekly progress" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Productivity trends" })).toBeVisible();
  await page.getByRole("link", { name: "90 days" }).click();
  await expect(page).toHaveURL(/trend=90/);
  await expectNoHorizontalScroll(page);
});
