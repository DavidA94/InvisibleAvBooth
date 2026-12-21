// Admin camera range discovery (camera device form "Discover" buttons).
//
// Mounted at /api/admin/cameras/discover. It opens an ad-hoc VISCA connection to an IP:port that may not
// be a saved camera yet (the admin is filling in the form), so it calls CameraService.discoverRange
// directly instead of going through a camera instance.
//
// ADMIN only: the sweep physically moves the camera head for up to a minute. Before this router was
// extracted from app.ts the route only required login, so any volunteer could trigger it. The only
// caller is the admin device form, which is already ADMIN-only.
//
// Mounted at its own path, so the literal "discover" segment never collides with the
// /api/admin/cameras/:cameraId/presets router.

import { Router } from "express";
import type { Request, Response } from "express";
import type { AuthService } from "../services/authService.js";
import type { CameraService } from "../camera/CameraService.js";
import { requireRole } from "../middleware/auth.js";
import { logger } from "../logger.js";

const AXES = ["pan", "tilt", "zoom", "focus"] as const;
type Axis = (typeof AXES)[number];

function isAxis(value: string): value is Axis {
  return (AXES as readonly string[]).includes(value);
}

export function createCameraDiscoveryRouter(authService: AuthService, cameraService: CameraService): Router {
  const router = Router();
  const adminOnly = requireRole(authService, "ADMIN");

  // GET /api/admin/cameras/discover/:axis?ip=…&port=…
  router.get("/:axis", adminOnly, async (request: Request, response: Response): Promise<void> => {
    const axis = request.params["axis"] as string;
    const ip = request.query["ip"] as string | undefined;
    const port = request.query["port"] as string | undefined;
    if (!isAxis(axis)) {
      response.status(400).json({ error: "Invalid axis. Must be pan, tilt, zoom, or focus." });
      return;
    }
    if (!ip || !port) {
      response.status(400).json({ error: "Query params ip and port are required." });
      return;
    }
    logger.info("Camera range discovery started", { userId: request.jwtPayload!.sub, context: { ip, port, axis } });
    const result = await cameraService.discoverRange(ip, Number(port), axis);
    if (!result.success) {
      response.status(result.status ?? 500).json({ error: result.error });
      return;
    }
    response.json(result.value);
  });

  return router;
}
