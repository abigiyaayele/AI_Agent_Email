import { expect, test } from "@playwright/test";
import { expectNoHorizontalScroll } from "./helpers";

test("add an expense, set a budget, add a bill and pay it", async ({ page }) => {
  const tag = Date.now().toString(36);
  await page.goto("/lifestyle/money");
  await expect(page.getByRole("heading", { name: "Money & Budgeting" })).toBeVisible();
  await page.getByRole("button", { name: "Expense" }).click();
  const dialog = page.getByRole("dialog", { name: "Add a transaction" });
  await dialog.getByLabel("Amount").fill("850");
  await dialog.getByLabel("What was it?").fill(`Groceries ${tag}`);
  await dialog.getByRole("button", { name: "Add expense" }).click();
  await expect(page.getByText(`Groceries ${tag}`)).toBeVisible();
  await expectNoHorizontalScroll(page);

  await page.goto("/lifestyle/money/budget");
  const limit = page.getByLabel(/Monthly limit for Food and groceries/);
  await limit.fill("1000");
  await limit.press("Enter");
  await expect(page.getByText("Close to limit")).toBeVisible();

  await page.goto("/lifestyle/money/bills");
  await page.getByRole("button", { name: /New bill/ }).first().click();
  const bill = page.getByRole("dialog", { name: "New recurring bill" });
  await bill.getByRole("button", { name: /Internet/ }).click();
  await bill.getByLabel("Amount").fill("1500");
  await bill.getByRole("button", { name: "Add bill" }).click();
  await expect(page.getByText("Internet").first()).toBeVisible();
  await page.getByRole("button", { name: "Mark paid" }).first().click();
  await page.getByRole("dialog", { name: "Pay Internet" }).getByRole("button", { name: "Mark paid" }).click();
  await expect(page.getByText(/last paid for/)).toBeVisible();
  await expectNoHorizontalScroll(page);
});
