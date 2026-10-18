import type { inferRouterInputs, inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../../server/routers";

type Outputs = inferRouterOutputs<AppRouter>;
type Inputs = inferRouterInputs<AppRouter>;
export type CampaignView = Outputs["marketing"]["get"];
export type CampaignData = CampaignView["campaign"];
export type CampaignListItem = Outputs["marketing"]["list"]["campaigns"][number];
export type CampaignPatch = Inputs["marketing"]["update"]["patch"];

/** Stored images are served by the platform storage route. */
export const storageSrc = (key: string) => `/manus-storage/${key.split("/").map(encodeURIComponent).join("/")}`;

/** `fallback` is translated by the caller with t(is, en) — this helper stays language-agnostic. */
export function errorText(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

export function formatKb(bytes: number) {
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Icelandic decimal comma, one decimal (4,6:1). */
export function formatRatio(value: number) {
  return `${value.toFixed(1).replace(".", ",")}:1`;
}
