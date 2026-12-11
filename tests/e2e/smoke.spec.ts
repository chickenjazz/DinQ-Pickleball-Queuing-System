import { expect, test } from "@playwright/test";

test("landing page explains scan-to-join", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 2, name: "Scan to join" })).toBeVisible();
});
