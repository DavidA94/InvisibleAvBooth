import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";
import { buildTestServer, resetServer, destroyServer, loginAsAdmin, loginAs } from "../harness.js";
import type { TestServer } from "../harness.js";

let s: TestServer;

beforeAll(async () => {
  s = await buildTestServer();
});
afterAll(() => destroyServer(s));
beforeEach(() => resetServer(s));

describe("GET /api/admin/platforms", () => {
  it("returns empty list initially", async () => {
    const cookie = await loginAsAdmin(s.agent, s.ctx.authService);
    const res = await s.agent.get("/api/admin/platforms").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  it("returns 401 without auth", async () => {
    expect((await s.agent.get("/api/admin/platforms")).status).toBe(401);
  });
});

describe("PUT /api/admin/platforms/:platformType", () => {
  it("creates a platform config", async () => {
    const cookie = await loginAsAdmin(s.agent, s.ctx.authService);
    const res = await s.agent
      .put("/api/admin/platforms/youtube")
      .set("Cookie", cookie)
      .send({
        enabled: true,
        metadata: { privacy: "unlisted" },
        label: "My YouTube",
        accessToken: "test-token",
      });
    expect(res.status).toBe(200);
    expect(res.body.platformType).toBe("youtube");
    expect(res.body.hasToken).toBe(true);
    expect(res.body.accessToken).toBeUndefined();
  });
});

describe("DELETE /api/admin/platforms/:platformType", () => {
  it("deletes a platform config", async () => {
    const cookie = await loginAsAdmin(s.agent, s.ctx.authService);
    await s.agent.put("/api/admin/platforms/youtube").set("Cookie", cookie).send({ enabled: true, label: "YT", accessToken: "tok" });
    const res = await s.agent.delete("/api/admin/platforms/youtube").set("Cookie", cookie);
    expect(res.status).toBe(204);
  });
});

describe("GET /api/platforms/health", () => {
  it("returns health for any authenticated role", async () => {
    const cookie = await loginAs(s.agent, s.ctx.authService, "vol", "pass", "AvVolunteer");
    const res = await s.agent.get("/api/platforms/health").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
  });
});

describe("OAuth callbacks", () => {
  it("rejects callback without state parameter", async () => {
    const res = await s.agent.get("/api/auth/callback/youtube").redirects(0);
    expect(res.status).toBe(302);
    expect(res.headers["location"]).toContain("error=missing_params");
  });

  it("rejects callback with invalid state", async () => {
    const res = await s.agent.get("/api/auth/callback/youtube?state=invalid&code=abc").redirects(0);
    expect(res.status).toBe(302);
    expect(res.headers["location"]).toContain("error=invalid_state");
  });

  it("accepts callback with valid state", async () => {
    const cookie = await loginAsAdmin(s.agent, s.ctx.authService);
    const stateRes = await s.agent.post("/api/admin/platforms/youtube/oauth-start").set("Cookie", cookie);
    expect(stateRes.status).toBe(200);
    const { state } = stateRes.body;

    const res = await s.agent.get(`/api/auth/callback/youtube?state=${state}&code=test-code`).redirects(0);
    expect(res.status).toBe(302);
    expect(res.headers["location"]).toContain("/admin/platforms/youtube");

    const row = s.ctx.database.prepare("SELECT * FROM oauth_states WHERE state = ?").get(state);
    expect(row).toBeUndefined();
  });

  it("rejects expired state", async () => {
    s.ctx.database
      .prepare("INSERT INTO oauth_states (state, platformType, createdAt) VALUES (?, ?, ?)")
      .run("old-state", "youtube", new Date(Date.now() - 10 * 60 * 1000).toISOString());
    const res = await s.agent.get("/api/auth/callback/youtube?state=old-state&code=abc").redirects(0);
    expect(res.status).toBe(302);
    expect(res.headers["location"]).toContain("error=expired");
  });
});

describe("OAuth token exchange", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("exchanges YouTube code for tokens and stores config", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ access_token: "yt-access", refresh_token: "yt-refresh", expires_in: 3600 }),
    }) as unknown as typeof fetch;

    const cookie = await loginAsAdmin(s.agent, s.ctx.authService);
    const stateRes = await s.agent.post("/api/admin/platforms/youtube/oauth-start").set("Cookie", cookie);
    const { state } = stateRes.body;

    const res = await s.agent.get(`/api/auth/callback/youtube?state=${state}&code=yt-code`).redirects(0);
    expect(res.status).toBe(302);
    expect(res.headers["location"]).toContain("connected=true");
  });

  /** Routes Graph API calls by URL so each endpoint returns its own payload. */
  function mockFacebookGraph(pages: Array<{ id: string; name: string; access_token: string }>): void {
    globalThis.fetch = vi.fn().mockImplementation((url: string) => {
      let body: unknown = { access_token: "fb-access", expires_in: 5184000 };
      if (url.includes("/me/accounts")) body = { data: pages };
      else if (url.includes("/me/permissions")) body = { data: [{ permission: "pages_show_list", status: "granted" }] };
      else if (url.includes("/me?")) body = { id: "user-1", name: "Test User" };
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
    }) as unknown as typeof fetch;
  }

  async function connectFacebook(target?: "profile" | "page"): Promise<{ location: string; config: Record<string, unknown> }> {
    const previousAppId = process.env["FACEBOOK_APP_ID"];
    process.env["FACEBOOK_APP_ID"] = "test-app-id";
    const cookie = await loginAsAdmin(s.agent, s.ctx.authService);
    const stateRes = await s.agent
      .post("/api/admin/platforms/facebook/oauth-start")
      .set("Cookie", cookie)
      .send(target ? { target } : {});
    const res = await s.agent.get(`/api/auth/callback/facebook?state=${stateRes.body.state}&code=fb-code`).redirects(0);
    const configRes = await s.agent.get("/api/admin/platforms/facebook").set("Cookie", cookie);
    if (previousAppId === undefined) delete process.env["FACEBOOK_APP_ID"];
    else process.env["FACEBOOK_APP_ID"] = previousAppId;
    return { location: res.headers["location"] as string, config: configRes.body as Record<string, unknown> };
  }

  it("auto-selects the single Page when connecting a Page", async () => {
    mockFacebookGraph([{ id: "page-1", name: "My Church", access_token: "page-token" }]);
    const { location, config } = await connectFacebook("page");
    expect(location).toContain("connected=true");
    expect(config["metadata"]).toMatchObject({ targetType: "page", pageId: "page-1", pageName: "My Church" });
  });

  it("stores a pending selection when several Pages are returned", async () => {
    mockFacebookGraph([
      { id: "page-1", name: "A", access_token: "t1" },
      { id: "page-2", name: "B", access_token: "t2" },
    ]);
    const { config } = await connectFacebook("page");
    expect(config["metadata"]).toMatchObject({ targetType: "pending" });
  });

  it("fails instead of falling back to the profile when a Page was requested but none returned", async () => {
    mockFacebookGraph([]);
    const { location, config } = await connectFacebook("page");
    expect(location).toContain("error=token_exchange_failed");
    expect(config["error"]).toBeDefined();
  });

  it("falls back to Pages granted in the login dialog when /me/accounts is empty", async () => {
    globalThis.fetch = vi.fn().mockImplementation((url: string) => {
      let body: unknown = { access_token: "fb-access", expires_in: 5184000 };
      if (url.includes("/me/accounts")) body = { data: [] };
      else if (url.includes("/me/permissions")) body = { data: [] };
      else if (url.includes("/me?")) body = { id: "user-1", name: "Test User" };
      else if (url.includes("/debug_token")) body = { data: { granular_scopes: [{ scope: "pages_show_list", target_ids: ["page-9"] }] } };
      else if (url.includes("/page-9?")) body = { id: "page-9", name: "Business Page", access_token: "page-token" };
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
    }) as unknown as typeof fetch;
    const { location, config } = await connectFacebook("page");
    expect(location).toContain("connected=true");
    expect(config["metadata"]).toMatchObject({ targetType: "page", pageId: "page-9", pageName: "Business Page" });
  });

  it("connects the personal profile only when explicitly requested", async () => {
    mockFacebookGraph([{ id: "page-1", name: "My Church", access_token: "page-token" }]);
    const { config } = await connectFacebook("profile");
    expect(config["metadata"]).toMatchObject({ targetType: "user", userId: "user-1" });
  });

  it("redirects with error when YouTube token exchange fails", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: false, status: 401 }) as unknown as typeof fetch;

    const cookie = await loginAsAdmin(s.agent, s.ctx.authService);
    const stateRes = await s.agent.post("/api/admin/platforms/youtube/oauth-start").set("Cookie", cookie);
    const { state } = stateRes.body;

    const res = await s.agent.get(`/api/auth/callback/youtube?state=${state}&code=bad-code`).redirects(0);
    expect(res.status).toBe(302);
    expect(res.headers["location"]).toContain("error=token_exchange_failed");
  });

  it("redirects with error when Facebook token exchange fails", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: false, status: 400 }) as unknown as typeof fetch;

    const cookie = await loginAsAdmin(s.agent, s.ctx.authService);
    const stateRes = await s.agent.post("/api/admin/platforms/facebook/oauth-start").set("Cookie", cookie);
    const { state } = stateRes.body;

    const res = await s.agent.get(`/api/auth/callback/facebook?state=${state}&code=bad-code`).redirects(0);
    expect(res.status).toBe(302);
    expect(res.headers["location"]).toContain("error=token_exchange_failed");
  });
});

