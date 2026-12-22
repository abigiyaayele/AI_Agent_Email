import { expect, test } from "@playwright/test";
import { expectNoHorizontalScroll, register } from "./helpers";

test("create a couples goal, invite a partner, and they join and update progress", async ({ page, browser }) => {
  // A second person signs up in their own browser.
  const partnerCtx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const partner = await partnerCtx.newPage();
  const partnerEmail = await register(partner, "Partner");

  const title = `Wedding fund ${Date.now().toString(36)}`;
  await page.goto("/together/new?kind=couple");
  await page.getByLabel("Goal", { exact: true }).fill(title);
  await page.getByLabel("Why it matters").fill("Start married life without debt");
  await page.getByRole("button", { name: /Next/ }).click();
  await page.getByLabel("Unit").fill("$");
  await page.getByLabel("Target", { exact: true }).fill("10000");
  await page.getByRole("button", { name: /Next/ }).click();
  await page.getByRole("button", { name: "1 year" }).click();
  await page.getByRole("button", { name: "Add milestone" }).click();
  await page.getByLabel("Milestone 1", { exact: true }).fill("First $2,500");
  await page.getByRole("button", { name: /Next/ }).click();
  await page.getByLabel("Email address").fill(partnerEmail);
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expectNoHorizontalScroll(page);
  await page.getByRole("button", { name: "Create and invite" }).click();
  await expect(page.getByRole("status")).toContainText("is ready");
  await page.getByRole("link", { name: "Open the goal" }).click();
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await expectNoHorizontalScroll(page);

  await partner.goto("/together/invitations");
  await expect(partner.getByText(title)).toBeVisible();
  await partner.getByRole("button", { name: "Join goal" }).click();
  await expect(partner.getByRole("heading", { name: title })).toBeVisible();
  await partner.getByLabel(/New total/).fill("1200");
  await partner.getByRole("button", { name: "Update progress" }).click();
  await expect(partner.getByText("Progress recorded.")).toBeVisible();

  await page.reload();
  await expect(page.getByRole("progressbar", { name: `${title}: 12% complete` })).toBeVisible();
  await page.goto("/together");
  await expect(page.getByRole("link", { name: new RegExp(title) })).toBeVisible();
  await partnerCtx.close();
});

test("an invitation link lets a signed-in person join a shared goal", async ({ page, browser }) => {
  const title = `Read 12 books ${Date.now().toString(36)}`;
  await page.goto(`/together/new?kind=shared&title=${encodeURIComponent(title)}`);
  await page.getByRole("button", { name: /Next/ }).click();
  await page.getByLabel("Unit").fill("books");
  await page.getByLabel("Target", { exact: true }).fill("12");
  await page.getByRole("button", { name: /Next/ }).click();
  await page.getByRole("button", { name: /Next/ }).click();
  await page.getByRole("button", { name: "Create goal" }).click();
  await page.getByRole("link", { name: "Open the goal" }).click();
  await page.getByRole("tab", { name: /People/ }).click();
  await page.getByRole("button", { name: "Create link" }).click();
  const link = await page.getByRole("textbox", { name: "Invitation link for Invitation link" }).inputValue();
  expect(link).toContain("/invite/");

  const friendCtx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const friend = await friendCtx.newPage();
  await register(friend, "Friend");
  await friend.goto(new URL(link).pathname);
  await expect(friend.getByRole("heading", { name: title })).toBeVisible();
  await friend.getByRole("button", { name: "Join this goal" }).click();
  await expect(friend.getByText(/Welcome aboard/)).toBeVisible();
  await friendCtx.close();
});
