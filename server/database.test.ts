/**
 * What the builder keeps in its database: accounts, credits, builds, records and payments. The automatic checks run this
 * once on PostgreSQL and once on SQLite, which the builder uses on Cloudflare, so that both give the same answers.
 * Everything belongs to throwaway accounts that are removed at the end. Skipped when there is no database.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { aiUsageEvents, assetProvenance, auditEvents, betaCodes, creditPurchases, creditsLedger, gameScores, projectBuilds, projectEntityRecords, projects, projectVersions, rateWindows, stripeEvents, telegramReferrals, tenants, users } from "../drizzle/schema";
import { appSpecSchema } from "../shared/appSpec";
import { toStripeIskAmount } from "../shared/creditPacks";
import { visualAssetSchema } from "../shared/visualKit";
import { findWhopPack, WHOP_PACKS } from "../shared/whop";
import { drizzleAppStore } from "./appRoutes";
import { drizzlePaymentsStore } from "./appPayments";
import { listProvenance, recordProvenance, reviewAsset, withProvenance } from "./assetPipeline";
import { BetaCodeInvalidError, generateBetaCodes, insertSignup, redeemBetaCode } from "./betaSignup";
import { billingStore, processStripeEvent } from "./billing";
import * as store from "./db";
import { buildInjectedDesignSpec } from "./design";
import * as deploy from "./deploy/store";
import { loadEconomicsReport } from "./economics";
import { submitWebScore, webTop } from "./gameScores";
import * as github from "./github/store";
import { loadProjectInsights, recordPublicView } from "./insights";
import * as marketing from "./marketing/store";
import { createApiToken, listApiTokens, revokeApiToken, verifyApiToken } from "./mcp/tokens";
import { sharedRateBlocked, sharedRateHit } from "./sharedRateLimit";
import * as social from "./social/store";
import { telegramDeps } from "./telegram";
import { drizzleChatScoreStore } from "./telegramChat";
import { drizzleStudioStore } from "./telegramStudio";
import { drizzleReferralStore } from "./telegramViral";
import { addTenantDomain, createTenant, ensureTenantUser, findTenantByHost, listTenantsForOwner, tenantPeriodFacts } from "./whiteLabel/store";
import { drizzleWhopStore } from "./whopPay";

const enabled = Boolean(process.env.DATABASE_URL || process.env.AMPLIFY_DATABASE_URL);
const run = Date.now().toString(36);
const people = new Set<string>();
const db = async () => (await store.getDb())!;
const balance = store.getCreditBalance;

/** A signed-up account. It starts with 72 credits. */
async function person(name: string) {
  const openId = `zz-${name}-${run}`;
  people.add(openId);
  await store.upsertUser({ openId, name, email: `${name}-${run}@example.is` });
  return openId;
}
const startGame = (ownerOpenId: string, name: string, credits = 10) =>
  store.createStartedProject({ ownerOpenId, idempotencyKey: `${name}-${run}`, prompt: "Skotleikur í geimnum", name, credits, progress: { steps: [] } });
const code = { files: [{ path: "src/App.tsx", content: "export default () => \"Þórður's 'app'\";" }], bundle: "bundle", css: "css" };
const finish = (buildId: number, model = "test-model") => store.completeProjectBuild({ buildId, ...code, summary: "Tilbúið", model });
/** A project with one finished build. */
async function finishedGame(ownerOpenId: string, name: string) {
  const { project, buildId } = await startGame(ownerOpenId, name);
  await finish(buildId!);
  return { projectId: project.id, buildId: buildId! };
}
const edit = (actorOpenId: string, projectId: number, kind: store.ProjectBuildKind = "edit", credits = 10) =>
  store.startProjectBuild({ actorOpenId, projectId, kind, request: "Breyta litum", charge: kind !== "fix", requireCodeBase: true, credits });
/** How many succeeded, and the names of the errors of the others. */
async function outcomes(work: Promise<unknown>[]) {
  const settled = await Promise.allSettled(work);
  return { done: settled.filter(item => item.status === "fulfilled").length, errors: settled.flatMap(item => (item.status === "rejected" ? [(item.reason as Error).name] : [])) };
}
const times = <T>(count: number, make: (index: number) => T) => Array.from({ length: count }, (_, index) => make(index));

