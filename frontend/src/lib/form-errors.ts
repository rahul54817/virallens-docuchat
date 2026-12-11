import type { FieldValues, Path, UseFormSetError } from "react-hook-form";
import { ApiError } from "@/lib/api-client";
import type { ValidationIssue } from "@/types/api";

function isValidationIssues(value: unknown): value is ValidationIssue[] {
  return (
    Array.isArray(value) &&
    value.every((item) => typeof item?.path === "string" && typeof item?.message === "string")
  );
}

/**
 * Puts backend validation errors on the matching form fields and returns a message for anything
 * that doesn't belong to a field (or null if every error was placed).
 */
export function applyServerErrors<T extends FieldValues>(
  err: unknown,
  setError: UseFormSetError<T>,
  fields: readonly Path<T>[],
): string | null {
  if (!(err instanceof ApiError)) return "Something went wrong. Please try again.";

  if (err.code === "VALIDATION_ERROR" && isValidationIssues(err.details)) {
    let unplaced = false;
    for (const issue of err.details) {
      const field = fields.find((f) => f === issue.path);
      if (field) setError(field, { type: "server", message: issue.message });
      else unplaced = true;
    }
    return unplaced ? err.message : null;
  }

  return err.message;
}
