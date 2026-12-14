import type { z } from "zod";
import type { addJobSchema } from "@/lib/schemas/jobs";
import type {
  ResponseAction,
  ResponseActionError,
  ResponseActionSuccess,
} from "./response";
import type { JobStatus } from "./status";

type AddJobInput = z.infer<typeof addJobSchema>;
export interface JobListing {
  id: string;
  userId: string;
  title: string;
  company: string;
  location: string;
  url: string | null;
  description: string;
  salary: string | null;
  experience: string;
  visa: string | null;
  type: string;
  country: string | null;
  status: JobStatus;
  notes: string | null;
  appliedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type ListingCardData = Omit<
  JobListing,
  "userId" | "notes" | "appliedAt" | "createdAt" | "updatedAt"
>;

interface JobImportSuccess {
  index: number;
  success: true;
  data: AddJobInput;
}

interface JobImportError {
  index: number;
  success: false;
  error: z.ZodError;
}

export type JobImportResult = JobImportSuccess | JobImportError;

export interface JobImportResponse {
  imported: number;
  errors: JobImportError[];
  /** DB-level failure saving the batch (per-row `errors` only cover
   * validation). Absent on success. */
  error?: string;
  /** Serializable connectivity reason. Only present for connection failures. */
  cause?: string;
  /** Driver/prisma code when one exists. Plain string. */
  code?: string;
}

export interface JobActionSuccess extends ResponseActionSuccess<JobListing> {}

export interface JobActionError extends ResponseActionError {}

export type JobActionResponse = ResponseAction<JobListing>;

export interface Tab {
  location: string;
  type: string;
}
