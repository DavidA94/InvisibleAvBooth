/**
 * StreamingPlatformService — orchestrator for multi-platform streaming.
 *
 * Manages the platform state machine, broadcast lifecycle, health polling,
 * and token management. All platform API calls and OBS stream control flow
 * through this service.
 *
 * Dependencies are injected via constructor for testability.
 */
import {
  BUS_PLATFORM_STATE_CHANGED,
  BUS_PLATFORM_HEALTH_UPDATED,
  BUS_PLATFORM_READINESS_CHANGED,
  BUS_FORWARDER_EXITED,
  BUS_RELAY_STATE_CHANGED,
} from "../eventBus/types.js";
import { eventBus } from "../eventBus/eventBus.js";
import { logger } from "../logger.js";
import { isValidPlatformPrivacy } from "@invisible-av-booth/shared";
import type { StreamingPlatformClient, BroadcastInfo } from "../platforms/platformClient.js";
import { YouTubeClient } from "../platforms/youtubeClient.js";
import { FacebookClient } from "../platforms/facebookClient.js";
import type { PlatformConfigDao } from "../platforms/platformConfigDao.js";
import type { RelayService } from "./relayService.js";
import type { ObsService } from "./obsService.js";
import type { SessionManifestService } from "./sessionManifestService.js";
import type { PlatformStatus, PlatformStreamState, PlatformHealthSummary, PlatformConfig, RelayState } from "../gateway/modules/platform/types.js";

// ── Valid state transitions per design doc ───────────────────────────────────

const VALID_TRANSITIONS: Record<PlatformStatus, readonly PlatformStatus[]> = {
  idle: ["starting"],
  starting: ["streaming", "error"],
  streaming: ["stopping", "no_source", "error"],
  stopping: ["idle"],
  no_source: ["recovering", "error"],
  recovering: ["streaming", "error"],
  error: ["starting"],
};

/**
 * Starting value for the privacy dropdown when an admin has not stored a (valid) default.
 * Chosen as the safest audience for each platform. Used to PREFILL the dropdown only; it is never
 * applied to a broadcast. Every start must carry an explicit choice (see _resolvePrivacy).
 */
const SAFE_PREFILL_PRIVACY: Readonly<Record<string, string>> = { youtube: "unlisted", facebook: "SELF" };

const STOP_TIMEOUT_MS = 30_000;
const OBS_START_TIMEOUT_MS = 10_000;
const HEALTH_POLL_INTERVAL_MS = 20_000;
const RECOVERY_WAIT_MS = 2_000;
const RECOVERY_VERIFY_MS = 5_000;
const HEALTH_FAILURE_THRESHOLD = 3;

export interface PlatformEntry {
  config: PlatformConfig;
  client: StreamingPlatformClient;
  state: PlatformStreamState;
  broadcastId: string | undefined;
  rtmpUrl: string | undefined;
  /**
   * Privacy the current broadcast was created with (what the operator chose at start).
   * Kept so the UI shows what is really on air. Cleared when the platform returns to idle or
   * errors, so the next stream never inherits it.
   */
  broadcastPrivacy: string | undefined;
  healthFailureCount: number;
}

export class StreamingPlatformService {
  private readonly platforms = new Map<string, PlatformEntry>();
  private operationInProgress = false;
  private healthPollTimer: ReturnType<typeof setInterval> | null = null;
  private tokenRefreshTimer: ReturnType<typeof setInterval> | null = null;
  private obsStartMutex: Promise<{ success: boolean }> | null = null;

  private readonly handleForwarderExited: (payload: { platformId: string; code: number | null; lastStderr: string[] }) => void;
  private readonly handleRelayStateChanged: (payload: RelayState) => void;

  constructor(
    private readonly platformClients: Map<string, StreamingPlatformClient>,
    private readonly relayService: RelayService,
    private readonly obsService: ObsService,
    private readonly manifestService: SessionManifestService,
    private readonly platformConfigDao: PlatformConfigDao,
  ) {
    this.handleForwarderExited = (payload) => {
      if (payload.lastStderr.length > 0) {
        logger.warn(`FFmpeg stderr for ${payload.platformId}`, { context: { lastLines: payload.lastStderr.slice(-5) } });
      }
      void this.onForwarderExited(payload.platformId);
    };
    this.handleRelayStateChanged = (payload) => {
      this.onRelayStateChanged(payload);
    };

    eventBus.subscribe(BUS_FORWARDER_EXITED, this.handleForwarderExited);
    eventBus.subscribe(BUS_RELAY_STATE_CHANGED, this.handleRelayStateChanged);

    this.loadPlatforms();
  }

