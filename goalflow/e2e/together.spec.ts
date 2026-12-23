import AxeBuilder from "@axe-core/playwright";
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

  // Shared tasks: one for the partner, one you both do; the partner ticks theirs off.
  await page.getByRole("link", { name: new RegExp(title) }).click();
  await page.getByRole("tab", { name: "Tasks" }).click();
  await expect(page.getByText("Nothing planned for this day")).toBeVisible();
  await page.getByRole("button", { name: "Add task" }).click();
  const dialog = page.getByRole("dialog", { name: "Add a task" });
  await dialog.getByLabel("What needs doing?").fill("Open a joint savings account");
  await dialog.getByRole("checkbox", { name: "Me", exact: true }).setChecked(false, { force: true });
  await dialog.getByRole("checkbox", { name: "Partner" }).setChecked(true, { force: true });
  await dialog.getByRole("button", { name: "Add task" }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "Add task" }).click();
  await dialog.getByLabel("What needs doing?").fill("Evening walk");
  await dialog.getByRole("button", { name: "Both of us" }).click();
  await dialog.getByLabel("Time (optional)").fill("19:30");
  await dialog.getByLabel("Repeats").selectOption("daily");
  await dialog.getByRole("button", { name: "Add task" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Open a joint savings account")).toBeVisible();
  await expect(page.getByText("Evening walk")).toBeVisible();
  await expectNoHorizontalScroll(page);

  const goalUrl = new URL(page.url()).pathname;
  await partner.goto(`${goalUrl}?tab=tasks`);
  await partner.getByRole("checkbox", { name: "Mark Open a joint savings account done" }).check();
  await expect(partner.getByRole("checkbox", { name: "Mark Open a joint savings account not done" })).toBeChecked();
  await partner.getByRole("checkbox", { name: "Mark Evening walk done" }).check();
  await expect(partner.getByRole("checkbox", { name: "Mark Evening walk not done" })).toBeChecked();
  // The task is the partner's own, so it is in their My Day too.
  await partner.goto("/today");
  await expect(partner.getByText("Open a joint savings account")).toBeVisible();

  await page.reload();
  await expect(page.getByText("2 of 3 done today")).toBeVisible();
  const axe = await new AxeBuilder({ page }).analyze();
  expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);
  await page.getByRole("link", { name: "Week" }).click();
  await expect(page.getByRole("region").filter({ hasText: "today" }).getByText("Evening walk")).toBeVisible();
  const axeWeek = await new AxeBuilder({ page }).analyze();
  expect(axeWeek.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);
  await expectNoHorizontalScroll(page);

  // Activity: react to the partner's finished task, comment, and send a cheer.
  await page.getByRole("tab", { name: "Activity" }).click();
  const done = page.getByRole("article").filter({ hasText: "finished “Open a joint savings account”" });
  await expect(done).toBeVisible();
  await done.getByRole("button", { name: "Add a reaction" }).click();
  await done.getByRole("button", { name: "Celebrate" }).click();
  await expect(done.getByRole("button", { name: /Celebrate: 1, including you/ })).toBeVisible();
  await done.getByRole("button", { name: "Comment" }).click();
  await done.getByLabel("Your comment").fill("Thank you!");
  await done.getByRole("button", { name: "Send" }).click();
  await expect(done.getByText("Thank you!")).toBeVisible();
  await page.getByRole("button", { name: "So proud of us ❤️" }).click();
  await expect(page.getByText("Cheer sent!")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Contributions" })).toBeVisible();
  const axeActivity = await new AxeBuilder({ page }).analyze();
  expect(axeActivity.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);
  await expectNoHorizontalScroll(page);

  // Milestones: give the partner a monthly objective; they tick it off, the owner hears about it.
  await page.getByRole("tab", { name: "Milestones" }).click();
  await page.getByText("Monthly objective", { exact: true }).click();
  await page.getByLabel("Objective", { exact: true }).fill("Put $200 aside");
  const who = page.getByLabel("Whose is it?");
  await who.selectOption((await who.locator("option", { hasText: "Partner" }).first().getAttribute("value"))!);
  await page.getByRole("button", { name: "Add objective" }).click();
  await expect(page.getByText("Objective added.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Progress over time" })).toBeVisible();
  const axeMilestones = await new AxeBuilder({ page }).analyze();
  expect(axeMilestones.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);
  await expectNoHorizontalScroll(page);

  await partner.goto(`${page.url().split("?")[0]}?tab=milestones`);
  await partner.getByRole("checkbox", { name: "Tick off “Put $200 aside”" }).check();
  // Its label turns into "Reopen" once ticked, and stays that way after a reload.
  const ticked = partner.getByRole("checkbox", { name: "Reopen “Put $200 aside”" });
  await expect(ticked).toBeChecked();
  // The box is disabled while the save is in flight; wait for it before reloading.
  await expect(ticked).toBeEnabled();
  await partner.reload();
  await expect(partner.getByRole("checkbox", { name: "Reopen “Put $200 aside”" })).toBeChecked();

  // The partner mutes the goal for themselves from the People tab.
  await partner.goto(`${page.url().split("?")[0]}?tab=people`);
  await partner.getByRole("switch", { name: "Mute this goal" }).check();
  await expect(partner.getByText(/Muted\./)).toBeVisible();

  // The partner sees it all on the couples page.
  // Goal tiles fade in; check contrast on the settled page.
  await partner.emulateMedia({ reducedMotion: "reduce" });
  await partner.goto("/together/couple");
  await expect(partner.getByRole("heading", { name: "Your day" })).toBeVisible();
  await expect(partner.getByText(title).first()).toBeVisible();
  await expect(partner.getByText(/finished “Open a joint savings account”/)).toBeVisible();
  const axeCouple = await new AxeBuilder({ page: partner }).analyze();
  expect(axeCouple.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);
  await expectNoHorizontalScroll(partner);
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