describe("OAuth start", () => {
  it("returns auth URL for facebook", async () => {
    process.env["FACEBOOK_APP_ID"] = "test-app-id";
    const cookie = await loginAsAdmin(s.agent, s.ctx.authService);
    const res = await s.agent.post("/api/admin/platforms/facebook/oauth-start").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.authUrl).toContain("facebook.com");
    expect(res.body.state).toBeDefined();
    delete process.env["FACEBOOK_APP_ID"];
  });

  it("facebook oauth-start includes profile scopes when target is profile", async () => {
    process.env["FACEBOOK_APP_ID"] = "test-app-id";
    const cookie = await loginAsAdmin(s.agent, s.ctx.authService);
    const res = await s.agent.post("/api/admin/platforms/facebook/oauth-start").set("Cookie", cookie).send({ target: "profile" });
    expect(res.status).toBe(200);
    expect(res.body.authUrl).toContain("publish_video");
    expect(res.body.authUrl).not.toContain("pages_manage_posts");
    delete process.env["FACEBOOK_APP_ID"];
  });

  it("facebook oauth-start includes pages scopes by default", async () => {
    process.env["FACEBOOK_APP_ID"] = "test-app-id";
    const cookie = await loginAsAdmin(s.agent, s.ctx.authService);
    const res = await s.agent.post("/api/admin/platforms/facebook/oauth-start").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.authUrl).toContain("pages_manage_posts");
    expect(res.body.authUrl).toContain("pages_show_list");
    delete process.env["FACEBOOK_APP_ID"];
  });

  it("facebook oauth-start uses config_id instead of scope for Pages when FACEBOOK_CONFIG_ID is set", async () => {
    process.env["FACEBOOK_APP_ID"] = "test-app-id";
    process.env["FACEBOOK_CONFIG_ID"] = "cfg-123";
    const cookie = await loginAsAdmin(s.agent, s.ctx.authService);
    const res = await s.agent.post("/api/admin/platforms/facebook/oauth-start").set("Cookie", cookie).send({ target: "page" });
    expect(res.body.authUrl).toContain("config_id=cfg-123");
    expect(res.body.authUrl).not.toContain("scope=");
    delete process.env["FACEBOOK_APP_ID"];
    delete process.env["FACEBOOK_CONFIG_ID"];
  });
});