  // ── Public API ─────────────────────────────────────────────────────────────

  /** Reload platforms from the database. Called after admin CRUD operations. */
  reloadPlatforms(): void {
    this.platforms.clear();
    this.loadPlatforms();
    eventBus.emit(BUS_PLATFORM_READINESS_CHANGED, { platforms: this.getPlatformHealth() });
  }

  getPlatformStates(): Map<string, PlatformStreamState> {
    const result = new Map<string, PlatformStreamState>();
    for (const [id, entry] of this.platforms) {
      result.set(id, { ...entry.state });
    }
    return result;
  }

  getPlatformHealth(): PlatformHealthSummary[] {
    return [...this.platforms.values()].map((entry) => ({
      platformType: entry.config.platformType,
      label: entry.config.label,
      healthy: entry.state.status !== "error",
      ...this._privacySummary(entry.config, entry.broadcastPrivacy),
    }));
  }

  /**
   * The value the Manage Streams dropdown should be prefilled with for a platform, or undefined if the
   * platform has no privacy choice. This is the admin's stored default; it is NOT used when starting a stream.
   */
  getDefaultPrivacy(platformType: string): string | undefined {
    for (const entry of this.platforms.values()) {
      if (entry.config.platformType === platformType) return this._prefillPrivacy(entry.config);
    }
    return undefined;
  }

  /**
   * @param privacyByPlatform The privacy the operator chose for each platform type that has a privacy
   *   choice (YouTube, Facebook profiles). Required for those platforms: the stored admin default is never
   *   used to fill a missing value. Entries for platforms that are not starting are ignored.
   */
  async startAll(privacyByPlatform: Record<string, string> = {}): Promise<void> {
    this.assertNotBusy();
    this.operationInProgress = true;
    try {
      const { interpolatedStreamTitle, interpolatedDescription } = this.manifestService.getInterpolated();
      const entries = [...this.platforms.entries()].filter(([, e]) => e.config.enabled && e.state.status === "idle");
      if (entries.length === 0) return;

      // Validate before any state change so a bad or missing value cannot leave some platforms stuck in "starting".
      const resolvedPrivacy = new Map<string, string | undefined>();
      for (const [id, entry] of entries) {
        resolvedPrivacy.set(id, this._resolvePrivacy(entry, privacyByPlatform[entry.config.platformType]));
      }

      for (const [id] of entries) {
        this._transitionPlatform(id, "starting", "Creating broadcast…");
      }

      // Steps (a)+(b): create broadcasts in parallel
      const results = await Promise.allSettled(
        entries.map(async ([id, entry]): Promise<{ platformId: string; broadcast: BroadcastInfo }> => {
          const privacy = resolvedPrivacy.get(id);
          const broadcast = await entry.client.createBroadcast(interpolatedStreamTitle, interpolatedDescription, privacy);
          entry.broadcastPrivacy = privacy;
          return { platformId: id, broadcast };
        }),
      );

      const successful: Array<{ platformId: string; broadcast: BroadcastInfo }> = [];
      for (let i = 0; i < results.length; i++) {
        const result = results[i]!;
        const [id] = entries[i]!;
        if (result.status === "fulfilled") {
          successful.push(result.value);
          const entry = this.platforms.get(id);
          if (entry) {
            entry.broadcastId = result.value.broadcast.broadcastId;
            entry.rtmpUrl = result.value.broadcast.rtmpUrl;
          }
        } else {
          const message = result.reason instanceof Error ? result.reason.message : String(result.reason);
          this._transitionPlatform(id, "error", message);
        }
      }

      if (successful.length === 0) return;

      // Step (c): ensure OBS is streaming to relay (shared mutex, Property 22)
      const obsResult = await this.ensureObsStreamingToRelay();
      if (!obsResult.success) {
        for (const { platformId, broadcast } of successful) {
          this._endBroadcastBestEffort(platformId, broadcast.broadcastId);
          this._transitionPlatform(platformId, "error", "Could not start OBS stream");
        }
        return;
      }

      // Step (d): start forwarders
      for (const { platformId } of successful) {
        const entry = this.platforms.get(platformId);
        if (entry?.rtmpUrl) {
          this.relayService.startForwarder(platformId, entry.rtmpUrl);
        }
        this._transitionPlatform(platformId, "streaming");
      }

      this.startHealthPolling();
    } finally {
      this.operationInProgress = false;
      this.obsStartMutex = null;
    }
  }

