import type { CameraPreset, CameraState } from "@invisible-av-booth/shared";

/**
 * Camera payloads for Playwright (testing steering: one typed factory per domain, happy path by default).
 */

/** A tiny valid JPEG (160x90) standing in for a preview frame. The camera widget scales it to fit its 16:9 box. */
export const PREVIEW_FRAME_JPEG_BASE64 =
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCABaAKADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDmaKKK7jlCiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACir9to2oXcCz29vvjbODvUZwcdzUv/CPat/z6/wDkRP8AGueWMw8W06iTXmjRUqjV1F/cZdFan/CPat/z6/8AkRP8aP8AhHtW/wCfX/yIn+NL67hv+fkfvQexqfyv7jLorU/4R7Vv+fX/AMiJ/jR/wj2rf8+v/kRP8aPruG/5+R+9B7Gp/K/uMuitT/hHtW/59f8AyIn+NMl0LU4YnlktsIilmPmLwB170LGYZuyqR+9B7Gp/K/uM6iiiukzCiiigAooooAKKKKACiiigAooooA1L/wD5AOlf9tv/AEIVl1qX/wDyAdK/7bf+hCsuubCfw3/il/6UzSr8XyX5IKKKK6TMKKKKACtTQ/8AmIf9eUn9Ky61ND/5iH/XlJ/SubGfwJfL8zSj8aMuiiiukzCiiigAooooAKKKKACiiigAooooA1L/AP5AOlf9tv8A0IVl1rJd6ZNptrbXouw9vv5hC4O457/hTf8AiQ/9RL/yHXBRquknFwe8uneTZvOKk001svyMuitT/iQ/9RL/AMh0f8SH/qJf+Q62+s/3JfcR7PzRl0Vqf8SH/qJf+Q6P+JD/ANRL/wAh0fWf7kvuD2fmjLrU0P8A5iH/AF5Sf0o/4kP/AFEv/IdSQ3ekWkVz9lF8ZJoGiHmBMDP0rHEVXUpuEYO78vMunFRldtGPRRRXeYBRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQB/9k=";

export function cameraPresetPayload(name: string, index: number, overrides: Partial<CameraPreset> = {}): CameraPreset {
  return {
    id: `preset-${index}`,
    name,
    sortOrder: index,
    storedOnCamera: false,
    cameraPresetSlot: null,
    pan: 0,
    tilt: 0,
    zoom: 0,
    focus: null,
    autoFocus: true,
    aiTracking: false,
    aiTilt: false,
    aiZoom: false,
    ...overrides,
  };
}

/** Three presets, the way a typical church would have them. */
export function defaultPresetPayloads(): CameraPreset[] {
  return ["Wide", "Pulpit", "Choir"].map((name, index) => cameraPresetPayload(name, index));
}

/** A connected PTZ camera with pan, tilt, zoom and focus, VISCA up, and three presets. */
export function cameraStatePayload(overrides: Partial<CameraState> = {}): CameraState {
  return {
    cameraId: "cam1",
    label: "Main",
    connected: true,
    viscaConnected: true,
    position: { pan: 100, tilt: 200, zoom: 5000, focus: 0, autoFocus: null },
    autoFocus: true,
    aiTracking: false,
    aiTilt: false,
    aiZoom: false,
    activePresetId: null,
    features: ["pan", "tilt", "zoom", "focus"],
    capabilities: { tapToCenter: true },
    presets: defaultPresetPayloads(),
    ...overrides,
  };
}
