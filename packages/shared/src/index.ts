// Data
export { BIBLE_BOOKS } from "./bibleBooks.js";
export { BIBLE_REFERENCES } from "./bibleReferences.js";

// Constants
export * from "./constants/socketEvents.js";
export * from "./constants/urls.js";
export * from "./constants/preview.js";
export * from "./constants/mixer.js";
export * from "./constants/sessionManager.js";

// Widget Type Registry
export { WIDGET_TYPE_REGISTRY, WIDGET_TYPE_IDS } from "./widgetTypeRegistry.js";
export type { WidgetTypeDefinition } from "./widgetTypeRegistry.js";

// Grid Types
export {
  GRID_TYPES,
  GRID_DIMENSIONS,
  GRID_CELL_SIZE_REM,
  GRID_GAP_SIZE_REM,
  computeGridHeightRem,
  computeDashboardFitHeightRem,
  DASHBOARD_TITLE_BAR_HEIGHT_REM,
  DASHBOARD_GRID_VERTICAL_MARGIN_REM,
  BREAKPOINT_LARGE_LANDSCAPE,
  BREAKPOINT_LARGE_PORTRAIT,
  MIN_SCALE_FLOOR,
} from "./gridTypes.js";
export type { GridType, GridDimensions } from "./gridTypes.js";

// Types
export type {
  Role,
  AuthUser,
  ObsState,
  ObsCommandType,
  ObsCommand,
  CommandResult,
  NotificationLevel,
  NotificationSeverity,
  Notification,
  GridManifest,
  GridCell,
} from "./types.js";

// Camera Types
export type { CameraFeature, CameraModel, PositionInquiry, CameraPreset, CameraState, CameraMetadata, ObsMetadata, CameraSetPayload } from "./types/camera.js";

// Mixer (Sound Board) Types
export type {
  MixerModel,
  MixerFeature,
  MixerCapabilities,
  MixerChannelState,
  MixerState,
  MixerPresetSummary,
  MixerPresetPayload,
  MixerPresetResult,
  MixerChannelLevel,
  MixerCommand,
} from "./types/mixer.js";

// Mixer fader taper
export { faderFloatToDb, faderDbToFloat, FADER_TICKS_DB, gainDbToFloat, gainFloatToDb, gainDbToSlider, gainSliderToDb } from "./mixerTaper.js";

// Lower-Third Types
export type {
  LowerThirdType,
  AnimationPhase,
  LowerThirdStyle,
  TitleContent,
  TitleSubtitleContent,
  VerseData,
  ScriptureContent,
  PageInfo,
  PageBreakdown,
  LowerThirdItem,
  LowerThirdState,
  AddLowerThirdInput,
  EditLowerThirdInput,
  LowerThirdCommand,
  VerseStepDirection,
  StepTarget,
  ExtraVerse,
  VerseStepState,
} from "./types/lowerThirds.js";

// Interpolation
export { interpolateTemplate, interpolateStreamTitle, formatScripture, formatStepReference, formatLocalDate } from "./interpolation.js";
export type { ScriptureReference, SessionManifestFields } from "./interpolation.js";

// Platform privacy values (shared by the Manage Streams dropdown and backend validation)
export { PLATFORM_PRIVACY_VALUES, isValidPlatformPrivacy } from "./platformPrivacy.js";

// Scripture lookup
export { MAX_CHAPTERS, MAX_VERSES, getChaptersForBook, getVerseRange, isChapterValid, isVerseValidForBook, isVerseValidForChapter } from "./scriptureLookup.js";

// Live protection (one rule for every feature that refuses actions while live)
export { computeLiveActivity, isLiveActivity } from "./liveActivity.js";
export type { LiveActivity, LiveActivityInput } from "./liveActivity.js";

// Session Manager Types
export type {
  SessionSummary,
  SessionManagerState,
  SessionManagerCommand,
  SessionManagerCommandType,
  SessionManagerErrorCode,
  SessionManagerOutcome,
  SessionManagerResult,
} from "./types/sessionManager.js";
