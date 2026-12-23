import { expect, test } from "@playwright/test";
import { expectNoHorizontalScroll } from "./helpers";

test("tag tasks, bulk edit them, duplicate one and reuse it as a template", async ({ page }) => {
  const stamp = Date.now().toString(36);
  const title = `Weekly report ${stamp}`;
  const tag = `e2e${stamp}`;

  await page.goto("/tasks");
  await page.getByRole("button", { name: "New task" }).click();
  const dialog = page.getByRole("dialog", { name: "New task" });
  await dialog.getByLabel("Title").fill(title);
  await dialog.getByLabel("Tags").fill(`${tag}, work`);
  await dialog.getByRole("button", { name: "Create task" }).click();
  await expect(page.getByRole("link", { name: title })).toBeVisible();

  // Filter by tag from the chip on the row.
  await page.getByRole("link", { name: `#${tag}` }).first().click();
  await expect(page).toHaveURL(new RegExp(`tag=${tag}`));
  await expect(page.getByRole("link", { name: title })).toBeVisible();

  // Bulk edit: select the task and raise its priority.
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.getByLabel(`Select ${title}`).check();
  await page.getByLabel("Set priority of selected tasks").selectOption("critical");
  await expect(page.getByRole("status").filter({ hasText: "Updated 1 task." })).toBeVisible();
  await page.getByRole("button", { name: `Remove tag work from selected tasks` }).click();
  await expect(page.getByRole("button", { name: `Remove tag work from selected tasks` })).toHaveCount(0);
  await expectNoHorizontalScroll(page);

  // Duplicate opens the copy.
  await page.getByRole("button", { name: "Done selecting" }).click();
  await page.getByRole("link", { name: title }).click();
  await page.getByRole("button", { name: "Duplicate" }).click();
  await expect(page.getByRole("heading", { name: `${title} (copy)` })).toBeVisible();

  // Save as a template, then make a new task from it.
  await page.getByRole("button", { name: "Save as template" }).click();
  const save = page.getByRole("dialog", { name: "Save as template" });
  await save.getByLabel("Template name").fill(`Report ${stamp}`);
  await save.getByRole("button", { name: "Save template" }).click();
  await expect(save.getByText(`Saved as template “Report ${stamp}”.`)).toBeVisible();

  await page.goto("/tasks");
  await page.getByRole("button", { name: "Templates" }).click();
  const templates = page.getByRole("dialog", { name: "Task templates" });
  await templates.getByRole("listitem").filter({ hasText: `Report ${stamp}` }).getByRole("button", { name: "Use" }).click();
  await expect(page).toHaveURL(/\/tasks\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: `${title} (copy)` })).toBeVisible();
  await expect(page.getByText("Created from template")).toBeVisible();
});