  /** @param privacy The operator's choice for this broadcast. Required when the platform has a privacy choice. */
  async startPlatform(platformType: string, privacy?: string): Promise<void> {
    this.assertNotBusy();
    this.operationInProgress = true;
    try {
      const [id, entry] = this.findEntryByTypeOrThrow(platformType);
      const resolvedPrivacy = this._resolvePrivacy(entry, privacy);

      // Best-effort cleanup if restarting from error (Property 30)
      if (entry.state.status === "error" && entry.broadcastId) {
        this._endBroadcastBestEffort(id, entry.broadcastId);
      }

      this._transitionPlatform(id, "starting", "Creating broadcast…");

      const { interpolatedStreamTitle, interpolatedDescription } = this.manifestService.getInterpolated();

      try {
        const broadcast = await entry.client.createBroadcast(interpolatedStreamTitle, interpolatedDescription, resolvedPrivacy);
        entry.broadcastPrivacy = resolvedPrivacy;
        entry.broadcastId = broadcast.broadcastId;
        entry.rtmpUrl = broadcast.rtmpUrl;
      } catch (error: unknown) {
        this._transitionPlatform(id, "error", error instanceof Error ? error.message : String(error));
        return;
      }

      const obsResult = await this.ensureObsStreamingToRelay();
      if (!obsResult.success) {
        if (entry.broadcastId) this._endBroadcastBestEffort(id, entry.broadcastId);
        this._transitionPlatform(id, "error", "Could not start OBS stream");
        return;
      }

      if (entry.rtmpUrl) {
        this.relayService.startForwarder(id, entry.rtmpUrl);
      }
      this._transitionPlatform(id, "streaming");
      this.startHealthPolling();
    } finally {
      this.operationInProgress = false;
      this.obsStartMutex = null;
    }
  }

  async stopAll(): Promise<void> {
    this.assertNotBusy();
    this.operationInProgress = true;
    try {
      const active = [...this.platforms.entries()].filter(
        ([, e]) => e.state.status === "streaming" || e.state.status === "no_source" || e.state.status === "recovering",
      );

      for (const [id] of active) {
        this._transitionPlatform(id, "stopping", "Stopping…");
      }

      await Promise.allSettled(active.map(([id, entry]) => this.stopSinglePlatform(id, entry)));

      this.stopHealthPolling();
      await this.checkAllIdle();
    } finally {
      this.operationInProgress = false;
    }
  }

  async stopPlatform(platformType: string): Promise<void> {
    this.assertNotBusy();
    this.operationInProgress = true;
    try {
      const [id, entry] = this.findEntryByTypeOrThrow(platformType);
      this._transitionPlatform(id, "stopping", "Stopping…");
      await this.stopSinglePlatform(id, entry);
      await this.checkAllIdle();
    } finally {
      this.operationInProgress = false;
    }
  }

  async validateTokensOnStartup(): Promise<void> {
    const configs = this.platformConfigDao.getAll().filter((c) => c.enabled);
    const summaries: PlatformHealthSummary[] = [];

    for (const config of configs) {
      const client = this.platformClients.get(config.platformType) ?? this.createClient(config);
      if (!client) continue;

      let healthy = false;

      // For YouTube: refresh proactively if token is expired or within 5 minutes of expiry
      if (config.platformType === "youtube" && this.isTokenExpiredOrExpiring(config.tokenExpiresAt)) {
        healthy = await this.attemptTokenRefresh(config, client);
      } else {
        try {
          healthy = await client.validateToken();
        } catch {
          healthy = false;
        }

        // If validation failed, try refreshing (token may have just expired)
        if (!healthy && config.platformType === "youtube") {
          healthy = await this.attemptTokenRefresh(config, client);
        }
      }

      if (!healthy) {
        logger.warn(`Token validation failed for ${config.label}`, {
          context: { platformType: config.platformType },
        });
      }

      summaries.push({
        platformType: config.platformType,
        label: config.label,
        healthy,
        ...this._privacySummary(config, undefined),
      });
    }

    eventBus.emit(BUS_PLATFORM_READINESS_CHANGED, { platforms: summaries });

    // Start background timer to check token expiry every 60 seconds
    this.startTokenRefreshTimer();
  }

