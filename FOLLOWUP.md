# Follow-Up Issues & Findings

Open items only. Resolved items are removed; git history keeps the record.

## Notifications

### Cross-device notification system (potential future feature)

Toasts are shown only on the tablet that acted. When one tablet loads a session, other tablets see the metadata, lower thirds and session list change without any message, including a volunteer who has the metadata modal open (its draft is refilled). A system-wide way to tell other clients what one client did would cover this and every other shared-state change. Rejected short-term workaround and reasons: session-manager design D10 and `docs/architecture-decisions/002-session-manager.md`.

### NotificationLayer toast handling

`NotificationLayer.ToastManager` shows one toast at a time and a new toast closes the visible one immediately. Two toasts added close together can present the first one twice (its effect reruns before `onWillPresent` removes it). Several call sites build toast ids from `Date.now()`; two toasts in the same millisecond share an id, and `removeNotification(id)` then removes both, so one is lost. The Session Manager and the platform command banner use a counter for their ids. These call sites still use `Date.now()`: `mixerSocketModule.ts` (two), `SoundBoardWidget.tsx`, `ObsWidget.tsx` and `CameraWidget.tsx`.

Open decision: when a toast arrives while another is showing, queue it (each gets its full duration) or replace the visible one (current behavior).

### Banner disappears after paging back past the first error

`NotificationLayer.BannerManager` pages with `setIndex((i) => i - 1)` and picks `banners[index % banners.length]`. In JavaScript `-1 % 3` is `-1`, so pressing ◀ on the first banner selects `banners[-1]` (undefined) and the banner disappears even though errors are still active. That hides errors from the volunteer. Fix: wrap with `((index % length) + length) % length`, and add a test that pages backward from the first banner.
