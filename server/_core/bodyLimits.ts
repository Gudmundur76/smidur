/** Which tRPC requests may carry a larger JSON body than the 100 kB default. */
function trpcProcedures(path: string): string[] {
  if (!path.startsWith("/api/trpc/")) return [];
  try { return decodeURIComponent(path.slice("/api/trpc/".length)).split(","); } catch { return []; }
}
/** Hand-edited code (up to 250 kB of source). */
export function isCodeSaveRequest(path: string) {
  return trpcProcedures(path).includes("projects.codeSave");
}
/** Phase 74: before this, review screenshots over 100 kB were rejected with 413 and the review silently skipped. */
export function isVisualReviewRequest(path: string) {
  return trpcProcedures(path).includes("projects.visualReview");
}