  destroy(): void {
    this.stopHealthPolling();
    this.stopTokenRefreshTimer();
    eventBus.unsubscribe(BUS_FORWARDER_EXITED, this.handleForwarderExited);
    eventBus.unsubscribe(BUS_RELAY_STATE_CHANGED, this.handleRelayStateChanged);
  }

  // ── Token refresh ─────────────────────────────────────────────────────────

  private isTokenExpiredOrExpiring(tokenExpiresAt: string | null): boolean {
    if (!tokenExpiresAt) return false;
    const expiresAt = new Date(tokenExpiresAt).getTime();
    const fiveMinutesFromNow = Date.now() + 5 * 60 * 1000;
    return expiresAt <= fiveMinutesFromNow;
  }

  private async attemptTokenRefresh(config: PlatformConfig, client: StreamingPlatformClient): Promise<boolean> {
    try {
      const tokenInfo = await client.refreshToken();
      this.platformConfigDao.updateTokens(config.id, tokenInfo.accessToken, tokenInfo.refreshToken, tokenInfo.expiresAt);
      logger.info(`Token refreshed for ${config.label}`);
      return true;
    } catch (error) {
      logger.warn(`Token refresh failed for ${config.label}`, {
        context: { error: error instanceof Error ? error.message : String(error) },
      });
      return false;
    }
  }

  private startTokenRefreshTimer(): void {
    if (this.tokenRefreshTimer) return;
    this.tokenRefreshTimer = setInterval(() => {
      void this.checkAndRefreshTokens();
    }, 60_000);
  }

  private stopTokenRefreshTimer(): void {
    if (this.tokenRefreshTimer) {
      clearInterval(this.tokenRefreshTimer);
      this.tokenRefreshTimer = null;
    }
  }

  private async checkAndRefreshTokens(): Promise<void> {
    const configs = this.platformConfigDao.getAll().filter((c) => c.enabled && c.platformType === "youtube");
    for (const config of configs) {
      if (this.isTokenExpiredOrExpiring(config.tokenExpiresAt)) {
        const client = this.platformClients.get(config.platformType) ?? this.createClient(config);
        if (!client) continue;
        const success = await this.attemptTokenRefresh(config, client);
        if (!success) {
          eventBus.emit(BUS_PLATFORM_READINESS_CHANGED, {
            platforms: this.getPlatformHealth(),
          });
        }
      }
    }
  }

  /** Whether the operator must choose a privacy to start this platform. Facebook Pages cannot (always public). */
  private _requiresPrivacy(config: PlatformConfig): boolean {
    if (config.platformType === "youtube") return true;
    return config.platformType === "facebook" && config.metadata["targetType"] === "user";
  }

  /** Dropdown prefill: the stored admin default if it is valid for the platform, else the safest value. */
  private _prefillPrivacy(config: PlatformConfig): string | undefined {
    if (!this._requiresPrivacy(config)) return undefined;
    const stored = config.metadata["privacy"];
    if (typeof stored === "string" && isValidPlatformPrivacy(config.platformType, stored)) return stored;
    return SAFE_PREFILL_PRIVACY[config.platformType];
  }

  /** Privacy fields of a health summary: what is on air if live, otherwise the dropdown prefill. */
  private _privacySummary(config: PlatformConfig, broadcastPrivacy: string | undefined): Pick<PlatformHealthSummary, "privacy" | "privacyRequired"> {
    const privacy = broadcastPrivacy ?? this._prefillPrivacy(config);
    return { privacyRequired: this._requiresPrivacy(config), ...(privacy !== undefined ? { privacy } : {}) };
  }

