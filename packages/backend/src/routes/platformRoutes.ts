import { Router } from "express";
import { randomBytes } from "crypto";
import type { Database } from "better-sqlite3";
import type { AuthService } from "../services/authService.js";
import { requireRole } from "../middleware/auth.js";
import type { PlatformConfig } from "../gateway/modules/platform/types.js";
import { PlatformConfigDao } from "../platforms/platformConfigDao.js";
import { logger } from "../logger.js";
import { isValidPlatformPrivacy } from "@invisible-av-booth/shared";

const OAUTH_STATE_TTL_MS = 5 * 60 * 1000; // 5 minutes

export function createPlatformRouter(database: Database, authService: AuthService, onPlatformChanged?: () => void): Router {
  const router = Router();
  const dao = new PlatformConfigDao(database);

  // ── OAuth callbacks (no auth required — redirected from provider) ──────────

  router.get("/callback/youtube", (request, response) => {
    handleOAuthCallback(
      database,
      "youtube",
      request.query["state"] as string | undefined,
      request.query["code"] as string | undefined,
      response,
      onPlatformChanged,
    );
  });

  router.get("/callback/facebook", (request, response) => {
    handleOAuthCallback(
      database,
      "facebook",
      request.query["state"] as string | undefined,
      request.query["code"] as string | undefined,
      response,
      onPlatformChanged,
    );
  });

  // ── Admin platform CRUD (ADMIN only) ──────────────────────────────────────

  router.get("/admin/platforms", requireRole(authService, "ADMIN"), (_request, response) => {
    response.json(dao.getAll().map(sanitize));
  });

  router.get("/admin/platforms/:platformType", requireRole(authService, "ADMIN"), (request, response) => {
    const configs = dao.getByType(request.params["platformType"] as "youtube" | "facebook");
    if (configs.length === 0) {
      response.status(404).json({ error: "Not found" });
      return;
    }
    response.json(sanitize(configs[0]!));
  });

  router.put("/admin/platforms/:platformType", requireRole(authService, "ADMIN"), (request, response) => {
    try {
      const result = dao.upsert({ ...request.body, platformType: request.params["platformType"] });
      onPlatformChanged?.();
      response.json(sanitize(result));
    } catch (error) {
      response.status(400).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  router.delete("/admin/platforms/:platformType", requireRole(authService, "ADMIN"), (request, response) => {
    const configs = dao.getByType(request.params["platformType"] as "youtube" | "facebook");
    for (const c of configs) dao.delete(c.id);
    onPlatformChanged?.();
    response.status(204).end();
  });

  // ── Platform settings (ADMIN + AvPowerUser can update privacy) ────────────

  router.patch("/platforms/:platformType/settings", requireRole(authService, "AvPowerUser"), (request, response) => {
    const platformType = request.params["platformType"] as "youtube" | "facebook";
    const configs = dao.getByType(platformType);
    if (configs.length === 0) {
      response.status(404).json({ error: "Platform not configured" });
      return;
    }
    const existing = configs[0]!;
    const { privacy } = request.body as { privacy?: string };
    // Per-platform check: a Facebook value saved as the YouTube default would prefill a choice YouTube rejects.
    if (privacy !== undefined && !isValidPlatformPrivacy(platformType, privacy)) {
      response.status(400).json({ error: "Invalid privacy value" });
      return;
    }
    const metadata = { ...existing.metadata, ...(privacy !== undefined ? { privacy } : {}) };
    const updated = dao.updateMetadata(platformType, metadata);
    if (!updated) {
      response.status(404).json({ error: "Platform not configured" });
      return;
    }
    logger.info("Platform default privacy updated", { userId: request.jwtPayload!.sub, context: { platformType, privacy: privacy ?? null } });
    // StreamingPlatformService copies platform config at load and sends the default to tablets as the
    // Manage Streams dropdown prefill. Reload so the new prefill reaches them without a restart.
    // (The default is only a prefill: a stream always uses the value chosen at start.)
    onPlatformChanged?.();
    response.json(sanitize(updated));
  });

  // ── Facebook Page selection (ADMIN only) ──────────────────────────────────

  router.post("/admin/platforms/facebook/select-page", requireRole(authService, "ADMIN"), (request, response) => {
    const configs = dao.getByType("facebook");
    if (configs.length === 0) {
      response.status(404).json({ error: "Facebook not configured" });
      return;
    }
    const existing = configs[0]!;
    const { pageId } = request.body as { pageId?: string };
    if (!pageId) {
      response.status(400).json({ error: "pageId required" });
      return;
    }

    // "user" means stream to the connected User profile
    if (pageId === "user") {
      const userId = existing.metadata["userId"] as string | undefined;
      const userName = existing.metadata["userName"] as string | undefined;
      dao.updateMetadata("facebook", { targetType: "user", userId, userName, privacy: "SELF" });
      onPlatformChanged?.();
      response.json(sanitize(dao.getByType("facebook")[0]!));
      return;
    }

    const pages = (existing.metadata["pages"] as Array<{ id: string; name: string; access_token: string }>) ?? [];
    const selected = pages.find((p) => p.id === pageId);
    if (!selected) {
      response.status(400).json({ error: "Invalid page selection" });
      return;
    }
    dao.updateMetadata("facebook", { targetType: "page", pageId: selected.id, pageName: selected.name });
    dao.updateTokens(existing.id, selected.access_token);
    onPlatformChanged?.();
    response.json(sanitize(dao.getByType("facebook")[0]!));
  });

  // ── Platform health (any authenticated role) ──────────────────────────────

  router.get("/platforms/health", (_request, response) => {
    const platforms = dao.getAll();
    response.json(platforms.map((p) => ({ platformType: p.platformType, enabled: p.enabled, healthy: !!p.accessToken })));
  });

  // ── OAuth state management helpers ────────────────────────────────────────

  router.post("/admin/platforms/:platformType/oauth-start", requireRole(authService, "ADMIN"), (request, response) => {
    const platformType = request.params["platformType"]!;
    const state = randomBytes(32).toString("hex");
    const target = (request.body as { target?: string } | undefined)?.target === "profile" ? "profile" : "page";
    database
      .prepare("INSERT INTO oauth_states (state, platformType, createdAt, target) VALUES (?, ?, ?, ?)")
      .run(state, platformType, new Date().toISOString(), target);

    // APP_URL configures where OAuth providers redirect after authorization.
    // Defaults to https://localhost/api/auth/callback (direct to local Caddy).
    // When using an OAuth relay (public domain that 302-redirects to the local
    // system), set APP_URL to the relay path (e.g., https://your-domain.com/oauth).
    // The backend appends /youtube or /facebook automatically.
    const appUrl = process.env["APP_URL"] ?? "https://localhost/api/auth/callback";

    let authUrl: string;
    if (platformType === "youtube") {
      const clientId = process.env["YOUTUBE_CLIENT_ID"] ?? "";
      const redirectUri = encodeURIComponent(`${appUrl}/youtube`);
      authUrl = `https://accounts.google.com/o/oauth2/v2/auth?client_id=${clientId}&redirect_uri=${redirectUri}&response_type=code&scope=https://www.googleapis.com/auth/youtube&state=${state}&access_type=offline&prompt=consent`;
    } else {
      const appId = process.env["FACEBOOK_APP_ID"] ?? "";
      const redirectUri = encodeURIComponent(`${appUrl}/facebook`);
      // Facebook Login for Business ignores `scope` and takes its permissions and Page assets from a
      // Configuration (config_id). When FACEBOOK_CONFIG_ID is set, use it for Page connections.
      // Otherwise request scopes directly. `pages_show_list` is mandatory for GET /me/accounts to
      // return Pages; without it the list is empty and the callback cannot find any Page.
      const configId = process.env["FACEBOOK_CONFIG_ID"];
      const scopes = target === "profile" ? "publish_video" : "publish_video,pages_show_list,pages_manage_posts,pages_read_engagement";
      const permissionParam = target === "page" && configId ? `config_id=${encodeURIComponent(configId)}` : `scope=${scopes}`;
      authUrl = `https://www.facebook.com/v25.0/dialog/oauth?client_id=${appId}&redirect_uri=${redirectUri}&state=${state}&${permissionParam}`;
    }

    if (!authUrl.includes("client_id=&") && authUrl.includes("client_id=")) {
      response.json({ state, authUrl });
    } else {
      response.status(400).json({ error: `${platformType === "youtube" ? "YOUTUBE_CLIENT_ID" : "FACEBOOK_APP_ID"} not configured in .env` });
    }
  });

  return router;
}

function handleOAuthCallback(
  database: Database,
  platformType: string,
  state: string | undefined,
  code: string | undefined,
  response: { status: (n: number) => { json: (o: object) => void; end: () => void }; redirect: (url: string) => void },
  onPlatformChanged?: () => void,
): void {
  if (!state || !code) {
    response.redirect(`/admin/platforms/${platformType}?error=missing_params`);
    return;
  }

  const row = database.prepare("SELECT * FROM oauth_states WHERE state = ? AND platformType = ?").get(state, platformType) as
    { state: string; createdAt: string; target: string | null } | undefined;

  // Cleanup stale states
  const cutoff = new Date(Date.now() - OAUTH_STATE_TTL_MS).toISOString();
  database.prepare("DELETE FROM oauth_states WHERE createdAt < ?").run(cutoff);

  if (!row) {
    response.redirect(`/admin/platforms/${platformType}?error=invalid_state`);
    return;
  }

  if (new Date(row.createdAt).getTime() < Date.now() - OAUTH_STATE_TTL_MS) {
    database.prepare("DELETE FROM oauth_states WHERE state = ?").run(state);
    response.redirect(`/admin/platforms/${platformType}?error=expired`);
    return;
  }

  // Consume the state
  database.prepare("DELETE FROM oauth_states WHERE state = ?").run(state);

  logger.info(`OAuth callback received for ${platformType}`, { context: { code: code.slice(0, 8) + "..." } });

  // Exchange code for tokens
  void exchangeCodeForTokens(database, platformType, code, onPlatformChanged, row.target === "profile" ? "profile" : "page").then((success) => {
    if (success) {
      response.redirect(`/admin/platforms/${platformType}?connected=true`);
    } else {
      response.redirect(`/admin/platforms/${platformType}?error=token_exchange_failed`);
    }
  });
}

async function exchangeCodeForTokens(
  database: Database,
  platformType: string,
  code: string,
  onPlatformChanged?: () => void,
  target: "page" | "profile" = "page",
): Promise<boolean> {
  try {
    const dao = new PlatformConfigDao(database);
    const appUrl = process.env["APP_URL"] ?? "https://localhost/api/auth/callback";
    let accessToken: string;
    let refreshToken: string | undefined;
    let tokenExpiresAt: string | undefined;
    let label: string;
    let metadata: Record<string, unknown> = {};

    if (platformType === "youtube") {
      const clientId = process.env["YOUTUBE_CLIENT_ID"] ?? "";
      const clientSecret = process.env["YOUTUBE_CLIENT_SECRET"] ?? "";
      const redirectUri = `${appUrl}/youtube`;

      const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, grant_type: "authorization_code" }),
      });

      if (!tokenRes.ok) {
        logger.error("YouTube token exchange failed", { context: { status: tokenRes.status } });
        return false;
      }

      const tokenData = (await tokenRes.json()) as { access_token: string; refresh_token?: string; expires_in?: number };
      accessToken = tokenData.access_token;
      refreshToken = tokenData.refresh_token;
      tokenExpiresAt = tokenData.expires_in ? new Date(Date.now() + tokenData.expires_in * 1000).toISOString() : undefined;
      label = "YouTube";

      // Fetch channel info
      let channelTitle = "";
      try {
        const channelRes = await fetch("https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true", {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (channelRes.ok) {
          const channelData = (await channelRes.json()) as { items?: Array<{ snippet?: { title?: string } }> };
          channelTitle = channelData.items?.[0]?.snippet?.title ?? "";
        }
      } catch {
        // Non-fatal — channel name is informational only
      }

      metadata = { privacy: "unlisted", ...(channelTitle ? { channelTitle } : {}) };
    } else {
      const appId = process.env["FACEBOOK_APP_ID"] ?? "";
      const appSecret = process.env["FACEBOOK_APP_SECRET"] ?? "";
      const redirectUri = `${appUrl}/facebook`;

      const tokenRes = await fetch(
        `https://graph.facebook.com/v25.0/oauth/access_token?client_id=${appId}&client_secret=${appSecret}&redirect_uri=${encodeURIComponent(redirectUri)}&code=${code}`,
      );

      if (!tokenRes.ok) {
        logger.error("Facebook token exchange failed", { context: { status: tokenRes.status } });
        return false;
      }

      const tokenData = (await tokenRes.json()) as { access_token: string; expires_in?: number };
      accessToken = tokenData.access_token;
      tokenExpiresAt = tokenData.expires_in ? new Date(Date.now() + tokenData.expires_in * 1000).toISOString() : undefined;
      label = "Facebook";

      // Fetch Pages the user manages and user info
      try {
        const meRes = await fetch(`https://graph.facebook.com/v25.0/me?fields=id,name&access_token=${accessToken}`);
        const meData = meRes.ok ? ((await meRes.json()) as { id?: string; name?: string }) : {};

        // Log what Facebook actually granted. A missing pages_show_list (or a Login for Business
        // configuration without Page assets) yields an empty Page list with no error, which is
        // otherwise indistinguishable from "user has no Pages".
        try {
          const permsRes = await fetch(`https://graph.facebook.com/v25.0/me/permissions?access_token=${accessToken}`);
          const permsData = (await permsRes.json()) as { data?: Array<{ permission: string; status: string }> };
          logger.info("Facebook granted permissions", {
            context: { target, permissions: (permsData.data ?? []).map((p) => `${p.permission}:${p.status}`) },
          });
        } catch {
          // Diagnostic only
        }

        let pages: Array<{ id: string; name: string; access_token: string }> = [];
        try {
          const pagesRes = await fetch(`https://graph.facebook.com/v25.0/me/accounts?access_token=${accessToken}`);
          const pagesData = (await pagesRes.json()) as {
            data?: Array<{ id: string; name: string; access_token: string }>;
            error?: { message: string; code: number };
          };
          pages = pagesRes.ok ? (pagesData.data ?? []) : [];
          logger.info("Facebook Pages lookup", {
            context: { target, httpStatus: pagesRes.status, pageCount: pages.length, ...(pagesData.error && { error: pagesData.error }) },
          });
        } catch (error) {
          logger.warn("Facebook Pages lookup failed", { context: { error: String(error) } });
        }

        // /me/accounts is empty when the Page is owned by a Business Portfolio rather than through a
        // direct Page role. The Pages the user ticked in the login dialog are still listed as
        // granular scope targets on the token, so fall back to reading those Pages directly.
        if (target === "page" && pages.length === 0) {
          pages = await fetchPagesFromGranularScopes(appId, appSecret, accessToken);
        }

        if (target === "profile") {
          // Explicit profile request. Privacy defaults to "SELF" (only the admin can see it).
          metadata = { targetType: "user", userId: meData.id, userName: meData.name, privacy: "SELF" };
        } else if (pages.length === 1) {
          // Auto-select the single Page
          accessToken = pages[0]!.access_token;
          metadata = { targetType: "page", pageId: pages[0]!.id, pageName: pages[0]!.name };
          tokenExpiresAt = undefined;
        } else if (pages.length > 1) {
          // Store pages list + user info for frontend selection
          metadata = {
            targetType: "pending",
            userId: meData.id,
            userName: meData.name,
            pages: pages.map((p) => ({ id: p.id, name: p.name, access_token: p.access_token })),
          };
        } else {
          // A Page was requested but none came back. Falling back to the profile here is what made
          // streams silently go to the personal profile; fail so the admin sees the real problem.
          logger.error("Facebook connect requested a Page but no Pages were returned", { context: { target } });
          return false;
        }
      } catch {
        // Could not read the Facebook account at all; do not guess a target.
        logger.error("Facebook account lookup failed");
        return false;
      }
    }

    dao.upsert({
      platformType: platformType as "youtube" | "facebook",
      label,
      accessToken,
      ...(refreshToken !== undefined && { refreshToken }),
      ...(tokenExpiresAt !== undefined && { tokenExpiresAt }),
      metadata,
      enabled: true,
    });
    logger.info(`${platformType} OAuth tokens saved successfully`);
    onPlatformChanged?.();
    return true;
  } catch (error) {
    logger.error(`${platformType} token exchange error`, { context: { error: String(error) } });
    return false;
  }
}

/**
 * Resolves Pages granted in the login dialog via the token's granular scopes (/debug_token), then
 * reads each Page's own access token. Logs the granular scopes so a "nothing selected in the
 * dialog" case can be told apart from a "selected but not readable" case.
 */
async function fetchPagesFromGranularScopes(
  appId: string,
  appSecret: string,
  userToken: string,
): Promise<Array<{ id: string; name: string; access_token: string }>> {
  const pages: Array<{ id: string; name: string; access_token: string }> = [];
  try {
    const debugRes = await fetch(
      `https://graph.facebook.com/v25.0/debug_token?input_token=${encodeURIComponent(userToken)}&access_token=${encodeURIComponent(`${appId}|${appSecret}`)}`,
    );
    const debugData = (await debugRes.json()) as {
      data?: { granular_scopes?: Array<{ scope: string; target_ids?: string[] }> };
      error?: { message: string; code: number };
    };
    const granular = debugData.data?.granular_scopes ?? [];
    logger.info("Facebook token granular scopes", { context: { httpStatus: debugRes.status, granular, ...(debugData.error && { error: debugData.error }) } });

    const pageIds = new Set<string>();
    for (const entry of granular) {
      if (entry.scope.startsWith("pages_")) entry.target_ids?.forEach((id) => pageIds.add(id));
    }
    for (const id of pageIds) {
      const pageRes = await fetch(`https://graph.facebook.com/v25.0/${id}?fields=id,name,access_token&access_token=${encodeURIComponent(userToken)}`);
      const page = (await pageRes.json()) as { id?: string; name?: string; access_token?: string; error?: { message: string; code: number } };
      if (pageRes.ok && page.id && page.access_token) {
        pages.push({ id: page.id, name: page.name ?? page.id, access_token: page.access_token });
      } else {
        logger.warn("Facebook Page read failed", { context: { pageId: id, httpStatus: pageRes.status, error: page.error } });
      }
    }
  } catch (error) {
    logger.warn("Facebook granular scope lookup failed", { context: { error: String(error) } });
  }
  return pages;
}

// Strip sensitive fields from platform config before sending to client
function sanitize(config: PlatformConfig): Record<string, unknown> {
  const { accessToken: _a, refreshToken: _r, ...safe } = config;
  return { ...safe, hasToken: !!_a };
}

// Cleanup stale OAuth states on startup
export function cleanupStaleOAuthStates(database: Database): void {
  const cutoff = new Date(Date.now() - OAUTH_STATE_TTL_MS).toISOString();
  const result = database.prepare("DELETE FROM oauth_states WHERE createdAt < ?").run(cutoff);
  if (result.changes > 0) {
    logger.info(`Cleaned up ${result.changes} stale OAuth state(s)`);
  }
}
