/// <reference types="node" />
/**
 * Scripted walkthrough for docs/demo.gif: register → upload PDF → 3 questions → citations.
 * Run: npm run record:demo (from frontend/) with stack up at E2E_BASE_URL.
 * Convert WebM → GIF: ../../scripts/demo-webm-to-gif.ps1
 */
import { expect, test } from "@playwright/test";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

async function makeDemoPdf(): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595, 842]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const text =
    "Quarterly sustainability report — Riverdale Manufacturing Co. " +
    "Executive summary: The company reduced water usage by eighteen percent year over year. " +
    "Key initiative: closed-loop cooling at Plant B. " +
    "Financial impact: Capital expenditure for the cooling retrofit was $2.4M. " +
    "Expected payback within 4.8 years. " +
    "Compliance: All discharge permits remain valid through December 2027. " +
    "Next regulatory audit is scheduled for March 15, 2026. " +
    "Action items: (1) Approve vendor contract for sensor package by February 1. " +
    "(2) Brief the board on risk findings from the hydrology study.";
  page.drawText(text, {
    x: 50,
    y: 740,
    size: 11,
    font,
    color: rgb(0, 0, 0),
    maxWidth: 500,
    lineHeight: 14,
  });
  return Buffer.from(await pdf.save());
}

test("demo GIF: upload PDF, three questions, source citations", async ({ page }) => {
  test.setTimeout(300_000);

  const email = `demo-gif-${Date.now()}@example.com`;
  const password = "DemoRecord!234";

  await page.goto("/register");
  await page.waitForTimeout(400);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password (min 8 chars)").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();

  await expect(page).toHaveURL(/\/(\?.*)?$/);
  await expect(page.getByText("01 · Upload")).toBeVisible();

  const pdfBuffer = await makeDemoPdf();
  await page.locator("#pdf-input").setInputFiles({
    name: "demo-sustainability-report.pdf",
    mimeType: "application/pdf",
    buffer: pdfBuffer,
  });

  await expect(
    page.getByRole("heading", { name: "demo-sustainability-report.pdf" })
  ).toBeVisible();
  await expect(page.getByText(/\d+\s+chunks/i).first()).toBeVisible({
    timeout: 180_000,
  });

  await page.waitForTimeout(800);

  const ask = async (question: string) => {
    const input = page.getByLabel("Ask a question");
    await input.fill(question);
    await page.waitForTimeout(350);
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.getByRole("button", { name: "Stop generating" })).toHaveCount(0, {
      timeout: 120_000,
    });
    await expect(page.getByRole("button", { name: "Copy answer" }).last()).toBeVisible({
      timeout: 15_000,
    });
  };

  const expectCitationVisible = async () => {
    await expect(page.getByText(/p\.\d+/).first()).toBeVisible();
  };

  await ask(
    "What was the water usage reduction and which plant had the cooling initiative?"
  );
  await expectCitationVisible();
  await page.waitForTimeout(1500);

  await ask("When is the next regulatory audit date?");
  await expectCitationVisible();
  await page.waitForTimeout(1500);

  await ask("List the action items from the document.");
  await expectCitationVisible();

  await page.waitForTimeout(2500);
});