  /**
   * Validates the operator's privacy choice for a new broadcast and returns it.
   *
   * Why there is no fallback to the admin default: the default exists only to prefill the dropdown.
   * A stream that silently used it is how a volunteer picked "Public" and went live "Unlisted".
   * So a platform with a privacy choice must receive an explicit, valid value, and a platform
   * without one (Facebook Pages) must not receive one. Throws before anything starts.
   */
  _resolvePrivacy(entry: PlatformEntry, requested: string | undefined): string | undefined {
    const { platformType, label } = entry.config;
    if (!this._requiresPrivacy(entry.config)) {
      if (requested !== undefined) throw new Error(`${label} does not support choosing privacy`);
      return undefined;
    }
    if (requested === undefined || requested === null || requested === "") {
      throw new Error(`Choose a privacy setting to start ${label}`);
    }
    if (!isValidPlatformPrivacy(platformType, requested)) {
      throw new Error(`Invalid privacy "${String(requested)}" for ${platformType}`);
    }
    logger.info(`Starting ${label} with privacy ${requested}`, { context: { platformType, privacy: requested } });
    return requested;
  }

  // ── State machine ─────────────────────────────────────────────────────────

  _transitionPlatform(platformId: string, newStatus: PlatformStatus, statusMessage?: string): void {
    const entry = this.platforms.get(platformId);
    if (!entry) return;

    const current = entry.state.status;
    if (!VALID_TRANSITIONS[current].includes(newStatus)) {
      logger.warn(`Invalid platform state transition: ${current} → ${newStatus}`, { context: { platformId } });
      return;
    }

    entry.state = { status: newStatus, ...(statusMessage !== undefined ? { statusMessage } : {}) };

    logger.info(`Platform ${platformId}: ${current} → ${newStatus}`, { context: { platformId, statusMessage } });
    eventBus.emit(BUS_PLATFORM_STATE_CHANGED, { platformId, platformType: entry.config.platformType, state: { ...entry.state } });

    // The override belongs to one stream. Drop it when the stream is over, and tell clients
    // whenever the privacy that is on air (or no longer on air) changes.
    if (newStatus === "idle" || newStatus === "error") entry.broadcastPrivacy = undefined;
    if (newStatus === "idle" || newStatus === "error" || newStatus === "streaming") {
      eventBus.emit(BUS_PLATFORM_READINESS_CHANGED, { platforms: this.getPlatformHealth() });
    }
  }

  // ── OBS start mutex (Property 22) ─────────────────────────────────────────

  private ensureObsStreamingToRelay(): Promise<{ success: boolean }> {
    if (this.obsStartMutex) return this.obsStartMutex;

    this.obsStartMutex = (async (): Promise<{ success: boolean }> => {
      // Already streaming and connected to relay — no work needed
      if (this.obsService.getState().streaming && this.relayService.getRelayState().obsConnected) {
        return { success: true };
      }

      const timeout = new Promise<{ success: false }>((resolve) => {
        setTimeout(() => resolve({ success: false }), OBS_START_TIMEOUT_MS);
      });

      const start = (async (): Promise<{ success: boolean }> => {
        // Start OBS stream (idempotent — OBS ignores if already streaming)
        const result = await this.obsService.startStream();
        if (!result.success) return { success: false };

        // Wait for OBS to actually connect to the relay
        if (this.relayService.getRelayState().obsConnected) return { success: true };

        return new Promise<{ success: boolean }>((resolve) => {
          const handler = (state: RelayState): void => {
            if (state.obsConnected) {
              eventBus.unsubscribe(BUS_RELAY_STATE_CHANGED, handler);
              resolve({ success: true });
            }
          };
          eventBus.subscribe(BUS_RELAY_STATE_CHANGED, handler);
        });
      })();

      return Promise.race([start, timeout]);
    })();

    return this.obsStartMutex;
  }

  // ── Stop helpers ───────────────────────────────────────────────────────────

