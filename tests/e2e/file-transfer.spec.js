import { expect, test } from "@playwright/test";

async function closeLaunchOffer(page) {
  const backdrop = page.locator(".free-access-backdrop");
  const close = page.getByRole("button", { name: "Maybe later" });
  try {
    await close.waitFor({ state: "visible", timeout: 750 });
    await close.click();
    await backdrop.waitFor({ state: "hidden", timeout: 2_000 });
  } catch {
    // The dialog is optional and only appears after a scroll event.
  }
}

test("file transfer route is private and exposes the pairing workspace", async ({ page }) => {
  await page.goto("/file-transfer");
  await expect(page).toHaveTitle(/Private Peer-to-Peer File Transfer/);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex,nofollow/);
  await expect(page.getByRole("heading", { name: "Transfer a file with a small code" })).toBeVisible();
  await expect(page.getByText("No file upload or storage server")).toBeVisible();
});
test("two browser pages can complete the QR handshake and stream a small file", async ({ browser }) => {
  test.setTimeout(60_000);
  const sender = await browser.newPage();
  const receiver = await browser.newPage();
  const source = Buffer.from("direct browser transfer test");

  // Headless Chromium exposes the native picker but cannot complete its UI.
  // Exercise the streaming OPFS fallback so this test remains fully unattended.
  await receiver.addInitScript(() => {
    Object.defineProperty(window, "showSaveFilePicker", { configurable: true, value: undefined });
  });

  await sender.goto("/file-transfer");
  await closeLaunchOffer(sender);
  await sender.locator('input[type="file"]').setInputFiles({ name: "transfer-test.txt", mimeType: "text/plain", buffer: source });
  await sender.getByRole("button", { name: "Same Wi‑Fi" }).click();
  await closeLaunchOffer(sender);
  await sender.getByRole("button", { name: "Generate pairing code" }).click();
  await expect(sender.locator("[data-transfer-code]")).toBeVisible({ timeout: 30_000 });
  await expect(sender.locator("[data-pairing-expiry]")).toHaveText(/QR expires in\s*\d+:\d+/);
  const offerUrl = await sender.locator("[data-transfer-code]").getAttribute("data-transfer-code");

  await receiver.goto(offerUrl);
  await closeLaunchOffer(receiver);
  await expect(receiver.getByText("Incoming file")).toBeVisible();
  await closeLaunchOffer(receiver);
  await receiver.getByRole("button", { name: "Accept and connect directly" }).click();
  await expect(sender.getByText("Matching confirmation code")).toHaveCount(0);
  await expect(receiver.getByText("Matching confirmation code")).toHaveCount(0);

  await expect(sender.getByText("Transfer complete")).toBeVisible({ timeout: 30_000 });
  await expect(receiver.getByRole("heading", { name: "File received" }).first()).toBeVisible({ timeout: 30_000 });
  await expect(sender.getByRole("progressbar", { name: "File transferred" })).toHaveAttribute("aria-valuenow", String(source.byteLength));
  await expect(receiver.getByRole("progressbar", { name: "File received" })).toHaveAttribute("aria-valuenow", String(source.byteLength));
  await sender.close();
  await receiver.close();
});
