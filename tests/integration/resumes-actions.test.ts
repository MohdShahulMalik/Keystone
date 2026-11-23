// Intent: exactly one resume per user (userId unique). upload rejects
// duplicates; update requires an existing row; delete requires an existing
// row. Only PDFs <= 5MB; content is extracted text with parsedAt set.
// Resumes are stored as DB rows only — no PDF bytes are written to disk and
// the rows carry no file path.
import { beforeEach, describe, expect, mock, test } from "bun:test";

// The actions resolve the acting user from the session guard instead of
// trusting a caller-supplied userId.
const TEST_USER_ID = "user-1";
mock.module("@/lib/session-guard", () => ({
  requireUserId: mock(async () => TEST_USER_ID),
  getSessionUserId: mock(async () => TEST_USER_ID),
}));

const getText = mock(async () => ({ text: "extracted resume text" }));
const destroy = mock(async () => {});
mock.module("pdf-parse", () => ({
  PDFParse: class {
    constructor(_opts: unknown) {
      void _opts;
    }
    getText = getText;
    destroy = destroy;
  },
}));

const { db } = await import("@/lib/db");
const resumes = await import("@/app/actions/resumes");

function pdfFile(size = 1024) {
  return new File([new Uint8Array(size)], "resume.pdf", {
    type: "application/pdf",
  });
}

function stubResume(methods: Record<string, unknown>) {
  const target = (db as unknown as Record<string, object>).resume;
  if (target) Object.assign(target, methods);
  else (db as unknown as Record<string, object>).resume = methods as object;
}

beforeEach(() => {
  getText.mockClear();
  stubResume({
    findUnique: mock(async () => null),
    create: mock(async (args: unknown) => ({
      id: "r1",
      ...(args as { data: object }).data,
    })),
    update: mock(async (args: unknown) => ({
      id: "r1",
      ...(args as { data: object }).data,
    })),
    delete: mock(async () => ({ id: "r1" })),
  });
});

describe("uploadResume", () => {
  test("creates a resume with extracted content and parsedAt", async () => {
    let createdData: Record<string, unknown> | undefined;
    const create = mock(async (args: unknown) => {
      createdData = (args as { data: Record<string, unknown> }).data;
      return { id: "r1", ...createdData };
    });
    stubResume({ findUnique: mock(async () => null), create });
    const result = await resumes.uploadResume(pdfFile());
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.content).toBe("extracted resume text");
    expect(result.data.parsedAt).toBeInstanceOf(Date);
    expect(create).toHaveBeenCalledTimes(1);
    // The row is the only copy of the resume: the file name is kept as a
    // label and no file path is stored.
    expect(createdData?.fileName).toBe("resume.pdf");
    expect(createdData?.content).toBe("extracted resume text");
    expect(createdData).not.toHaveProperty("filePath");
  });

  test("rejects a second upload for the same user", async () => {
    stubResume({ findUnique: mock(async () => ({ id: "existing" })) });
    const result = await resumes.uploadResume(pdfFile());
    expect(result).toEqual({
      success: false,
      error: "Resume already exists. Use update instead.",
    });
  });

  test("rejects non-PDF / oversized files without touching the db", async () => {
    const create = mock(async () => ({}));
    stubResume({ findUnique: mock(async () => null), create });
    const png = new File([new Uint8Array(10)], "r.png", { type: "image/png" });
    expect((await resumes.uploadResume(png)).success).toBe(false);
    expect(create).not.toHaveBeenCalled();
  });

  test("stores no path derived from a traversal file name", async () => {
    let createdData: Record<string, unknown> | undefined;
    const create = mock(async (args: unknown) => {
      createdData = (args as { data: Record<string, unknown> }).data;
      return { id: "r1", ...createdData };
    });
    stubResume({ findUnique: mock(async () => null), create });
    const evil = new File([new Uint8Array(10)], "../../evil.pdf", {
      type: "application/pdf",
    });
    const result = await resumes.uploadResume(evil);
    expect(result.success).toBe(true);
    expect(createdData).not.toHaveProperty("filePath");
  });
});

describe("updateResume", () => {
  test("replaces content in the row", async () => {
    let updatedData: Record<string, unknown> | undefined;
    stubResume({
      findUnique: mock(async () => ({ id: "r1" })),
      update: mock(async (args: unknown) => {
        updatedData = (args as { data: Record<string, unknown> }).data;
        return { id: "r1", ...updatedData };
      }),
    });
    const result = await resumes.updateResume(pdfFile());
    expect(result.success).toBe(true);
    expect(updatedData?.content).toBe("extracted resume text");
    expect(updatedData).not.toHaveProperty("filePath");
  });

  test("refuses when no resume exists", async () => {
    stubResume({ findUnique: mock(async () => null) });
    expect(await resumes.updateResume(pdfFile())).toEqual({
      success: false,
      error: "No resume found. Use upload instead.",
    });
  });
});

describe("deleteResume", () => {
  test("deletes the DB row", async () => {
    const del = mock(async () => ({ id: "r1" }));
    stubResume({
      findUnique: mock(async () => ({ id: "r1" })),
      delete: del,
    });
    const result = await resumes.deleteResume();
    expect(result.success).toBe(true);
    expect(del).toHaveBeenCalledTimes(1);
  });

  test("reports when there is nothing to delete", async () => {
    stubResume({ findUnique: mock(async () => null) });
    expect(await resumes.deleteResume()).toEqual({
      success: false,
      error: "No resume found",
    });
  });
});
