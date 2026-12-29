import { expect, test } from "@playwright/test";
import { expectNoHorizontalScroll } from "./helpers";

test("add a dream destination, plan a trip, pack and record an expense", async ({ page }) => {
  await page.goto("/lifestyle/travel");
  await expect(page.getByRole("heading", { name: "Travel", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Dream destination", exact: true }).click();
  const dest = page.getByRole("dialog", { name: "Add a destination" });
  await dest.getByLabel("Place").fill("Simien Mountains");
  await dest.getByLabel("Country").fill("Ethiopia");
  await dest.getByLabel("Rough cost").fill("30000");
  await dest.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("heading", { name: /Simien Mountains/ })).toBeVisible();
  await expectNoHorizontalScroll(page);

  await page.goto("/lifestyle/travel/destinations");
  await page.getByRole("button", { name: "Plan", exact: true }).first().click();
  const trip = page.getByRole("dialog", { name: "Plan a trip" });
  await expect(trip.getByLabel("Trip name")).toHaveValue("Trip to Simien Mountains");
  await trip.getByLabel("Budget").fill("30000");
  await trip.getByRole("button", { name: "Create trip" }).click();
  await expect(page).toHaveURL(/\/lifestyle\/travel\/trips\//);
  await expect(page.getByRole("heading", { name: /Trip to Simien Mountains/ })).toBeVisible();

  await page.getByRole("button", { name: "Add to the plan" }).click();
  const plan = page.getByRole("dialog", { name: "Add to the plan" });
  await plan.getByLabel("What").fill("Hike to Geech camp");
  await plan.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("Hike to Geech camp")).toBeVisible();

  await page.getByRole("checkbox", { name: "Packed: Sunscreen" }).click();
  await expect(page.getByRole("checkbox", { name: "Packed: Sunscreen" })).toHaveAttribute("aria-checked", "true");

  await page.getByRole("button", { name: "Add expense" }).click();
  const exp = page.getByRole("dialog", { name: "Trip expense" });
  await exp.getByLabel("What was it?").fill("Park fees");
  await exp.getByLabel("Amount").fill("1500");
  await exp.getByRole("button", { name: "Add expense" }).click();
  await expect(page.getByText("Park fees")).toBeVisible();
  await expect(page.getByText("28,500 ETB left")).toBeVisible();
  await expectNoHorizontalScroll(page);
});