describe("GET /api/admin/platforms/:platformType", () => {
  it("returns 404 when platform not configured", async () => {
    const cookie = await loginAsAdmin(s.agent, s.ctx.authService);
    const res = await s.agent.get("/api/admin/platforms/youtube").set("Cookie", cookie);
    expect(res.status).toBe(404);
  });

  it("returns platform config after creation", async () => {
    const cookie = await loginAsAdmin(s.agent, s.ctx.authService);
    await s.agent.put("/api/admin/platforms/youtube").set("Cookie", cookie).send({ enabled: true, label: "YT", accessToken: "tok" });
    const res = await s.agent.get("/api/admin/platforms/youtube").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.platformType).toBe("youtube");
    expect(res.body.accessToken).toBeUndefined();
  });
});

describe("GET /api/platforms/health", () => {
  it("returns health for configured platforms", async () => {
    const cookie = await loginAsAdmin(s.agent, s.ctx.authService);
    await s.agent.put("/api/admin/platforms/youtube").set("Cookie", cookie).send({ enabled: true, label: "YT", accessToken: "tok" });
    const res = await s.agent.get("/api/platforms/health").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body[0].platformType).toBe("youtube");
    expect(res.body[0].healthy).toBe(true);
  });
});

describe("PUT /api/admin/platforms/:platformType error handling", () => {
  it("returns 400 when upsert throws", async () => {
    const cookie = await loginAsAdmin(s.agent, s.ctx.authService);
    // Send invalid data that will cause upsert to throw (missing required accessToken)
    const res = await s.agent.put("/api/admin/platforms/youtube").set("Cookie", cookie).send({ enabled: true, label: "YT" });
    expect(res.status).toBe(400);
    expect(res.body.error).toBeDefined();
  });
});

