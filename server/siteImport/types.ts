import { z } from "zod";
import { SITE_IMPORT_MAX_PAGES } from "../../shared/siteImport";

/** Snapshot of an imported public website (stored in site_imports.snapshot, re-validated on read). */
export const siteBlockKindSchema = z.enum(["h1", "h2", "h3", "h4", "p", "li", "quote", "cta"]);
export const siteBlockSchema = z.object({
  kind: siteBlockKindSchema,
  text: z.string().min(1).max(1200),
  href: z.string().max(2048).optional(),
});
export type SiteBlock = z.infer<typeof siteBlockSchema>;
export const siteFormSchema = z.object({
  fields: z.array(z.object({ label: z.string().min(1).max(120), type: z.string().min(1).max(24), required: z.boolean() })).max(16),
  submit: z.string().max(60).optional(),
});
export type SiteForm = z.infer<typeof siteFormSchema>;
export const sitePageSchema = z.object({
  url: z.string().url().max(2048),
  path: z.string().max(512),
  title: z.string().max(200),
  description: z.string().max(400),
  blocks: z.array(siteBlockSchema).max(160),
  forms: z.array(siteFormSchema).max(4),
  words: z.number().int().min(0),
});
export type SitePage = z.infer<typeof sitePageSchema>;
export const siteImageKindSchema = z.enum(["logo", "photo", "partner", "icon"]);
export const siteImageSchema = z.object({
  url: z.string().url().max(2048),
  alt: z.string().max(200),
  page: z.string().max(512),
  kind: siteImageKindSchema,
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  score: z.number(),
});
export type SiteImage = z.infer<typeof siteImageSchema>;
export const siteSnapshotSchema = z.object({
  version: z.literal(1),
  url: z.string().url().max(2048),
  host: z.string().min(1).max(253),
  name: z.string().min(1).max(120),
  description: z.string().max(400),
  lang: z.string().max(12),
  generator: z.string().max(80).optional(),
  fetchedAt: z.string().max(40),
  pages: z.array(sitePageSchema).min(1).max(SITE_IMPORT_MAX_PAGES),
  nav: z.array(z.object({ label: z.string().min(1).max(60), path: z.string().max(512) })).max(16),
  shared: z.object({ header: z.array(siteBlockSchema).max(20), footer: z.array(siteBlockSchema).max(40) }),
  contact: z.object({
    emails: z.array(z.string().max(254)).max(6),
    phones: z.array(z.string().max(40)).max(6),
    addresses: z.array(z.string().max(160)).max(4),
    social: z.array(z.object({ network: z.string().max(20), url: z.string().url().max(2048) })).max(8),
  }),
  brand: z.object({
    colors: z.array(z.string().regex(/^#[0-9a-f]{6}$/)).max(6),
    fonts: z.array(z.string().max(60)).max(4),
  }),
  images: z.array(siteImageSchema).max(24),
  notes: z.array(z.string().max(200)).max(8),
});
export type SiteSnapshot = z.infer<typeof siteSnapshotSchema>;
