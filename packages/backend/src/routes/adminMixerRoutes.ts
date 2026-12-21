// Admin mixer actions that are not preset CRUD: probe a mixer address, capture the live board as a
// preset payload, and apply a stored preset to the live board.
//
// Mounted at /api/admin/mixers. app.ts must mount this router BEFORE the
// /api/admin/mixers/:mixerId/presets CRUD router (adminMixerPresetRoutes). Two reasons:
//   - The literal "probe" segment must never be captured as a :mixerId.
//   - ".../presets/:presetId/apply" must be handled here, not swallowed by the CRUD router.
//
// All routes are ADMIN only, the same as preset CRUD. Apply reuses MixerService.activatePreset (the path the
// volunteer preset buttons use) so there is one code path for applying presets.

import { Router } from "express";
import type { Request, Response } from "express";
import type { AuthService } from "../services/authService.js";
import type { MixerService } from "../mixer/MixerService.js";
import { probeMixer } from "../mixer/osc/mixerProbe.js";
import { requireRole } from "../middleware/auth.js";

export function createAdminMixerRouter(authService: AuthService, mixerService: MixerService): Router {
  const router = Router();
  const adminOnly = requireRole(authService, "ADMIN");

  // POST /api/admin/mixers/probe — checks an address answers as an X Air before the admin saves it.
  router.post("/probe", adminOnly, async (request: Request, response: Response): Promise<void> => {
    const { host, port } = request.body as { host?: string; port?: number };
    // eslint-disable-next-line eqeqeq -- catch null/undefined but not 0
    if (!host || port == null) {
      response.status(400).json({ error: "host and port are required" });
      return;
    }
    response.json(await probeMixer(host, Number(port)));
  });

  // POST /api/admin/mixers/:mixerId/capture-preset — reads the current board into a MixerPresetPayload.
  router.post("/:mixerId/capture-preset", adminOnly, async (request: Request, response: Response): Promise<void> => {
    const mixerId = request.params["mixerId"] as string;
    try {
      const payload = await mixerService.capturePreset(mixerId);
      response.json({ ok: true, payload });
    } catch (error) {
      response.status(409).json({ ok: false, error: (error as Error).message });
    }
  });

  // POST /api/admin/mixers/:mixerId/presets/:presetId/apply — loads a preset onto the board as a starting
  // point for editing it ("Load" in the preset editor), instead of dialing the board in from scratch.
  router.post("/:mixerId/presets/:presetId/apply", adminOnly, async (request: Request, response: Response): Promise<void> => {
    const mixerId = request.params["mixerId"] as string;
    const presetId = request.params["presetId"] as string;
    const result = await mixerService.activatePreset(mixerId, presetId);
    if (result.ok) {
      response.json({ ok: true });
    } else {
      response.status(409).json({ ok: false, error: result.error });
    }
  });

  return router;
}