describe("OAuth token exchange error handling", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("handles fetch throwing (not just returning non-ok)", async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new Error("DNS resolution failed")) as unknown as typeof fetch;

    const cookie = await loginAsAdmin(s.agent, s.ctx.authService);
    const stateRes = await s.agent.post("/api/admin/platforms/youtube/oauth-start").set("Cookie", cookie);
    const { state } = stateRes.body;

    const res = await s.agent.get(`/api/auth/callback/youtube?state=${state}&code=test-code`).redirects(0);
    expect(res.status).toBe(302);
    expect(res.headers["location"]).toContain("error=token_exchange_failed");
  });
});

describe("cleanupStaleOAuthStates", () => {
  it("removes stale states on startup", async () => {
    s.ctx.database
      .prepare("INSERT INTO oauth_states (state, platformType, createdAt) VALUES (?, ?, ?)")
      .run("stale-1", "youtube", new Date(Date.now() - 10 * 60 * 1000).toISOString());

    const { cleanupStaleOAuthStates } = await import("../../../src/routes/platformRoutes.js");
    cleanupStaleOAuthStates(s.ctx.database);

    const row = s.ctx.database.prepare("SELECT * FROM oauth_states WHERE state = ?").get("stale-1");
    expect(row).toBeUndefined();
  });
});

describe("PATCH /api/platforms/:platformType/settings", () => {
  it("updates YouTube privacy setting", async () => {
    const cookie = await loginAsAdmin(s.agent, s.ctx.authService);
    await s.agent
      .put("/api/admin/platforms/youtube")
      .set("Cookie", cookie)
      .send({ enabled: true, label: "YT", accessToken: "tok", metadata: { privacy: "unlisted" } });

    const res = await s.agent.patch("/api/platforms/youtube/settings").set("Cookie", cookie).send({ privacy: "public" });
    expect(res.status).toBe(200);
    expect(res.body.metadata.privacy).toBe("public");
  });

  it("applies the new default to the running streaming service without a restart", async () => {
    const cookie = await loginAsAdmin(s.agent, s.ctx.authService);
    await s.agent
      .put("/api/admin/platforms/youtube")
      .set("Cookie", cookie)
      .send({ enabled: true, label: "YT", accessToken: "tok", metadata: { privacy: "unlisted" } });
    expect(s.ctx.platformService.getPlatformHealth()[0]?.privacy).toBe("unlisted");

    await s.agent.patch("/api/platforms/youtube/settings").set("Cookie", cookie).send({ privacy: "public" });

    expect(s.ctx.platformService.getPlatformHealth()[0]?.privacy).toBe("public");
  });

  it("returns 404 when platform not configured", async () => {
    const cookie = await loginAsAdmin(s.agent, s.ctx.authService);
    const res = await s.agent.patch("/api/platforms/youtube/settings").set("Cookie", cookie).send({ privacy: "public" });
    expect(res.status).toBe(404);
  });

  it("returns 400 for invalid privacy value", async () => {
    const cookie = await loginAsAdmin(s.agent, s.ctx.authService);
    await s.agent.put("/api/admin/platforms/youtube").set("Cookie", cookie).send({ enabled: true, label: "YT", accessToken: "tok" });

    const res = await s.agent.patch("/api/platforms/youtube/settings").set("Cookie", cookie).send({ privacy: "INVALID" });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("Invalid privacy value");
  });

  it("AvPowerUser can update privacy", async () => {
    const adminCookie = await loginAsAdmin(s.agent, s.ctx.authService);
    await s.agent
      .put("/api/admin/platforms/youtube")
      .set("Cookie", adminCookie)
      .send({ enabled: true, label: "YT", accessToken: "tok", metadata: { privacy: "unlisted" } });

    const powerCookie = await loginAs(s.agent, s.ctx.authService, "power", "pass", "AvPowerUser");
    const res = await s.agent.patch("/api/platforms/youtube/settings").set("Cookie", powerCookie).send({ privacy: "private" });
    expect(res.status).toBe(200);
    expect(res.body.metadata.privacy).toBe("private");
  });
});