  private async stopSinglePlatform(platformId: string, entry: PlatformEntry): Promise<void> {
    const work = async (): Promise<void> => {
      this.relayService.stopForwarder(platformId);
      if (entry.broadcastId) {
        // Retry endBroadcast up to 3 times with exponential backoff (Req 7.4)
        const backoffDelays = [0, 2000, 4000, 8000]; // first attempt immediate, then 2s, 4s, 8s
        let success = false;
        for (let attempt = 0; attempt < 4; attempt++) {
          if (attempt > 0) {
            await new Promise((resolve) => setTimeout(resolve, backoffDelays[attempt]!));
          }
          try {
            await entry.client.endBroadcast(entry.broadcastId!);
            success = true;
            break;
          } catch (error: unknown) {
            logger.warn(`Failed to end broadcast for ${entry.config.label} (attempt ${attempt + 1}/4)`, {
              context: { platformId, error: error instanceof Error ? error.message : String(error) },
            });
          }
        }
        if (!success) {
          logger.warn(`All endBroadcast retries exhausted for ${entry.config.label} — broadcast may still be active`, { context: { platformId } });
        }
        entry.broadcastId = undefined;
        entry.rtmpUrl = undefined;
      }
    };

    const timeout = new Promise<void>((resolve) => {
      setTimeout(() => {
        logger.warn(`Stop timed out for ${platformId} after ${STOP_TIMEOUT_MS}ms`);
        resolve();
      }, STOP_TIMEOUT_MS);
    });

    await Promise.race([work(), timeout]);
    this._transitionPlatform(platformId, "idle");
  }

  _endBroadcastBestEffort(platformId: string, broadcastId: string): void {
    const entry = this.platforms.get(platformId);
    if (!entry) return;
    void entry.client.endBroadcast(broadcastId).catch((error: unknown) => {
      logger.warn(`Best-effort broadcast cleanup failed for ${platformId}`, {
        context: { broadcastId, error: error instanceof Error ? error.message : String(error) },
      });
    });
  }

  // ── Health polling ─────────────────────────────────────────────────────────

  private startHealthPolling(): void {
    if (this.healthPollTimer) return;
    this.healthPollTimer = setInterval(() => {
      void this.pollHealth();
    }, HEALTH_POLL_INTERVAL_MS);
  }

  private stopHealthPolling(): void {
    if (this.healthPollTimer) {
      clearInterval(this.healthPollTimer);
      this.healthPollTimer = null;
    }
  }

  private async pollHealth(): Promise<void> {
    for (const [id, entry] of this.platforms) {
      if (entry.state.status !== "streaming") continue;

      try {
        const health = await entry.client.pollHealth();
        entry.healthFailureCount = 0;
        const mapped = health.healthy ? ("good" as const) : ("bad" as const);
        eventBus.emit(BUS_PLATFORM_HEALTH_UPDATED, { platformId: id, health: mapped });
      } catch {
        entry.healthFailureCount++;
        if (entry.healthFailureCount >= HEALTH_FAILURE_THRESHOLD) {
          this._transitionPlatform(id, "error", `${entry.config.label} broadcast ended or unreachable`);
          eventBus.emit(BUS_PLATFORM_HEALTH_UPDATED, { platformId: id, health: "noData" });
        }
      }
    }
  }

  // ── EventBus handlers ─────────────────────────────────────────────────────

  private async onForwarderExited(platformId: string): Promise<void> {
    const entry = this.platforms.get(platformId);
    if (!entry) return;

    // Auto-recovery suppressed during No Source (Property 23)
    if (entry.state.status === "no_source") return;

    if (entry.state.status === "streaming") {
      logger.warn(`FFmpeg exited for ${platformId}, attempting recovery`);

      const backoffDelays = [RECOVERY_WAIT_MS, RECOVERY_WAIT_MS * 2, RECOVERY_WAIT_MS * 4]; // 2s, 4s, 8s
      const maxRetries = 3;

      for (let attempt = 0; attempt < maxRetries; attempt++) {
        const delay = backoffDelays[attempt] ?? backoffDelays[backoffDelays.length - 1]!;
        await new Promise((resolve) => setTimeout(resolve, delay));

        // Check if state changed while waiting (e.g., user stopped the stream)
        if (entry.state.status !== "streaming") return;

        if (entry.rtmpUrl) {
          this.relayService.startForwarder(platformId, entry.rtmpUrl);
        }

        await new Promise((resolve) => setTimeout(resolve, RECOVERY_VERIFY_MS));

        // Check state again after verify window
        if (entry.state.status !== "streaming") return;

        try {
          const health = await entry.client.pollHealth();
          if (health.healthy) {
            logger.info(`FFmpeg recovery succeeded for ${platformId} on attempt ${attempt + 1}`);
            return; // Recovery successful
          }
        } catch {
          // Health poll failed — continue to next retry
        }

        logger.warn(`FFmpeg recovery attempt ${attempt + 1}/${maxRetries} failed for ${platformId}`);
      }

      // All retries exhausted
      this._transitionPlatform(platformId, "error", `${entry.config.label} stream recovery failed`);
    }
  }

