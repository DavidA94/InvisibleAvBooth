// Centralized localStorage key constants.

export const STORAGE_KEY_LAST_USERNAME = "lastUsername";
export const STORAGE_KEY_DASHBOARD_ID = "dashboardId";
export const STORAGE_KEY_DASHBOARD_NAME = "dashboardName";

/** Last template ids SAVED from the session manifest modal on this device (see multi-platform-streaming Req 4.9). */
export const STORAGE_KEY_MANIFEST_TITLE_TEMPLATE = "manifest_titleTemplateId";
export const STORAGE_KEY_MANIFEST_DESCRIPTION_TEMPLATE = "manifest_descriptionTemplateId";

/** Returns the localStorage key for a cached dashboard layout. */
export const storageDashboardLayoutKey = (dashboardId: string): string => `dashboardLayout:${dashboardId}`;
