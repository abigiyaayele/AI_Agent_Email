import { expect, test } from "@playwright/test";
import { expectNoHorizontalScroll } from "./helpers";

test("track an amount, then a habit to quit", async ({ page }) => {
  const water = `Water ${Date.now().toString(36)}`;
  await page.goto("/habits");
  await page.getByRole("button", { name: /New habit|Create your first habit/ }).first().click();
  let dialog = page.getByRole("dialog", { name: "New habit" });
  await dialog.getByLabel("Habit").fill(water);
  await dialog.getByLabel("Track it by").selectOption("amount");
  await dialog.getByLabel("Daily target").fill("3");
  await dialog.getByLabel("Unit").fill("glasses");
  await dialog.getByLabel("Daily reminder").fill("15:00");
  await dialog.getByRole("button", { name: "Add habit" }).click();
  await expect(page.getByRole("link", { name: water }).first()).toBeVisible();

  const add = page.getByRole("button", { name: new RegExp(`Add 1 glasses to ${water}`) });
  await add.click();
  await expect(page.getByRole("button", { name: "1 / 3 glasses" })).toBeVisible();
  // Set the day's total in the log dialog.
  await page.getByRole("button", { name: "1 / 3 glasses" }).click();
  dialog = page.getByRole("dialog", { name: `Log ${water}` });
  await dialog.getByRole("button", { name: "+2" }).click();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await page.reload();
  await expect(page.getByRole("button", { name: "3 / 3 glasses" })).toBeVisible();
  await expect(page.getByText("15:00").first()).toBeVisible();

  const snacks = `Snacks ${Date.now().toString(36)}`;
  await page.getByRole("button", { name: "New habit" }).click();
  dialog = page.getByRole("dialog", { name: "New habit" });
  await dialog.getByText("Quit", { exact: true }).click();
  await dialog.getByLabel("Habit").fill(snacks);
  await dialog.getByRole("button", { name: "Add habit" }).click();
  const shield = page.getByRole("button", { name: new RegExp(`${snacks}: clean today`) });
  await expect(shield).toHaveAttribute("aria-pressed", "false");
  await shield.click();
  await expect(page.getByRole("button", { name: new RegExp(`${snacks}: slip logged today`) })).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(page.getByText("slip today").first()).toBeVisible();
  await expectNoHorizontalScroll(page);
});
