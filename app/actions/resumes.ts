"use server";

import { PDFParse } from "pdf-parse";
import { z } from "zod";
import { db } from "@/lib/db";
import {
  classifyDbError,
  getDbReadTimeoutMs,
  withResilientDb,
} from "@/lib/db-errors";
import { resumeFileSchema } from "@/lib/schemas/resumes";
import { requireUserId } from "@/lib/session-guard";
import type { ResumeActionResponse } from "@/lib/types/resumes";

async function extractTextFromPDF(file: File): Promise<string> {
  const buffer = Buffer.from(await file.arrayBuffer());
  const parser = new PDFParse({ data: buffer });
  try {
    const result = await parser.getText();
    return result.text;
  } finally {
    await parser.destroy();
  }
}

/** Map a generic create/update failure to a client-friendly message. */
function dbSaveError(error: unknown): {
  success: false;
  error: string;
  cause?: string;
  code?: string;
} {
  if (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === "P2002"
  ) {
    return {
      success: false,
      error: "Resume already exists. Use update instead.",
    };
  }
  const failure = classifyDbError(error);
  console.error("[resumes] db save failed:", failure ?? error);
  return {
    success: false,
    error: "Failed to save resume",
    ...(failure ? { cause: failure.cause, code: failure.code } : {}),
  };
}

export async function uploadResume(file: File): Promise<ResumeActionResponse> {
  const userId = await requireUserId();
  const parsed = resumeFileSchema.safeParse({ file });
  if (!parsed.success) {
    return { success: false, error: z.prettifyError(parsed.error) };
  }

  const existing = await withResilientDb(
    () => db.resume.findUnique({ where: { userId } }),
    getDbReadTimeoutMs(),
  );
  if (existing) {
    return {
      success: false,
      error: "Resume already exists. Use update instead.",
    };
  }

  // Only the extracted text is stored, in the DB row — no PDF bytes are
  // written to disk, so there are no files to clean up later.
  const content = await extractTextFromPDF(file);

  try {
    const resume = await withResilientDb(
      () =>
        db.resume.create({
          data: {
            userId,
            fileName: file.name,
            content,
            parsedAt: new Date(),
          },
        }),
      getDbReadTimeoutMs(),
    );

    return { success: true, data: resume };
  } catch (error) {
    return dbSaveError(error);
  }
}

export async function updateResume(file: File): Promise<ResumeActionResponse> {
  const userId = await requireUserId();
  const parsed = resumeFileSchema.safeParse({ file });
  if (!parsed.success) {
    return { success: false, error: z.prettifyError(parsed.error) };
  }

  const existing = await withResilientDb(
    () => db.resume.findUnique({ where: { userId } }),
    getDbReadTimeoutMs(),
  );
  if (!existing) {
    return { success: false, error: "No resume found. Use upload instead." };
  }

  // Parse the new file and update the DB row. Nothing is written to or
  // removed from disk — the row is the only copy of the resume.
  const content = await extractTextFromPDF(file);

  const resume = await withResilientDb(
    () =>
      db.resume.update({
        where: { userId },
        data: {
          fileName: file.name,
          content,
          parsedAt: new Date(),
        },
      }),
    getDbReadTimeoutMs(),
  );

  return { success: true, data: resume };
}

export async function deleteResume(): Promise<ResumeActionResponse> {
  const userId = await requireUserId();
  const existing = await withResilientDb(
    () => db.resume.findUnique({ where: { userId } }),
    getDbReadTimeoutMs(),
  );
  if (!existing) {
    return { success: false, error: "No resume found" };
  }

  // Delete the DB row — it is the only copy of the resume, so there is no
  // on-disk cleanup to do.
  try {
    await withResilientDb(
      () => db.resume.delete({ where: { userId } }),
      getDbReadTimeoutMs(),
    );
  } catch (error) {
    return dbSaveError(error);
  }

  return { success: true, data: existing };
}
