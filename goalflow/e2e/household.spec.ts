import { expect, test } from "@playwright/test";
import { expectNoHorizontalScroll } from "./helpers";

test("set up a household, do a chore, shop from a list and track stock", async ({ page }) => {
  await page.goto("/lifestyle/household");
  await expect(page.getByRole("heading", { name: "Set up your home 🏡" })).toBeVisible();
  await page.getByLabel("Name").fill("Test home");
  await page.getByRole("button", { name: "Create my household" }).click();
  await expect(page.getByRole("heading", { name: "Test home" })).toBeVisible();
  await expectNoHorizontalScroll(page);

  // Common chores, then tick one off.
  await page.getByRole("button", { name: "Common chores" }).first().click();
  const presets = page.getByRole("dialog", { name: "Add common chores" });
  await presets.getByLabel(/Wash the dishes/).check();
  await presets.getByLabel(/Take out the trash/).check();
  await presets.getByRole("button", { name: "Add 2 chores" }).click();
  await expect(page.getByText("Wash the dishes").first()).toBeVisible();
  await page.getByRole("button", { name: "Mark Wash the dishes done" }).first().click();
  await expect(page.getByText(/did Wash the dishes/)).toBeVisible();

  // A shopping list: add, buy, finish and record the expense.
  await page.goto("/lifestyle/household/shopping");
  await page.getByRole("button", { name: "New list" }).first().click();
  const listDialog = page.getByRole("dialog", { name: "New shopping list" });
  await listDialog.getByLabel("Name").fill("Weekend market");
  await listDialog.getByRole("button", { name: "Create list" }).click();
  await expect(page.getByRole("heading", { name: /Weekend market/ })).toBeVisible();
  await page.getByLabel("Item", { exact: true }).fill("Tomatoes");
  await page.getByLabel(/Estimated price/).fill("120");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("checkbox", { name: "Tomatoes" })).toBeVisible();
  await page.getByRole("checkbox", { name: "Tomatoes" }).click();
  await expect(page.getByRole("checkbox", { name: "Tomatoes" })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("button", { name: "Finish shopping" }).click();
  await page.getByRole("dialog", { name: "Finish shopping" }).getByRole("button", { name: "Done" }).click();
  await expect(page.getByText(/Recorded as an expense/)).toBeVisible();
  await expectNoHorizontalScroll(page);

  // Inventory: something running low goes onto a list.
  await page.goto("/lifestyle/household/inventory");
  await page.getByRole("button", { name: "Add item" }).first().click();
  const inv = page.getByRole("dialog", { name: "Add to inventory" });
  await inv.getByLabel("Item").fill("Rice");
  await inv.getByLabel("Have now").fill("0");
  await inv.getByLabel("Restock at").fill("2");
  await inv.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("out", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Add them to my shopping list" }).click();
  await expect(page).toHaveURL(/\/lifestyle\/household\/shopping\//);
  await expect(page.getByRole("checkbox", { name: "Rice" })).toBeVisible();
  await expectNoHorizontalScroll(page);
});