describe("POST /api/admin/platforms/facebook/select-page", () => {
  it("returns 404 when facebook not configured", async () => {
    const cookie = await loginAsAdmin(s.agent, s.ctx.authService);
    const res = await s.agent.post("/api/admin/platforms/facebook/select-page").set("Cookie", cookie).send({ pageId: "p1" });
    expect(res.status).toBe(404);
  });

  it("returns 400 when pageId not provided", async () => {
    const cookie = await loginAsAdmin(s.agent, s.ctx.authService);
    await s.agent
      .put("/api/admin/platforms/facebook")
      .set("Cookie", cookie)
      .send({ enabled: true, label: "FB", accessToken: "tok", metadata: { targetType: "pending", pages: [] } });

    const res = await s.agent.post("/api/admin/platforms/facebook/select-page").set("Cookie", cookie).send({});
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("pageId required");
  });

  it("selects user profile when pageId is 'user'", async () => {
    const cookie = await loginAsAdmin(s.agent, s.ctx.authService);
    await s.agent
      .put("/api/admin/platforms/facebook")
      .set("Cookie", cookie)
      .send({
        enabled: true,
        label: "FB",
        accessToken: "tok",
        metadata: { targetType: "pending", userId: "u123", userName: "John", pages: [{ id: "p1", name: "Page1", access_token: "pt" }] },
      });

    const res = await s.agent.post("/api/admin/platforms/facebook/select-page").set("Cookie", cookie).send({ pageId: "user" });
    expect(res.status).toBe(200);
    expect(res.body.metadata.targetType).toBe("user");
    expect(res.body.metadata.userId).toBe("u123");
  });

  it("selects a page from available pages", async () => {
    const cookie = await loginAsAdmin(s.agent, s.ctx.authService);
    await s.agent
      .put("/api/admin/platforms/facebook")
      .set("Cookie", cookie)
      .send({
        enabled: true,
        label: "FB",
        accessToken: "tok",
        metadata: { targetType: "pending", pages: [{ id: "p1", name: "Church Page", access_token: "page-tok" }] },
      });

    const res = await s.agent.post("/api/admin/platforms/facebook/select-page").set("Cookie", cookie).send({ pageId: "p1" });
    expect(res.status).toBe(200);
    expect(res.body.metadata.targetType).toBe("page");
    expect(res.body.metadata.pageName).toBe("Church Page");
  });

  it("returns 400 for invalid page selection", async () => {
    const cookie = await loginAsAdmin(s.agent, s.ctx.authService);
    await s.agent
      .put("/api/admin/platforms/facebook")
      .set("Cookie", cookie)
      .send({
        enabled: true,
        label: "FB",
        accessToken: "tok",
        metadata: { targetType: "pending", pages: [{ id: "p1", name: "Page1", access_token: "pt" }] },
      });

    const res = await s.agent.post("/api/admin/platforms/facebook/select-page").set("Cookie", cookie).send({ pageId: "nonexistent" });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("Invalid page selection");
  });
});

describe("OAuth start — error cases", () => {
  it("returns 400 when YOUTUBE_CLIENT_ID not configured", async () => {
    const original = process.env["YOUTUBE_CLIENT_ID"];
    process.env["YOUTUBE_CLIENT_ID"] = "";
    const cookie = await loginAsAdmin(s.agent, s.ctx.authService);
    const res = await s.agent.post("/api/admin/platforms/youtube/oauth-start").set("Cookie", cookie);
    expect(res.status).toBe(400);
    expect(res.body.error).toContain("YOUTUBE_CLIENT_ID");
    process.env["YOUTUBE_CLIENT_ID"] = original;
  });

  it("returns 400 when FACEBOOK_APP_ID not configured", async () => {
    const original = process.env["FACEBOOK_APP_ID"];
    process.env["FACEBOOK_APP_ID"] = "";
    const cookie = await loginAsAdmin(s.agent, s.ctx.authService);
    const res = await s.agent.post("/api/admin/platforms/facebook/oauth-start").set("Cookie", cookie);
    expect(res.status).toBe(400);
    expect(res.body.error).toContain("FACEBOOK_APP_ID");
    process.env["FACEBOOK_APP_ID"] = original;
  });

  it("facebook oauth-start includes profile scopes when target is profile", async () => {
    const cookie = await loginAsAdmin(s.agent, s.ctx.authService);
    const res = await s.agent.post("/api/admin/platforms/facebook/oauth-start").set("Cookie", cookie).send({ target: "profile" });
    expect(res.status).toBe(200);
    expect(res.body.authUrl).toContain("publish_video");
    expect(res.body.authUrl).not.toContain("pages_manage_posts");
  });
});