describe.skipIf(!enabled)("the builder's database", { timeout: 60_000 }, () => {
  afterAll(async () => {
    const handle = await db();
    await handle.delete(tenants).where(inArray(tenants.ownerOpenId, [...people]));
    await handle.delete(users).where(inArray(users.openId, [...people]));
    // Everything that belongs to an account goes with it.
    expect(await handle.select({ id: projects.id }).from(projects).where(inArray(projects.ownerOpenId, [...people]))).toEqual([]);
    expect(await handle.select({ id: creditsLedger.id }).from(creditsLedger).where(inArray(creditsLedger.ownerOpenId, [...people]))).toEqual([]);
    await handle.delete(gameScores).where(eq(gameScores.slug, `leikur-${run}`));
    await handle.delete(rateWindows).where(sql`substr(${rateWindows.key}, 1, ${sql.raw(String(run.length + 1))}) = ${`${run}:`}`);
    await handle.delete(stripeEvents).where(inArray(stripeEvents.eventId, ["paid", "again", "expired", "half", "rest"].map(name => `evt-${name}-${run}`)));
    await handle.delete(telegramReferrals).where(eq(telegramReferrals.slug, `leikur-${run}`));
    await handle.delete(betaCodes).where(eq(betaCodes.label, run));
    await store.closeDb();
  });

  describe("transactions", () => {
    it("see their own changes, keep them from others until they are done, and leave nothing behind when they fail", async () => {
      const handle = await db();
      const openId = `zz-undone-${run}`;
      const find = (source: Pick<typeof handle, "select">) => source.select({ name: users.name }).from(users).where(eq(users.openId, openId));
      const attempt = handle.transaction(async tx => {
        await tx.insert(users).values({ openId, name: "Fyrst" });
        await tx.update(users).set({ name: "Svo" }).where(eq(users.openId, openId));
        expect(await find(tx)).toEqual([{ name: "Svo" }]);
        expect(await find(handle)).toEqual([]);
        throw new Error("Hætt við");
      });
      await expect(attempt).rejects.toThrow("Hætt við");
      expect(await find(handle)).toEqual([]);
    });

    it("say what was wrong in the same way", async () => {
      const handle = await db();
      const anna = await person("villur");
      const reason = async (work: PromiseLike<unknown>) => {
        const error = await Promise.resolve(work).then(() => null, (error: Error) => error);
        const { code, constraint_name } = (error?.cause ?? error ?? {}) as { code?: string; constraint_name?: string };
        return [code, constraint_name];
      };
      expect(await reason(handle.insert(users).values({ openId: anna }))).toEqual(["23505", "users_openId_unique"]);
      const credit = { ownerOpenId: anna, reason: "x" };
      expect(await reason(handle.insert(creditsLedger).values({ ...credit, amount: 0 }))).toEqual(["23514", "credits_amount_nonzero"]);
      expect((await reason(handle.insert(creditsLedger).values({ ...credit, amount: 1, projectId: 999_999_999 })))[0]).toBe("23503");
      expect((await reason(handle.insert(creditsLedger).values({ ...credit, amount: null as never })))[0]).toBe("23502");
      // Too long, not a whole number, not one of the allowed values: refused, never cut or stored.
      expect(await reason(handle.insert(creditsLedger).values({ ...credit, reason: "x".repeat(121), amount: 1 }))).not.toEqual([undefined, undefined]);
      for (const work of [
        handle.insert(creditsLedger).values({ ...credit, reason: "x".repeat(121), amount: 1 }),
        handle.insert(creditsLedger).values({ ...credit, amount: 1.5 }),
        handle.update(users).set({ role: "owner" as never }).where(eq(users.openId, anna)),
      ]) await expect(Promise.resolve(work)).rejects.toThrow();
      expect(await balance(anna)).toBe(72);
    });

    it("take longer lists than one statement can have parameters", async () => {
      const anna = await person("listar");
      const { project } = await startGame(anna, "listar");
      await store.recordAiUsageEvents(times(40, index => ({ ownerOpenId: anna, projectId: project.id, projectBuildId: null, category: "codegen", provider: "openrouter", model: `gerð "${index}"`, promptTokens: index, completionTokens: 1.9, costMicroUsd: index % 2 ? null : 5, estimated: index % 2 === 1, durationMs: 10 })));
      const rows = await (await db()).select().from(aiUsageEvents).where(eq(aiUsageEvents.ownerOpenId, anna)).orderBy(aiUsageEvents.id);
      expect(rows).toHaveLength(40);
      expect(rows[39]).toMatchObject({ model: 'gerð "39"', promptTokens: 39, completionTokens: 1, costMicroUsd: null, estimated: true });
      expect(rows[38]).toMatchObject({ costMicroUsd: 5, estimated: false, projectBuildId: null });
      expect(Math.abs(rows[0].createdAt.getTime() - Date.now())).toBeLessThan(60_000);
    });
  });

  describe("accounts and credits", () => {
    it("give a new account its starting credits once, also when it signs in several times at once", async () => {
      const openId = `zz-nyr-${run}`;
      people.add(openId);
      await Promise.all(times(4, () => store.upsertUser({ openId, name: "Nýr", email: `nyr-${run}@example.is` })));
      await store.upsertUser({ openId, name: "Nýtt nafn" });
      expect(await balance(openId)).toBe(72);
      expect(await store.getUserByOpenId(openId)).toMatchObject({ name: "Nýtt nafn", email: `nyr-${run}@example.is`, role: "user", tenantId: null });
      expect((await store.getUserByAuthIdentity("manus", openId))?.openId).toBe(openId);
    });

    it("grant credits once per request and list them", async () => {
      const [admin, anna] = [await person("stjori"), await person("inneign")];
      const grant = () => store.grantCredits({ actorOpenId: admin, targetOpenId: anna, amount: 100, requestId: `inneign-${run}` });
      const results = await Promise.all([grant(), grant(), grant()]);
      expect(results.filter(result => result.granted)).toHaveLength(1);
      expect(await balance(anna)).toBe(172);
      expect((await store.listCreditAccounts()).find(account => account.openId === anna)).toMatchObject({ balance: 172, role: "user" });
      expect(await store.setUserRole({ actorOpenId: admin, targetOpenId: anna, role: "admin" })).toMatchObject({ openId: anna, role: "admin" });
    });

    it("link one Neon identity per account", async () => {
      const [anna, jon] = [await person("anna"), await person("jon")];
      const link = (actorOpenId: string, subject: string) => store.linkNeonIdentity({ actorOpenId, providerSubject: `${subject}-${run}`, email: "a@example.is" });
      await link(anna, "neon-a");
      await expect(link(jon, "neon-a")).rejects.toThrow("þegar tengd öðrum");
      await expect(link(anna, "neon-b")).rejects.toThrow("þegar tengdur Neon identity");
      expect(await link(anna, "neon-a")).toMatchObject({ linked: true });
      await store.unlinkNeonIdentity(anna);
      expect(await store.getAuthIdentityForUser(anna, "neon")).toBeUndefined();
      await expect(store.unlinkNeonIdentity(anna)).rejects.toThrow("Engin Neon identity");
    });

    it("never spend the same credits twice", async () => {
      const anna = await person("eydsla");
      const { done, errors } = await outcomes(times(8, index => startGame(anna, `eydsla-${index}`, 20)));
      expect([done, new Set(errors)]).toEqual([3, new Set(["InsufficientCreditsError"])]);
      expect(await balance(anna)).toBe(12);
      expect(await store.listProjects(anna)).toHaveLength(3);
    });
  });

  describe("builds", () => {
    it("run from a prompt to a new version, once", async () => {
      const anna = await person("smidi");
      const first = await startGame(anna, "smidi");
      expect(first.project).toMatchObject({ ownerOpenId: anna, currentVersion: 1, status: "draft", suggestion: null, publicSlug: null, mcp: null });
      expect(await startGame(anna, "smidi")).toMatchObject({ project: { id: first.project.id }, buildId: first.buildId, created: false });
      expect(await balance(anna)).toBe(62);
      await store.setProjectBuildStage(first.buildId!, "writing");
      await store.setProjectBuildProgress(first.buildId!, { plan: ["Þyrla", "Geimur"], done: 0.5 }, "writing");
      expect(await store.getLatestProjectBuild(anna, first.project.id)).toMatchObject({ status: "running", stage: "writing", creditsCharged: 10 });
      const spec = appSpecSchema.parse(buildInjectedDesignSpec("Leikur", null, "Ofurgeimskip"));
      await store.applyBuildPlan({ buildId: first.buildId!, suggestion: "Áætlun", spec, provisionalName: "smidi" });
      expect((await Promise.all([finish(first.buildId!), finish(first.buildId!)])).filter(Boolean)).toHaveLength(1);
      const project = await store.getProjectById(anna, first.project.id);
      expect(project).toMatchObject({ currentVersion: 2, name: "Ofurgeimskip", suggestion: "Áætlun", accessRole: "owner" });
      expect(project!.updatedAt).toBeInstanceOf(Date);
      expect(await store.getProjectCodeFiles(anna, first.project.id)).toEqual({ version: 2, kind: "code", files: code.files });
      expect(await store.getProjectCodeVersion(anna, first.project.id, 1)).toMatchObject({ kind: "spec", bundle: null });
      expect((await store.listProjectVersions(anna, first.project.id)).map(version => version.version)).toEqual([2, 1]);
      const [build] = await store.listProjectBuildHistory(anna, first.project.id);
      expect(build).toMatchObject({ status: "succeeded", resultVersion: 2, model: "test-model", progress: { plan: ["Þyrla", "Geimur"], done: 0.5 } });
      expect(build.finishedAt).toBeInstanceOf(Date);
      expect((await store.listAuditEvents(anna, first.project.id)).map(event => event.eventType)).toEqual(["project.build_succeeded", "project.build_started", "project.created"]);
    });

    it("start one at a time and charge for that one", async () => {
      const anna = await person("samtimis");
      const { projectId } = await finishedGame(anna, "samtimis");
      const { done, errors } = await outcomes(times(5, () => edit(anna, projectId)));
      expect([done, new Set(errors)]).toEqual([1, new Set(["BuildInProgressError"])]);
      expect(await balance(anna)).toBe(52);
      const direct = (await db()).insert(projectBuilds).values({ projectId, ownerOpenId: anna, requestedBy: anna, kind: "edit", request: "x" });
      await expect(Promise.resolve(direct)).rejects.toMatchObject({ cause: { code: "23505", constraint_name: "project_builds_one_running" } });
    });

    it("give the credits back once when they fail, stop or fall back to a cheaper model", async () => {
      const anna = await person("skilad");
      const { projectId } = await finishedGame(anna, "skilad");
      const failed = await edit(anna, projectId);
      await Promise.all(times(3, () => store.failProjectBuild(failed.id, "Villa")));
      expect(await balance(anna)).toBe(62);
      expect(await finish(failed.id)).toBeNull();
      const silent = await edit(anna, projectId);
      await (await db()).update(projectBuilds).set({ updatedAt: new Date(Date.now() - store.BUILD_STALE_MS - 1000) }).where(eq(projectBuilds.id, silent.id));
      const next = await edit(anna, projectId);
      expect(await balance(anna)).toBe(52);
      expect((await store.listProjectBuildHistory(anna, projectId)).map(build => build.status)).toEqual(["succeeded", "failed", "failed", "running"]);
      expect(await finish(next.id)).toMatchObject({ version: 3 });
    });

    it("allow a few free fixes after each paid build", async () => {
      const anna = await person("lagfaering");
      const { projectId } = await finishedGame(anna, "lagfaering");
      for (let fix = 0; fix < store.MAX_FIXES_PER_VERSION; fix++) await finish((await edit(anna, projectId, "fix")).id);
      await expect(edit(anna, projectId, "fix")).rejects.toThrow("fullnýttar");
      await finish((await edit(anna, projectId)).id);
      await store.failProjectBuild((await edit(anna, projectId, "fix")).id, "Villa");
      expect(await balance(anna)).toBe(52);
    });

    it("save, roll back and swap versions without losing one", async () => {
      const anna = await person("utgafur");
      const { projectId, buildId } = await finishedGame(anna, "utgafur");
      const save = (baseVersion: number) => store.saveManualCodeVersion({ actorOpenId: anna, projectId, baseVersion, ...code, summary: "Handvirkt", progress: null });
      const { done, errors } = await outcomes(times(4, () => save(2)));
      expect([done, new Set(errors)]).toEqual([1, new Set(["StaleBaseVersionError"])]);
      const [latest, second] = await store.listProjectVersions(anna, projectId);
      expect([latest.version, second.version]).toEqual([3, 2]);
      await store.rollbackProjectVersion(anna, projectId, second.id);
      expect(await store.saveBuildCandidate({ buildId, projectId, ...code, bundle: "hinn", summary: "Hinn kosturinn", model: "test" })).toMatchObject({ id: expect.any(Number) });
      expect(await store.saveBuildCandidate({ buildId, projectId, ...code, summary: "Aftur", model: "test" })).toBeNull();
      expect(await store.getBuildCandidate(anna, projectId, buildId)).toMatchObject({ bundle: "hinn", summary: "Hinn kosturinn" });
      expect(await store.adoptBuildCandidate(anna, projectId, buildId)).toMatchObject({ version: 4 });
      expect(await store.getProjectCodeVersion(anna, projectId)).toMatchObject({ version: 4, bundle: "hinn" });
      await expect(store.adoptBuildCandidate(anna, projectId, buildId)).rejects.toThrow("breytt síðan");
    });

    it("keep large code whole", async () => {
      const anna = await person("stort");
      const { project, buildId } = await startGame(anna, "stort");
      const content = "const þ = \"æ'ö\\\\\"; // \u{1f680}\n".repeat(40_000);
      const files = [{ path: "src/game.ts", content }, { path: "tomt.txt", content: "" }];
      await store.completeProjectBuild({ buildId: buildId!, files, bundle: content, css: "", summary: "", model: "m".repeat(300) });
      const [version] = await (await db()).select().from(projectVersions).where(and(eq(projectVersions.projectId, project.id), eq(projectVersions.version, 2)));
      expect(version.files).toEqual(files);
      expect([version.bundle === content, version.css]).toEqual([true, ""]);
    });
  });

  describe("published projects", () => {
    it("get an address that keeps working after it is changed", async () => {
      const anna = await person("birting");
      const [first, second] = [await finishedGame(anna, `Birting ${run}`), await finishedGame(anna, `Annar leikur ${run}`)];
      const { project } = await store.publishProject(anna, first.projectId);
      await store.publishProject(anna, second.projectId);
      expect(project).toMatchObject({ status: "ready", publishedVersion: 2 });
      const slug = project.publicSlug!;
      expect((await store.getPublishedProjectBySlug(slug))?.version).toMatchObject({ version: 2, bundle: "bundle" });
      expect(await store.changePublicSlug(anna, first.projectId, `ny-slod-${run}`)).toMatchObject({ previous: slug, changed: true });
      expect((await store.getPublishedProjectBySlug(slug))?.project.id).toBe(first.projectId);
      expect(await store.resolveSlugRedirect(slug)).toBe(`ny-slod-${run}`);
      await expect(store.changePublicSlug(anna, second.projectId, slug)).rejects.toThrow("þegar í notkun");
      await expect(store.changePublicSlug(anna, second.projectId, `ny-slod-${run}`)).rejects.toThrow("þegar í notkun");
      expect(await store.changePublicSlug(anna, first.projectId, slug)).toMatchObject({ changed: true });
      await store.unpublishProject(anna, first.projectId);
      expect(await store.getPublishedProjectBySlug(slug)).toBeUndefined();
    });

    it("are shared with the people who were invited", async () => {
      const [anna, jon, gestur] = [await person("eigandi"), await person("bodinn"), await person("gestur")];
      const { projectId } = await finishedGame(anna, "samstarf");
      const invite = (email: string) => store.createProjectInvite({ actorOpenId: anna, projectId, email, role: "viewer" });
      const { token, id } = await invite(` Bodinn-${run}@Example.is `);
      await expect(invite(`bodinn-${run}@example.is`)).rejects.toThrow("þegar boð í bið");
      const again = await store.resendProjectInvite({ actorOpenId: anna, projectId, inviteId: id });
      const accept = (actorOpenId: string, name: string, key: string) => store.acceptProjectInvite({ actorOpenId, token: key, actorEmail: `${name}-${run}@example.is` });
      await expect(accept(jon, "bodinn", token)).rejects.toThrow("ógilt eða útrunnið");
      await expect(accept(gestur, "gestur", again.token)).rejects.toThrow("passar ekki");
      expect(await accept(jon, "bodinn", again.token)).toMatchObject({ userOpenId: jon, role: "viewer" });
      await expect(edit(jon, projectId)).rejects.toThrow("access denied");
      await store.updateProjectMemberRole({ actorOpenId: anna, projectId, memberOpenId: jon, role: "editor" });
      await expect(store.updateProjectMemberRole({ actorOpenId: anna, projectId, memberOpenId: anna, role: "viewer" })).rejects.toThrow("er owner");
      expect((await store.listProjectMembers(anna, projectId)).map(member => [member.name, member.role]).sort()).toEqual([["bodinn", "editor"], ["eigandi", "owner"]]);
      expect((await store.listProjects(jon)).map(project => project.id)).toEqual([projectId]);
      await store.removeProjectMember({ actorOpenId: anna, projectId, memberOpenId: jon });
      expect(await store.listProjects(jon)).toEqual([]);
      expect(await store.listProjectInvites(anna, projectId)).toEqual([]);
    });
  });

  describe("records in the apps that people make", () => {
    const entityId = "leikmadur";
    async function appWithRecords(name: string) {
      const owner = await person(name);
      const base = buildInjectedDesignSpec("Leikmannaskrá", null, "Leikmenn");
      const field = (id: string, type: string) => ({ id, label: id, type, required: false });
      const spec = appSpecSchema.parse({ ...base, entities: [...base.entities, { id: entityId, label: "Leikmaður", pluralLabel: "Leikmenn", fields: [field("nafn", "text"), field("stig-alls", "number"), field("virkur", "boolean"), field("lid", "text")] }] });
      const project = await store.createProjectDraft({ ownerOpenId: owner, idempotencyKey: `${name}-${run}`, name, prompt: "Leikmannaskrá", suggestion: "", spec });
      return { owner, projectId: project.id, add: (data: Record<string, unknown>) => store.createEntityRecord({ ownerOpenId: owner, projectId: project.id, entityId, data }) };
    }

    it("are added, changed and removed", async () => {
      const { owner, projectId, add } = await appWithRecords("faerslur");
      const record = await add({ nafn: "Ása", "stig-alls": 5, virkur: true });
      expect(record).toMatchObject({ data: { nafn: "Ása", "stig-alls": 5, virkur: true }, authorAppUserId: null, entityId });
      const change = { ownerOpenId: owner, projectId, entityId, recordId: record.id };
      expect((await store.updateEntityRecord({ ...change, data: { nafn: "Ása", virkur: false } })).data).toEqual({ nafn: "Ása", virkur: false });
      await store.deleteEntityRecord(change);
      await expect(store.deleteEntityRecord(change)).rejects.toThrow("Record not found");
      const many = await (await db()).insert(projectEntityRecords).values(times(150, index => ({ projectId, ownerOpenId: owner, entityId, data: { nafn: `Leikmaður ${index}` } }))).returning({ id: projectEntityRecords.id });
      expect(await store.bulkDeleteEntityRecords({ ownerOpenId: owner, projectId, entityId, recordIds: many.slice(5).map(row => row.id) })).toEqual({ deletedCount: 145 });
      expect(await store.listEntityRecords(owner, projectId, entityId, { page: 2, pageSize: 2 })).toMatchObject({ total: 5, totalPages: 3, records: [{ data: { nafn: "Leikmaður 2" } }, { data: { nafn: "Leikmaður 1" } }] });
    });

    it("are found, filtered and sorted by what is in them", async () => {
      const { owner, projectId, add } = await appWithRecords("leit");
      for (const data of [
        { nafn: "Þórður", "stig-alls": 9, virkur: true, lid: "Ægir" },
        { nafn: "Ösp", "stig-alls": 100, virkur: false, lid: null },
        { nafn: "bjarki 50%", "stig-alls": "12.5", virkur: true },
        { nafn: "Anna_X", "stig-alls": -3 },
        { nafn: "Z", "stig-alls": null, lid: "ÆGIR" },
      ]) await add(data);
      const names = async (query: Partial<Parameters<typeof drizzleAppStore.listRecords>[0]>) => {
        const { rows, total } = await drizzleAppStore.listRecords({ projectId, entityId, where: {}, sort: null, limit: 50, offset: 0, ...query });
        expect(total).toBe(rows.length);
        return rows.map(row => row.data.nafn);
      };
      expect(await names({})).toEqual(["Z", "Anna_X", "bjarki 50%", "Ösp", "Þórður"]);
      expect(await names({ sort: { field: "stig-alls", dir: "desc", numeric: true } })).toEqual(["Ösp", "bjarki 50%", "Þórður", "Anna_X", "Z"]);
      expect(await names({ sort: { field: "stig-alls", dir: "asc", numeric: true } })).toEqual(["Anna_X", "Þórður", "bjarki 50%", "Ösp", "Z"]);
      expect(await names({ sort: { field: "nafn", dir: "asc" } })).toEqual(["Anna_X", "Z", "bjarki 50%", "Ösp", "Þórður"]);
      expect(await names({ sort: { field: "createdAt", dir: "desc" } })).toEqual(["Z", "Anna_X", "bjarki 50%", "Ösp", "Þórður"]);
      expect(await names({ where: { virkur: true } })).toEqual(["bjarki 50%", "Þórður"]);
      expect(await names({ where: { "stig-alls": 9 } })).toEqual(["Þórður"]);
      expect(await names({ where: { "stig-alls": "12.5", virkur: true } })).toEqual(["bjarki 50%"]);
      expect(await names({ where: { lid: null } })).toEqual(["Anna_X", "bjarki 50%", "Ösp"]);
      expect(await names({ search: "ægir" })).toEqual(["Z", "Þórður"]);
      expect(await names({ search: "ÞÓRÐ" })).toEqual(["Þórður"]);
      expect(await names({ search: "50%" })).toEqual(["bjarki 50%"]);
      expect(await names({ search: "a_x" })).toEqual(["Anna_X"]);
      expect(await names({ search: "' or 1=1" })).toEqual([]);
      expect(await store.listEntityRecords(owner, projectId, entityId, { page: 1, pageSize: 10, search: "ösp" })).toMatchObject({ total: 1, records: [{ data: { nafn: "Ösp" } }] });
      const [user, other] = await Promise.all(["a", "b"].map(name => drizzleAppStore.createUser({ projectId, email: `${name}@example.is`, name, passwordHash: "x" })));
      const mine = await drizzleAppStore.insertRecord({ projectId, ownerOpenId: owner, entityId, data: { nafn: "Mitt" }, authorAppUserId: user.id });
      await drizzleAppStore.insertRecord({ projectId, ownerOpenId: owner, entityId, data: { nafn: "Hans" }, authorAppUserId: other.id });
      expect(await names({ authorId: user.id })).toEqual(["Mitt"]);
      expect(mine.updatedAt).toBeInstanceOf(Date);
    });
  });

  describe("payments", () => {
    const paid = (openId: string, session: string, event: string) => processStripeEvent({
      id: `evt-${event}-${run}`, type: "checkout.session.completed",
      data: { object: { id: session, mode: "payment", status: "complete", payment_status: "paid", amount_subtotal: toStripeIskAmount(4900), currency: "isk", client_reference_id: openId, payment_intent: `pi-${session}`, metadata: {} } },
    } as never);
    const buy = (userOpenId: string, checkoutSessionId: string) => billingStore().insertPurchase({ userOpenId, packId: "grunnur", credits: 100, amountIsk: 4900, checkoutSessionId });

    it("with a card give the credits exactly once, and take back what was not used when refunded", async () => {
      const anna = await person("kort");
      const session = `cs-kort-${run}`;
      await buy(anna, session);
      await Promise.all([paid(anna, session, "paid"), paid(anna, session, "paid"), paid(anna, session, "again")]);
      expect(await paid(anna, session, "paid")).toMatchObject({ duplicate: true });
      expect(await balance(anna)).toBe(172);
      expect(await billingStore().listPurchases(anna, 5)).toMatchObject([{ status: "paid", credits: 100, paymentIntentId: `pi-${session}`, paidAt: expect.any(Date) }]);
      await expect(buy(anna, session)).rejects.toThrow();
      const refund = (event: string, amount_refunded: number) => processStripeEvent({ id: `evt-${event}-${run}`, type: "charge.refunded", data: { object: { payment_intent: `pi-${session}`, amount: 490_000, amount_refunded } } } as never);
      await Promise.all([refund("half", 245_000), refund("half", 245_000)]);
      expect(await balance(anna)).toBe(122);
      await startGame(anna, "kort", 80);
      await refund("rest", 490_000);
      expect(await balance(anna)).toBe(0);
    });

    it("that ran out or do not match give nothing", async () => {
      const anna = await person("ogreitt");
      await buy(anna, `cs-ogreitt-${run}`);
      const wrong = await processStripeEvent({ id: `evt-expired-${run}`, type: "checkout.session.completed", data: { object: { id: `cs-ogreitt-${run}`, mode: "payment", status: "complete", payment_status: "paid", amount_subtotal: 100, currency: "isk", payment_intent: null, metadata: {} } } } as never);
      expect(wrong.outcome).toBe("rejected");
      expect(await billingStore().listPurchases(anna, 5)).toMatchObject([{ status: "failed" }]);
      expect(await balance(anna)).toBe(72);
    });

    it("through Whop and Telegram give the credits exactly once and take them back once", async () => {
      const anna = await person("whop");
      const { id } = await drizzleWhopStore.insertPending({ ownerOpenId: anna, pack: WHOP_PACKS[0] });
      const credits = findWhopPack(WHOP_PACKS[0].id)!.credits;
      expect((await Promise.all(times(3, () => drizzleWhopStore.markPaidAndGrant(id, `pay-${run}`)))).filter(Boolean)).toHaveLength(1);
      expect(await balance(anna)).toBe(72 + credits);
      expect((await Promise.all(times(3, () => drizzleWhopStore.markRefundedAndRevoke(`pay-${run}`)))).filter(Boolean)).toHaveLength(1);
      expect(await balance(anna)).toBe(72);

      const telegramId = String(5_000_000_000 + (Date.now() % 1_000_000_000));
      const player = await drizzleStudioStore.ensureUser({ id: telegramId, firstName: "Þóra", username: "thora" } as never);
      people.add(player);
      expect(await drizzleStudioStore.ensureUser({ id: telegramId, firstName: "Þóra Björk" } as never)).toBe(player);
      expect([await balance(player), (await store.getUserByOpenId(player))?.name]).toEqual([0, "Þóra Björk"]);
      const purchase = await drizzleStudioStore.insertPurchase({ ownerOpenId: player, telegramUserId: telegramId, packId: "starter", credits: 40, stars: 100 });
      expect((await Promise.all(times(3, () => drizzleStudioStore.markPaidAndGrant(purchase.id, `charge-${run}`)))).filter(Boolean)).toHaveLength(1);
      expect(await balance(player)).toBe(40);
      const invitee = `9${telegramId}`;
      expect(await drizzleReferralStore.insert({ invitee, inviter: telegramId, slug: `leikur-${run}`, source: "game" })).toBe(true);
      expect(await drizzleReferralStore.insert({ invitee, inviter: telegramId, slug: null, source: "game" })).toBe(false);
      expect(await drizzleReferralStore.grantPending(telegramId, 10)).toBe(0);
      expect([await drizzleReferralStore.qualify(invitee), await drizzleReferralStore.qualify(invitee)]).toEqual([telegramId, null]);
      expect((await Promise.all(times(3, () => drizzleReferralStore.grantPending(telegramId, 10)))).reduce((sum, given) => sum + given)).toBe(10);
      expect([await balance(player), (await drizzleReferralStore.stats(telegramId)).invited]).toEqual([50, 1]);
      expect([await drizzleStudioStore.markRefundedAndRevoke(`charge-${run}`), await drizzleStudioStore.markRefundedAndRevoke(`charge-${run}`), await balance(player)]).toEqual([true, false, 10]);
    });

    it("inside a game are used up one at a time", async () => {
      const anna = await person("leikjakaup");
      const { projectId } = await finishedGame(anna, "leikjakaup");
      const { store: purchases } = telegramDeps();
      for (const charge of ["a", "b"]) {
        const { id } = await purchases.insertPurchase({ projectId, itemId: "lif", title: "Líf", stars: 5, consumable: true, telegramUserId: "77" });
        expect([await purchases.markPaid(id, `${charge}-${run}`), await purchases.markPaid(id, `${charge}-${run}`)]).toEqual([true, false]);
      }
      expect((await Promise.all(times(4, () => purchases.consumeOne(projectId, "77", "lif")))).filter(Boolean)).toHaveLength(2);
      expect((await purchases.listPaid(projectId, "77")).map(row => row.consumedAt instanceof Date)).toEqual([true, true]);
    });

    it("inside an app are added up per currency", async () => {
      const anna = await person("app-sala");
      const { projectId } = await finishedGame(anna, "app-sala");
      const account = { ownerOpenId: anna, stripeAccountId: `acct-${run}`, country: "IS", chargesEnabled: false, payoutsEnabled: false, detailsSubmitted: false };
      await drizzlePaymentsStore.saveAccount(account);
      await drizzlePaymentsStore.saveAccount({ ...account, chargesEnabled: true });
      expect(await drizzlePaymentsStore.getAccount(anna)).toMatchObject({ chargesEnabled: true, payoutsEnabled: false });
      const product = { slug: "bolur", name: "Bolur", description: "", amount: 500_000, currency: "isk" as const, active: true };
      const { id: productId } = await drizzlePaymentsStore.upsertProduct(projectId, product);
      expect(await drizzlePaymentsStore.upsertProduct(projectId, { ...product, active: false })).toMatchObject({ id: productId, active: false });
      expect([(await drizzlePaymentsStore.listProducts(projectId, true)).length, (await drizzlePaymentsStore.listProducts(projectId, false)).length]).toEqual([0, 1]);
      const order = { projectId, productId, productSlug: "bolur", productName: "Bolur", quantity: 1, feeAmount: 100, appUserId: null, customerEmail: null, stripeAccountId: account.stripeAccountId, livemode: false };
      for (const [amount, currency] of [[1000, "isk"], [2000, "isk"], [300, "usd"], [9, "usd"]] as const) {
        const { id } = await drizzlePaymentsStore.insertOrder({ ...order, amount, currency } as never);
        await drizzlePaymentsStore.attachSession(id, `cs-${amount}-${run}`);
        if (amount > 9) expect(await drizzlePaymentsStore.markOrder(id, "paid", { paidAt: new Date(), email: "a@example.is" })).toBe(true);
        expect(await drizzlePaymentsStore.markOrder(id, "expired", {})).toBe(amount === 9);
      }
      const totals = await drizzlePaymentsStore.orderTotals(projectId);
      expect(totals.sort((a, b) => a.currency.localeCompare(b.currency))).toEqual([{ currency: "isk", paid: 3000, fees: 200, count: 2 }, { currency: "usd", paid: 300, fees: 100, count: 1 }]);
    });
  });

  describe("pictures and campaigns", () => {
    const picture = (id: string, more = {}) => visualAssetSchema.parse({ id, role: "hero", templateId: "realistic-photography", label: "Mynd", prompt: "Geimskip", alt: "Geimskip", crop: { desktop: "16:9", mobile: "4:5", textSafe: "vinstri" }, variationBudget: "x", status: "generated", src: "/manus-storage/visual-kit/a.png", ...more });

    it("are charged once per request and refunded only when they never arrived", async () => {
      const anna = await person("myndir");
      const { projectId } = await finishedGame(anna, "myndir");
      const reserve = (requestKey: string) => store.reserveVisualAssetGeneration({ ownerOpenId: anna, projectId, requestKey });
      const { done, errors } = await outcomes(times(3, () => reserve("komst")));
      expect([done, new Set(errors)]).toEqual([1, new Set(["VisualRequestReplayError"])]);
      await reserve("tyndist");
      const spent = 62 - 2 * store.VISUAL_ASSET_COST;
      expect(await balance(anna)).toBe(spent);
      const asset = picture("komst");
      await store.persistVisualAsset({ ownerOpenId: anna, projectId, asset });
      expect(await store.findVisualAsset({ ownerOpenId: anna, projectId, assetId: "komst" })).toMatchObject({ id: "komst" });
      await store.archiveVisualAsset({ ownerOpenId: anna, projectId, assetId: "komst" });
      const later = { now: new Date(Date.now() + 2 * store.VISUAL_ORPHAN_AFTER_MS), assetIdFor: (_: number, requestKey: string) => requestKey };
      const swept = await store.refundOrphanedVisualCharges(later);
      expect(swept.keys.filter(key => key.startsWith(`visual:${projectId}:`))).toEqual([`visual:${projectId}:tyndist`]);
      await store.refundOrphanedVisualCharges(later);
      await store.refundVisualAssetGeneration({ ownerOpenId: anna, projectId, requestKey: "tyndist" });
      expect(await balance(anna)).toBe(spent + store.VISUAL_ASSET_COST);
    });

    it("keep the newest change of a campaign and refund a failed picture once", async () => {
      const anna = await person("herferd");
      const { projectId } = await finishedGame(anna, "herferd");
      const campaign = await marketing.createCampaign(anna, projectId, "Jól");
      const rename = (name: string, revision: number) => marketing.updateCampaign(anna, campaign.id, { name }, revision);
      const { done, errors } = await outcomes([rename("A", 1), rename("B", 1), rename("C", 1)]);
      expect([done, errors.length]).toEqual([1, 2]);
      const start = () => marketing.startImageJob({ actorOpenId: anna, campaignId: campaign.id, family: "wide", quality: "fast", cost: 8, buildPrompt: () => "mynd" });
      expect((await outcomes([start(), start(), start()])).done).toBe(1);
      expect(await balance(anna)).toBe(54);
      const [job] = Object.values((await marketing.getCampaign(anna, campaign.id)).jobs);
      expect((await Promise.all(times(3, () => marketing.failImageJob(job!.id, "Villa")))).filter(Boolean)).toHaveLength(1);
      expect(await balance(anna)).toBe(62);
      const { job: second } = await start();
      const image = { key: "k", width: 10, height: 10, source: "ai", focusY: 0.5 } as never;
      expect([await marketing.completeImageJob(second.id, image, { model: "m", costMicroUsd: 5 }), await marketing.completeImageJob(second.id, image, { model: "m", costMicroUsd: 5 })]).toEqual([true, false]);
      expect((await marketing.getCampaign(anna, campaign.id)).campaign.visuals.wide).toMatchObject({ key: "k" });
      await marketing.chargeCopyGeneration(anna, campaign.id, 2, "n1").then(({ refundKey }) => marketing.refundCopyGeneration(anna, projectId, 2, refundKey));
      expect(await balance(anna)).toBe(54);
      expect((await marketing.listCampaigns(anna, projectId)).campaigns).toHaveLength(1);
      await marketing.deleteCampaign(anna, campaign.id);
      await expect(marketing.getCampaign(anna, campaign.id)).rejects.toThrow();
    });

    it("remember where every asset came from", async () => {
      const anna = await person("uppruni");
      const { projectId } = await finishedGame(anna, "uppruni");
      await withProvenance({ projectId, kind: "image", label: "Mynd" } as never, () => recordProvenance({ prompt: "geimskip", model: "m", costUsd: 0.0125, durationMs: 900 }));
      const [asset] = await listProvenance(projectId);
      expect(asset).toMatchObject({ kind: "image", costUsd: 0.0125, durationMs: 900, seed: null });
      await reviewAsset(projectId, asset.id, "approved");
      expect(await (await db()).select({ status: assetProvenance.reviewStatus }).from(assetProvenance).where(eq(assetProvenance.id, asset.id))).toEqual([{ status: "approved" }]);
    });
  });

  describe("connections, keys and codes", () => {
    it("belong to one account and are used once", async () => {
      const anna = await person("tengingar");
      const { projectId } = await finishedGame(anna, "tengingar");
      const save = (organizationId: string) => social.saveConnection({ ownerOpenId: anna, organizationId, organizationName: "Org", accountName: null, tokenCiphertext: "x", authMethod: "oauth" });
      const connectionId = await save("a");
      await social.rememberUploadedMedia({ connectionId, contentHash: "h", mediaId: "m", path: "p" });
      await social.rememberUploadedMedia({ connectionId, contentHash: "h", mediaId: "m2", path: "p" });
      expect(await social.findUploadedMedia(connectionId, "h")).toEqual({ mediaId: "m", path: "p" });
      expect(await save("b")).toBe(connectionId);
      expect(await social.findUploadedMedia(connectionId, "h")).toBeNull();
      await social.createOauthState({ stateHash: `s-${run}`, ownerOpenId: anna, returnPath: "/stofa", ttlMs: 60_000 });
      expect(await Promise.all(times(3, () => social.consumeOauthState(`s-${run}`))).then(rows => rows.filter(Boolean))).toEqual([{ ownerOpenId: anna, returnPath: "/stofa" }]);
      const share = () => social.claimShare({ ownerOpenId: anna, idempotencyKey: `k-${run}`, projectId, connectionId, source: { kind: "visual", assetId: "a", label: "Mynd" }, instagramType: "story", mode: "now", scheduledAt: null, content: "Halló" } as never);
      const shares = await Promise.all([share(), share()]);
      expect([shares[0].share.id === shares[1].share.id, shares.filter(item => item.created).length]).toEqual([true, 1]);
      expect(await social.updateShare(shares[0].share.id, { status: "sent", channels: [] })).toMatchObject({ status: "sent", channels: [], instagramType: "story" });

      const site = { projectId, ownerOpenId: anna, siteId: "s1", siteName: "n", deployUrl: "https://x", state: "ready" };
      const siteRow = await deploy.saveSiteDeployment({ ...site, customDomain: "leikur.is" });
      expect(await deploy.saveSiteDeployment({ ...site, state: "building" })).toBe(siteRow);
      expect(await deploy.getSiteDeployment(projectId)).toMatchObject({ state: "building", customDomain: "leikur.is", sslOk: false });

      const link = { projectId, ownerOpenId: anna, githubRepoId: "1", repoFullName: "a/b", branch: "main" };
      expect(await github.saveGithubProjectLink(link)).toBe(await github.saveGithubProjectLink({ ...link, branch: "dev" }));
      expect(await github.getGithubProjectLink(projectId)).toMatchObject({ branch: "dev", syncMode: "manual" });
      await github.saveGithubOauthState({ ownerOpenId: anna, state: `st-${run}`, returnPath: "/", expiresAt: new Date(Date.now() + 60_000) });
      expect((await Promise.all(times(2, () => github.claimGithubOauthState({ state: `st-${run}`, ownerOpenId: anna })))).filter(Boolean)).toHaveLength(1);
    });

    it("stop working when they are revoked, expired or taken", async () => {
      const [anna, jon] = [await person("lyklar"), await person("kodar")];
      const { token, summary } = await createApiToken(anna, { name: "Lykill", expiresInDays: 30, allowBuild: true });
      expect(await verifyApiToken(token)).toMatchObject({ openId: anna, scopes: ["read", "export", "build"] });
      expect(await verifyApiToken(token, new Date(Date.now() + 31 * 86_400_000))).toBeNull();
      expect(await listApiTokens(anna)).toMatchObject([{ name: "Lykill", lastUsedAt: expect.any(Date) }]);
      expect([await revokeApiToken(jon, summary.id), await revokeApiToken(anna, summary.id), await verifyApiToken(token)]).toEqual([false, true, null]);

      const [first, second] = await generateBetaCodes(2, run);
      expect((await outcomes([redeemBetaCode(anna, first), redeemBetaCode(jon, first)])).done).toBe(1);
      const winner = (await outcomes([redeemBetaCode(anna, second)])).done ? jon : anna;
      await expect(redeemBetaCode(winner, second)).rejects.toBeInstanceOf(BetaCodeInvalidError);
      const signup = { name: "Anna", email: `Skra-${run}@Example.is`, note: "" };
      expect([await insertSignup(signup as never), await insertSignup(signup as never)]).toEqual(["created", "duplicate"]);
    });
  });

  describe("partners", () => {
    it("have their own users, domains and figures", async () => {
      const [owner, visitor] = [await person("felagi"), await person("vidskiptavinur")];
      const tenant = await createTenant({ slug: `f-${run}`, name: "Félagi", ownerOpenId: owner, plan: "studio" });
      await expect(createTenant({ slug: `f-${run}`, name: "Annar", ownerOpenId: owner, plan: "studio" })).rejects.toThrow("þegar í notkun");
      await addTenantDomain(tenant, `https://smidur-${run}.example.com/`);
      expect((await findTenantByHost(`smidur-${run}.example.com`))?.id).toBe(tenant.id);
      expect((await listTenantsForOwner(owner))[0]).toMatchObject({ slug: `f-${run}`, domains: [`smidur-${run}.example.com`] });
      const base = (await store.getUserByOpenId(visitor))!;
      const [customer] = await Promise.all(times(3, () => ensureTenantUser(tenant, base)));
      people.add(customer.openId);
      const welcome = await balance(customer.openId);
      const handle = await db();
      const at = (day: string) => new Date(`2099-03-${day}T12:00:00Z`);
      await handle.insert(creditsLedger).values([
        { ownerOpenId: customer.openId, amount: -7, reason: "Build", idempotencyKey: `codebuild:${run}`, createdAt: at("02") },
        { ownerOpenId: customer.openId, amount: 2, reason: "Refund", idempotencyKey: `codebuild-refund:${run}`, createdAt: at("03") },
        { ownerOpenId: customer.openId, amount: 500, reason: "Kaup", idempotencyKey: `stripe:${run}`, createdAt: at("04") },
        { ownerOpenId: customer.openId, amount: -1, reason: "Annar mánuður", idempotencyKey: `x:${run}`, createdAt: new Date("2099-04-01T00:00:00Z") },
      ]);
      await handle.insert(creditPurchases).values({ userOpenId: customer.openId, packId: "p", credits: 500, amountIsk: 5000, amountMinor: 3500, currency: "eur", tenantId: tenant.id, status: "paid", checkoutSessionId: `cs-t-${run}`, paidAt: at("04") });
      expect(await tenantPeriodFacts(tenant.id, new Date("2099-03-01T00:00:00Z"), new Date("2099-04-01T00:00:00Z"))).toEqual({ customers: 1, projects: 0, purchases: 1, grossMinor: 3500, grossIsk: 5000, currency: "eur", creditsConsumed: 5 });
      expect(await balance(customer.openId)).toBe(welcome + 494);
    });
  });

  describe("scores, limits and figures", () => {
    it("rank each player's best score", async () => {
      const slug = `leikur-${run}`;
      const play = (visitor: string, score: number, nick: string, day: string) => submitWebScore({ slug, visitorId: visitor.repeat(16), score, nick }, new Date(`2026-05-${day}T10:00:00Z`));
      await play("a", 50, "Ása", "01");
      await play("a", 90, "Ása meistari", "02");
      await play("a", 10, "Ása þreytt", "02");
      await play("b", 70, "Birna", "02");
      expect(await play("c", 80, "Dóri", "03")).toEqual({ rankAllTime: 2 });
      expect(await webTop(slug, 2)).toEqual({ rows: [{ rank: 1, score: 90, nick: "Ása þreytt" }, { rank: 2, score: 80, nick: "Dóri" }], players: 3, plays: 5 });
      expect(await webTop(slug, 5, "2026-05-01")).toEqual({ rows: [{ rank: 1, score: 50, nick: "Ása" }], players: 1, plays: 1 });
      const chat = drizzleChatScoreStore;
      for (const [user, score] of [["1", 5], ["2", 9], ["1", 3], ["1", 7]] as const) await chat.upsert(slug, "spjall", user, `N${user}`, score);
      expect(await chat.top(slug, "spjall", 5)).toEqual([{ telegramUserId: "2", name: "N2", bestScore: 9 }, { telegramUserId: "1", name: "N1", bestScore: 7 }]);
      expect([await chat.rank(slug, "spjall", 7), await chat.players(slug, "spjall")]).toEqual([2, 2]);
    });

    it("count requests in a window that starts over", async () => {
      const key = `${run}:lykill`;
      const start = Date.now();
      const hits = await Promise.all(times(6, () => sharedRateHit(key, 4, 60_000, start)));
      expect([hits.map(hit => hit.count).sort(), hits.filter(hit => hit.ok).length]).toEqual([[1, 2, 3, 4, 5, 6], 4]);
      expect([await sharedRateBlocked(key, 4, 60_000, start), await sharedRateBlocked(key, 6, 60_000, start)]).toEqual([true, false]);
      expect(await sharedRateHit(key, 4, 60_000, start + 45_000)).toEqual({ ok: false, count: 7, retryAfterSec: 15 });
      expect(await sharedRateHit(key, 4, 60_000, start + 60_000)).toEqual({ ok: true, count: 1, retryAfterSec: 60 });
    });

    it("show the owner what happened, day by day", async () => {
      const anna = await person("tolur");
      const { projectId } = await finishedGame(anna, `Tolur ${run}`);
      const slug = (await store.publishProject(anna, projectId)).project.publicSlug!;
      const at = (day: number) => new Date(Date.UTC(2098, 5, day, 23, 30));
      for (const [visitor, day] of [["x", 10], ["y", 10], ["x", 11], ["z", 3]] as const) await recordPublicView(slug, `${visitor}-${run}`, at(day));
      const handle = await db();
      const row = (day: number) => ({ projectId, ownerOpenId: anna, entityId: "skraning", data: { nafn: "Jón" }, createdAt: at(day) });
      await handle.insert(projectEntityRecords).values([row(9), row(11), row(11)]);
      await handle.insert(auditEvents).values({ projectId, actorOpenId: anna, eventType: "entity.public_submitted", entityType: "skraning", entityId: "1", createdAt: at(11) });
      await handle.insert(creditsLedger).values({ ownerOpenId: anna, projectId, amount: -4, reason: "x", createdAt: at(11) });
      const report = await loadProjectInsights(anna, projectId, 7, at(11));
      expect(report.series.days.slice(-3)).toEqual(["2098-06-09", "2098-06-10", "2098-06-11"]);
      expect([report.series.views.slice(-3), report.series.records.slice(-3), report.series.submissions.slice(-3)]).toEqual([[0, 2, 1], [1, 0, 2], [0, 0, 1]]);
      expect(report.totals).toMatchObject({ views: 3, previousViews: 1, submissions: 1, records: 3 });
      expect(report).toMatchObject({ viewsTrackedSince: "2098-06-03", entities: [{ id: "skraning", total: 3 }], project: { versions: 2, publicSlug: slug }, credits: { spentTotal: 14, spentPeriod: 4 } });
    });

    it("add up what the builds cost and what was paid", async () => {
      const anna = await person("bokhald");
      const { projectId } = await finishedGame(anna, "bokhald");
      const handle = await db();
      // Later than everything else here: the report has no end date.
      const createdAt = new Date("2101-02-10T00:00:00Z");
      await handle.insert(creditsLedger).values([
        { ownerOpenId: anna, projectId, amount: -30, reason: "Build", createdAt },
        { ownerOpenId: anna, projectId, amount: 5, reason: "Endurgreiðsla", createdAt },
        { ownerOpenId: anna, projectId, amount: 4, reason: "x", idempotencyKey: `codebuild-Refund:${run}`, createdAt },
        { ownerOpenId: anna, projectId, amount: 900, reason: "Kaup", createdAt },
      ]);
      await handle.insert(aiUsageEvents).values({ ownerOpenId: anna, projectId, category: "codegen", provider: "openrouter", model: "m", promptTokens: 10, completionTokens: 5, costMicroUsd: 2_000_000, createdAt });
      await handle.insert(creditPurchases).values({ userOpenId: anna, packId: "grunnur", credits: 100, amountIsk: 4900, status: "paid", checkoutSessionId: `cs-b-${run}`, paidAt: createdAt });
      const report = await loadEconomicsReport({ days: 30, now: new Date("2101-02-20T00:00:00Z"), env: {}, fetchImpl: (async () => new Response("{}", { status: 401 })) as never });
      expect(report.credits).toMatchObject({ charged: 30, refunded: 9, consumed: 21 });
      expect(report.purchases).toMatchObject({ count: 1, amountIsk: 4900, credits: 100 });
      // Two dollars and the fee for buying the credits.
      expect(report.aiUsage.costUsd).toBeCloseTo(2 * (1 + report.assumptions.openRouterFeeRate));
    });
  });
});
