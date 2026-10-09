import { createCipheriv, hkdfSync, randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { GithubClient, GithubError, exchangeGithubCode, githubAuthorizeUrl, githubOAuthConfig, normalizeGithubPath, normalizeSourceFiles, splitRepoFullName } from "./client";
import { openToken, sealToken } from "../_core/tokenSeal";

function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
}

describe("GitHub source safety", () => {
  it("rejects traversal, absolute and unsafe source paths", () => {
    expect(normalizeGithubPath("src/App.tsx")).toBe("src/App.tsx");
    expect(() => normalizeGithubPath("../secrets.txt")).toThrow(GithubError);
    expect(() => normalizeGithubPath("/src/App.tsx")).toThrow(GithubError);
    expect(() => normalizeGithubPath("src//App.tsx")).toThrow(GithubError);
    expect(() => normalizeGithubPath("src/á.tsx")).toThrow(GithubError);
    expect(() => splitRepoFullName("evil.example/repo")).not.toThrow();
    expect(() => splitRepoFullName("https://evil.example/repo")).toThrow(GithubError);
  });
  it("caps duplicate source paths and aggregate size", () => {
    expect(() => normalizeSourceFiles([{ path: "src/App.tsx", content: "a" }, { path: "src/App.tsx", content: "b" }])).toThrow("tvít");
    expect(() => normalizeSourceFiles([{ path: "src/App.tsx", content: "x".repeat(250_001) }])).toThrow("250 KB");
  });
});

describe("GitHub OAuth", () => {
  it("only enables OAuth when both protected values exist", () => {
    expect(githubOAuthConfig({ GITHUB_CLIENT_ID: "id" })).toBeNull();
    expect(githubOAuthConfig({ GITHUB_CLIENT_ID: " id ", GITHUB_CLIENT_SECRET: " secret " })).toEqual({ clientId: "id", clientSecret: "secret" });
    const url = githubAuthorizeUrl({ clientId: "abc" , clientSecret: "secret" }, "https://amplify.is/api/github/callback", "state-value");
    expect(url).toContain("github.com/login/oauth/authorize");
    expect(url).toContain("scope=repo%2Cread%3Auser");
  });
  it("exchanges a bounded OAuth code without leaking the code into the URL", async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe("https://github.com/login/oauth/access_token");
      expect(String(init?.body)).toContain("client_secret");
      return json({ access_token: "gho_test", scope: "repo" });
    });
    await expect(exchangeGithubCode({ clientId: "id", clientSecret: "secret" }, "short", "https://amplify.is/api/github/callback", fetchImpl)).rejects.toThrow("authorization code");
    await expect(exchangeGithubCode({ clientId: "id", clientSecret: "secret" }, "valid-code-123", "https://amplify.is/api/github/callback", fetchImpl)).resolves.toEqual({ token: "gho_test", scopes: "repo" });
    expect(String(fetchImpl.mock.calls[0]?.[0] ?? "")).not.toContain("valid-code");
  });
});

describe("GitHub API client", () => {
  it("uses the fixed GitHub origin and bearer authorization", async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(new URL(String(input)).origin).toBe("https://api.github.com");
      expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer gh_test");
      if (String(input).endsWith("/user")) return json({ id: 4, login: "amplify-user", html_url: "https://github.com/amplify-user" });
      if (String(input).includes("/git/ref/heads/main")) return json({ object: { sha: "a".repeat(40), type: "commit" } });
      return json([]);
    });
    const client = new GithubClient("gh_test", fetchImpl);
    await expect(client.me()).resolves.toMatchObject({ login: "amplify-user" });
    await expect(client.ref("amplify/site", "main")).resolves.toMatchObject({ object: { sha: "a".repeat(40) } });
  });
  it("maps hostile provider errors to safe Icelandic errors", async () => {
    const client = new GithubClient("gh_test", vi.fn(async () => new Response("secret provider details", { status: 401 })));
    await expect(client.me()).rejects.toMatchObject({ code: "unauthorized" });
    await expect(client.me()).rejects.toThrow("Tengdu GitHub aftur");
  });
});

describe("sealed provider tokens", () => {
  it("binds new tokens to the owner and reads Phase 35 ciphertexts", () => {
    const secret = "unit-test-server-secret-123";
    const owner = "user-a";
    const sealed = sealToken("github-token", owner, secret);
    expect(openToken(sealed, owner, secret)).toBe("github-token");
    expect(() => openToken(sealed, "user-b", secret)).toThrow();

    const iv = randomBytes(12);
    const key = Buffer.from(hkdfSync("sha256", Buffer.from(secret), Buffer.from("amplify-social"), Buffer.from("amplify-social-postiz-token-v1"), 32));
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(Buffer.from(owner));
    const body = Buffer.concat([cipher.update("old-netlify-token", "utf8"), cipher.final()]);
    const legacy = `v1.${Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url")}`;
    expect(openToken(legacy, owner, secret)).toBe("old-netlify-token");
  });
});
