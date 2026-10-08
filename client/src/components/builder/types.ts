import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../../server/routers";

type Outputs = inferRouterOutputs<AppRouter>;

export type BuilderBuild = Outputs["projects"]["buildHistory"][number];
export type BuilderProgress = NonNullable<BuilderBuild["progress"]>;
export type BuilderProgressFile = BuilderProgress["files"][number];
export type BuilderVersion = Outputs["projects"]["versions"][number];
export type BuilderProject = Outputs["projects"]["byId"];
