/// <reference types="node" />
import { expect, test } from "@playwright/test";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

async function makePdfBuffer(): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595, 842]); // A4
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const text =
    "This is an end to end smoke PDF for AI Document Search. " +
    "It contains enough plain text content for chunking, retrieval, " +
    "and executive brief generation flows.";
  page.drawText(text, {
    x: 50,
    y: 740,
    size: 12,
    font,
    color: rgb(0, 0, 0),
    maxWidth: 500,
    lineHeight: 16,
  });
  const bytes = await pdf.save();
  return Buffer.from(bytes);
}

test("happy path: register -> upload -> chat -> persisted conversation", async ({
  page,
}) => {
  const email = `pw-e2e-${Date.now()}@example.com`;
  const password = "Playwright!234";

  await page.goto("/register");

  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password (min 8 chars)").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();

  await expect(page).toHaveURL(/\/(\?.*)?$/);
  await expect(page.getByText("01 · Upload")).toBeVisible();

  const pdfBuffer = await makePdfBuffer();
  await page.locator("#pdf-input").setInputFiles({
    name: "playwright-happy-path.pdf",
    mimeType: "application/pdf",
    buffer: pdfBuffer,
  });

  // Uploaded document appears in sidebar list.
  await expect(page.getByRole("heading", { name: "playwright-happy-path.pdf" })).toBeVisible();

  // Ask first question to create a conversation.
  await page.getByLabel("Ask a question").fill("Summarize this document.");
  await page.getByRole("button", { name: "Send message" }).click();

  // Conversation gets URL state (?conv=...).
  await expect
    .poll(() => new URL(page.url()).searchParams.get("conv"), {
      timeout: 30_000,
    })
    .not.toBeNull();

  // Wait until the streaming turn settles and response controls appear.
  await expect(page.getByRole("button", { name: "Stop generating" })).toHaveCount(0, {
    timeout: 45_000,
  });
  await expect(page.getByRole("button", { name: "Copy answer" })).toBeVisible();
  await expect(page.getByText("tokens")).toBeVisible();

  // Refresh and verify conversation history persists.
  await page.reload();
  await expect(page.getByText("Recent chats")).toBeVisible();
  await page.getByRole("listitem").first().click();
  await expect(page.getByText("Summarize this document.")).toBeVisible();
});