  private onRelayStateChanged(payload: RelayState): void {
    if (payload.running && !payload.obsConnected) {
      // OBS disconnected from relay
      const obsStoppedIntentionally = !this.obsService.getState().streaming;
      for (const [id, entry] of this.platforms) {
        if (entry.state.status === "streaming") {
          if (obsStoppedIntentionally) {
            // User stopped OBS externally — treat as a full stop
            this._transitionPlatform(id, "stopping", "OBS stopped — ending stream…");
            void this.stopSinglePlatform(id, entry).then(() => this.checkAllIdle());
          } else {
            // Unexpected disconnect — enter No Source for recovery
            this._transitionPlatform(id, "no_source", "No source — waiting for OBS…");
          }
        }
      }
    } else if (payload.running && payload.obsConnected) {
      // OBS reconnected → recover no_source platforms
      for (const [id, entry] of this.platforms) {
        if (entry.state.status === "no_source") {
          this._transitionPlatform(id, "recovering", "Verifying stream…");
          void this._recoverPlatform(id, entry);
        }
      }
    }
  }

  async _recoverPlatform(platformId: string, entry: PlatformEntry): Promise<void> {
    if (!entry.broadcastId) {
      this._transitionPlatform(platformId, "error", "Recovery failed — no broadcast to verify");
      return;
    }

    // Respawn forwarder if needed
    if (this.relayService.isForwarderAlive && !this.relayService.isForwarderAlive(platformId) && entry.rtmpUrl) {
      this.relayService.startForwarder(platformId, entry.rtmpUrl);
    }

    try {
      const health = await entry.client.pollHealth();
      if (health.healthy) {
        this._transitionPlatform(platformId, "streaming");
      } else {
        this._transitionPlatform(platformId, "error", `${entry.config.label} stream recovery failed`);
      }
    } catch {
      this._transitionPlatform(platformId, "error", `${entry.config.label} stream recovery failed`);
    }
  }

  // ── OBS stop when all idle (Req 7.7, Property 28) ─────────────────────────

  private async checkAllIdle(): Promise<void> {
    const activeStates: readonly PlatformStatus[] = ["streaming", "starting", "stopping", "no_source", "recovering"];
    const anyActive = [...this.platforms.values()].some((e) => activeStates.includes(e.state.status));

    if (!anyActive) {
      if (this.obsService.getState().streaming) {
        await this.obsService.stopStream();
      }
      this.stopHealthPolling();
    }
  }

  // ── Helpers ────────────────────────────────────────────────────────────────

  private loadPlatforms(): void {
    const configs = this.platformConfigDao.getAll().filter((c) => c.enabled);
    for (const config of configs) {
      const client = this.platformClients.get(config.platformType) ?? this.createClient(config);
      if (!client) continue;
      this.platforms.set(config.platformType, {
        config,
        client,
        state: { status: "idle" },
        broadcastId: undefined,
        rtmpUrl: undefined,
        broadcastPrivacy: undefined,
        healthFailureCount: 0,
      });
    }
  }

  private createClient(config: PlatformConfig): StreamingPlatformClient | null {
    try {
      switch (config.platformType) {
        case "youtube":
          return new YouTubeClient(config);
        case "facebook":
          return new FacebookClient(config);
        default:
          return null;
      }
    } catch (error) {
      logger.warn(`Failed to create client for ${config.label}`, { context: { error: error instanceof Error ? error.message : String(error) } });
      return null;
    }
  }

  private assertNotBusy(): void {
    if (this.operationInProgress) {
      throw new Error("A streaming operation is already in progress");
    }
  }

  private findEntryByTypeOrThrow(platformType: string): [string, PlatformEntry] {
    for (const [id, entry] of this.platforms) {
      if (entry.config.platformType === platformType) return [id, entry];
    }
    throw new Error(`Platform ${platformType} not found`);
  }
}
