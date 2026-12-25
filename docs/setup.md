# Setup Guide

This guide walks through a complete installation of Invisible A/V Booth from a fresh machine to a working system. Follow the steps in order — each depends on the ones before it.

---

## 1. Run the Environment Setup Script

The setup script installs all system-level dependencies: Node.js (via nvm), Caddy, FFmpeg, GStreamer, the NDI SDK, OBS Studio (via Flatpak with DistroAV plugin), generates TLS certificates, opens firewall ports, generates the device encryption key, installs npm packages, and optionally seeds the dashboard.

```bash
bash scripts/setup-dev-environment.sh
```

The script is interactive — it will prompt for sudo and ask whether to seed the dashboard (say **Yes** on first install).

> **Requirements:** x86_64 architecture, Debian/Ubuntu-based system with `apt`. If you're on a different platform, install the equivalent packages manually and skip to step 2.

After the script completes, verify:

```bash
node --version      # Should be 20+
caddy version       # Should be installed
ffmpeg -version     # Should be v7+
gst-inspect-1.0 ndi  # Should show NDI plugin info
```

---

## 2. DNS Setup

To access the app at `https://invisible.av`, configure DNS resolution on your network:

**Option A — Server as DNS (recommended; automated):** Most home routers cannot define a custom domain. `scripts/setup-dns-server.sh` (called at the end of `setup-dev-environment.sh`) installs `dnsmasq` on the server so it answers for `invisible.av` (exact name only, no wildcard) with its own LAN IP. All other queries are forwarded to the ISP/router DNS servers captured at setup time, then to Google (`8.8.8.8`) and Cloudflare (`1.1.1.1`) as backups. Port 53 is opened to the local subnet only.

Two manual steps remain:

1. **Reserve the server's IP** in your router's DHCP settings (the script prints the MAC address). If the IP changes, `invisible.av` points at a dead address.
2. **Set the router's DHCP DNS server** to the server's LAN IP, then renew the lease on client devices.

Design notes: `dnsmasq` binds only the LAN IP and `127.0.0.1`, so `systemd-resolved`'s stub (`127.0.0.53`) keeps running and Tailscale DNS is unaffected. The server itself reaches `dnsmasq` through a resolved drop-in that routes only `invisible.av` to `127.0.0.1`. A systemd drop-in (`/etc/systemd/system/dnsmasq.service.d/invisible-av.conf`) makes `dnsmasq` wait for `network-online.target` and restart on failure (`Restart=on-failure`, no start limit). Without it, a boot where the NIC gets its IP after `dnsmasq` starts leaves `dnsmasq` dead ("Cannot assign requested address" from `bind-interfaces`) and `invisible.av` unresolvable until someone restarts it. Config lives in `/etc/dnsmasq.d/invisible-av.conf`; re-run the script to regenerate it (for example after the server's IP changes). Upstreams are captured at setup time because, after step 2, DHCP lists the server itself as a resolver and reading them live would cause a forwarding loop.

**Option B — Router DNS entry:** If your router can map a hostname to an IP, add `invisible.av` there instead and skip the script.

**Option C — Hosts file (per device):** Add an entry to each device's hosts file:

- **Linux/macOS:** `/etc/hosts`
- **Windows:** `C:\Windows\System32\drivers\etc\hosts`

```
192.168.x.x  invisible.av
```

Replace `192.168.x.x` with the server's LAN IP.

> `https://localhost` always works on the server machine itself without any DNS setup.

**Option D — Tailscale (remote access, no DNS or cert setup):** Both Caddyfiles also serve `https://bmbc-optiplex-7000.tail7f999c.ts.net`. Any device signed in to the tailnet can use it from anywhere. Caddy gets a publicly trusted certificate for this name from the local `tailscaled`, so step 3 does not apply to it. One-time prerequisites:

1. In the Tailscale admin console, open **DNS** and enable **HTTPS Certificates**.
2. Let Caddy talk to `tailscaled`: run Caddy as root (`sudo caddy start ...`), or run `sudo tailscale set --operator=$USER` if it runs as your user.
3. Restart Caddy. The first request may take a few seconds while the certificate is issued.

The Vite dev server allows this host via `allowedHosts` in `packages/frontend/vite.config.ts`. If the machine is renamed, update the hostname in both Caddyfiles and `vite.config.ts`.

---

## 3. Trust the TLS Certificate on Client Devices

The setup script generated a self-signed certificate in `certs/`. The server machine already trusts it, but tablets and other devices on the network need to trust it too.

**Tablets / phones:** Transfer `certs/localhost.crt` to the device and import it as a trusted CA certificate via the device's security settings (Settings → Security → Install certificate → CA certificate).

**Windows PCs:**

1. Copy `certs/localhost.crt` to the Windows filesystem
2. Double-click the `.crt` file → Install Certificate → Local Machine → Place in "Trusted Root Certification Authorities"

**macOS:** Double-click the `.crt` file → it opens in Keychain Access → set trust to "Always Trust"

> If a device hasn't trusted the certificate, it will show a browser security warning when accessing `https://invisible.av`. The system still works — just accept the warning — but OAuth callbacks may fail if the redirect hits an untrusted cert (see step 6).

---

## 4. Configure the .env File

The setup script created `packages/backend/.env` from the template and generated a `DEVICE_SECRET_KEY`. Now add the remaining required values.

Open `packages/backend/.env` and fill in the streaming platform credentials (steps 5 and 6 explain how to obtain them):

```env
# Already generated by setup script:
DEVICE_SECRET_KEY=<already set>

# You'll fill these in during steps 5 and 6:
YOUTUBE_CLIENT_ID=
YOUTUBE_CLIENT_SECRET=
FACEBOOK_APP_ID=
FACEBOOK_APP_SECRET=

# If using an OAuth relay (see step 7), set this:
# APP_URL=https://your-public-domain.com/oauth
```

---

## 5. Create a YouTube OAuth App

Each installation needs its own Google Cloud project and OAuth credentials.

1. Go to [Google Cloud Console](https://console.cloud.google.com/)
2. Create a new project (e.g., "Church Livestream")
3. In the left sidebar, go to **APIs & Services** → **Library**
4. Search for **YouTube Data API v3** and click **Enable**
5. Go to **APIs & Services** → **OAuth consent screen**
   - Choose **External** user type → **Create**
   - Fill in app name, support email, and developer email
   - On the **Scopes** screen, add `https://www.googleapis.com/auth/youtube`
   - On the **Test users** screen, add the Google account that owns the YouTube channel
   - Click **Save and Continue** through to the end
6. Go to **APIs & Services** → **Credentials** → **Create Credentials** → **OAuth client ID**
   - Application type: **Web application**
   - Name: anything (e.g., "Invisible AV Booth")
   - **Authorized JavaScript origins:** Leave blank
   - **Authorized redirect URI:** `https://localhost/api/auth/callback/youtube`
     (or your relay domain — see step 7)
   - Click **Create**
7. Copy the **Client ID** and **Client Secret** into your `.env` file:
   ```
   YOUTUBE_CLIENT_ID=<your client id>
   YOUTUBE_CLIENT_SECRET=<your client secret>
   ```

> **Testing mode limitation:** While the app is in "Testing" mode (unpublished), Google revokes refresh tokens after 7 days. This means you'll need to re-connect YouTube weekly. To eliminate this, publish the app (requires a privacy policy URL and Google's review — see step 7 for the OAuth relay approach that makes this possible).

---

## 6. Create a Facebook OAuth App

Each installation needs its own Meta app.

### Create the app

1. Go to [Meta for Developers](https://developers.facebook.com/) and log in
2. Navigate to [**My Apps**](https://developers.facebook.com/apps/) → **Create App**
3. Enter an app name (e.g., "Church Livestream") and contact email → **Next**
4. Under **Use cases**, select **Other** → **Next**
5. Select app type **Business** → **Next**
6. Connect a business portfolio (or select "I don't want to connect a business portfolio yet") → **Next**
7. Review and click **Go to dashboard**

### Configure permissions

1. In the left sidebar, click **App Review** → **Permissions and Features**
2. Find and request **Standard Access** for:
   - `publish_video` — required for live streaming
   - `pages_show_list` — required to list the Pages you manage. Without it, Facebook returns an empty Page list and the connection fails with "token exchange failed"
   - `pages_manage_posts` — required if streaming to a Page
   - `pages_read_engagement` — required for reading Page info
3. In development mode, these permissions work immediately for app admins and test users

### Add Facebook Login product

1. In the left sidebar, click **Add Product**
2. Find **Facebook Login for Business** and click **Set Up**
3. Under **Facebook Login for Business** → **Settings**:
   - Set **Valid OAuth Redirect URIs** to: `https://localhost/api/auth/callback/facebook`
     (or your relay domain — see step 7)
   - Save changes

### Facebook Login for Business configuration (recommended for Pages)

New Business-type apps use Facebook Login for Business, which **ignores the `scope` parameter** and takes permissions and Page assets from a _Configuration_ instead.

1. **Facebook Login for Business** → **Configurations** → **Create configuration**
2. Token type: **User access token**
3. Assets: select **Pages**. Permissions: `publish_video`, `pages_show_list`, `pages_manage_posts`, `pages_read_engagement`
4. Copy the **Configuration ID** into `.env` as `FACEBOOK_CONFIG_ID`

When `FACEBOOK_CONFIG_ID` is set, "Connect Facebook Page" uses it. "Connect My Profile" always uses plain scopes. If the connection fails, check `logs/app.log` for the "Facebook granted permissions" and "Facebook Pages lookup" entries.

### Get credentials

1. In the left sidebar, click **App Settings** → **Basic**
2. Copy the **App ID** and **App Secret** into your `.env` file:
   ```
   FACEBOOK_APP_ID=<your app id>
   FACEBOOK_APP_SECRET=<your app secret>
   ```

> **Development mode:** Only app admins, developers and testers (added under **App Roles** in the dashboard) can use the app's permissions. Anything the app creates while in Development mode, **including live streams, is visible only to those people.** Nobody else, including your congregation, can see it. Switch the app to Live mode (see [Publish the Facebook app](#publish-the-facebook-app) below) before you rely on it.

### Publish the Facebook app

Publishing means clicking **Publish** in the App Dashboard. Meta checks the app settings first, and one check in particular is easy to fail.

**Fill in these in App Settings → Basic before you publish:**

- App domains (the domain that hosts your policy pages)
- Privacy policy URL
- Terms of Service URL
- User data deletion: a "Data deletion instructions URL" that points to a page explaining how to delete data
- App icon, category, and contact email (use the same email shown on your policy page)

**The privacy policy must be a plain, static HTML page.** Do not serve it from PHP, a JavaScript app, or any page that builds its content when requested.

- What we saw (December 2026): Publish failed with `1540040 – Invalid Privacy Policy URL` even though the page loaded in a browser, Meta's crawler fetched it with HTTP 200, and Meta's Sharing Debugger showed no problems. The page was a `.php` file that printed today's date. The same text saved as a static `privacy-policy.html` at a URL Meta had never seen made Publish succeed.
- What we don't know: we changed two things at once (dynamic to static, and a new URL), so we haven't isolated which one mattered. If Publish fails the same way, do both.
- Write the "Last updated" date by hand. Don't generate it.

**Make the policy match what the app does.** Meta reviews it against the app. This app stores platform access tokens (encrypted) and sets a sign-in cookie on the machine that hosts it, so the policy must not claim otherwise. It should also say what each permission is used for, and give working deletion steps: Disconnect under Admin → Platforms, then revoke the app in Facebook's settings (and Google's for YouTube).

**If Publish fails with "Invalid Privacy Policy URL":**

1. Open the [Sharing Debugger](https://developers.facebook.com/tools/debug/sharing/), enter the policy URL, and use Scrape Again. Check for a response code other than 200.
2. Check your host's access log for Meta's crawler (`facebookexternalhit` or `meta-externalagent`). Shared hosts with ModSecurity can block it.
3. Serve the same text as a static `.html` file at a new URL, put that URL in the field, click **Save changes**, and publish again.
4. The dashboard hides the real error. To see the code, open the browser dev tools (F12) → Network tab, click Publish, and read the Response of the failing request.

**App Review is not required** while only people who have a role on the app use it ([Meta's access levels doc](https://developers.facebook.com/docs/graph-api/overview/access-levels)). Every person who connects Facebook through this system needs a role under **App Roles**. After publishing, start a test stream and confirm someone without a role on the app can watch it.

---

## 7. OAuth Relay Setup (Recommended)

By default, OAuth callbacks redirect to `https://localhost`, which means the admin must connect platforms from a browser on the server machine. An OAuth relay eliminates this constraint and also allows you to publish both apps (fixing the YouTube 7-day token expiry).

A relay is a public domain that receives the OAuth callback and immediately 302-redirects to your local system. It never sees or stores tokens — only the short-lived, single-use authorization code passes through.

### How it works

1. Admin clicks "Connect YouTube" (or Facebook) in the app
2. Google/Facebook redirects to your public domain with a `code` and `state` parameter
3. Your public domain issues a `302` redirect to `https://invisible.av/api/auth/callback/youtube?code=...&state=...`
4. The browser follows the redirect to your local Caddy, which exchanges the code for tokens

### Set up the relay

Place this `.htaccess` file in the public domain's root directory (e.g., `public_html/.htaccess`):

```apache
RewriteEngine On

# OAuth relay — redirect callbacks to local system
# Passes all query parameters (?code=...&state=...) through to the local system
RewriteRule ^oauth/youtube$ https://invisible.av/api/auth/callback/youtube [R=302,L,QSA]
RewriteRule ^oauth/facebook$ https://invisible.av/api/auth/callback/facebook [R=302,L,QSA]
```

The `QSA` flag preserves query parameters. `R=302` issues a temporary redirect (not cached). `L` stops further rule processing.

Replace `invisible.av` with your local hostname if different.

> **⚠️ ModSecurity warning:** Some shared hosting providers run ModSecurity (a web application firewall) that may block OAuth callbacks with a 406 "Not Acceptable" error. This happens because the query parameters Google/Facebook send (particularly `iss=https://accounts.google.com`) can trigger WAF rules designed to detect injection attacks. ModSecurity inspects the incoming request before your rewrite rules or PHP scripts execute, so `.htaccess`-level workarounds are ineffective.
>
> If you encounter this, your options are:
>
> 1. Contact your hosting provider and ask them to whitelist the `/oauth/` path from ModSecurity inspection
> 2. Use a host without aggressive WAF rules for just the relay (a free [Cloudflare Worker](https://workers.cloudflare.com/) works well for this)
> 3. Check your hosting control panel (e.g., cPanel → Security → ModSecurity) for a per-path disable option

### Update platform settings

After setting up the relay, update the redirect URIs in both platforms:

- **Google Cloud Console:** Credentials → your OAuth client → change the redirect URI to `https://your-public-domain.com/oauth/youtube`
- **Facebook Developer Portal:** Facebook Login for Business → Settings → change the Valid OAuth Redirect URI to `https://your-public-domain.com/oauth/facebook`

Then set `APP_URL` in your `.env`:

```
APP_URL=https://your-public-domain.com/oauth
```

### Publish your apps

With a relay in place, you can publish both apps to eliminate testing-mode limitations:

- **YouTube:** Google Cloud Console → OAuth consent screen → **Publish App**. For the `youtube` scope, Google's verification is relatively lightweight — a brief review of your app's purpose and privacy policy.
- **Facebook:** Meta Developer Dashboard → Publish. Follow [Publish the Facebook app](#publish-the-facebook-app) in step 6 first, especially the static privacy policy page. Until the app is published, nobody without a role on it can see your Facebook streams.

Once published, YouTube refresh tokens persist indefinitely (no more 7-day expiry) and Facebook OAuth works for any authorized user.

---

## 8. First Startup

Start all services:

```bash
npm run dev:full
```

This starts Caddy (prompts for sudo once for port 443), the backend, and the Vite dev server. Access the app at **https://invisible.av** (or **https://localhost**).

On first startup with no users in the database, the backend:

1. Creates a default `admin` account with a randomly generated password
2. Prints the credentials to stdout
3. Writes them to `data/bootstrap.txt`

**Save the password immediately.** `data/bootstrap.txt` is deleted automatically after you change the password.

---

## 9. First Login and Password Change

1. Open **https://invisible.av** in a browser
2. Log in with username `admin` and the bootstrap password
3. You will be redirected to `/change-password` — set a new password before accessing the dashboard

---

## 10. Connect Streaming Platforms

With the server running and logged in as admin:

### YouTube

1. Navigate to `/admin/platforms/youtube`
2. Click **Connect YouTube**
3. Authorize the app in the Google consent screen
4. After redirect, you'll see a "Connected" confirmation with the channel name

### Facebook

1. Navigate to `/admin/platforms/facebook`
2. Click **Connect Facebook**
3. Authorize the app in the Facebook dialog
4. Choose your streaming target:
   - **A Page** — if your account manages Pages (streams are always public)
   - **My Profile** — streams to your personal profile (requires account 60+ days old with 100+ followers)
5. If only one Page exists and no other options, it's auto-selected

> **Privacy:** Profile connections default to "Only Me" for safe testing, and YouTube defaults to "Unlisted". You can change the default in the platform settings. The default only sets what the Manage Streams privacy dropdown starts on. Each stream goes out with the privacy shown in that row when Go Live is tapped, never with the stored default. ADMIN and AvPowerUser can pick a different value for one stream; volunteers see it as read-only text. Pages are always public and have no privacy choice.

---

## 11. Configure OBS

### OBS Video Settings

OBS must use **H.264 video codec** and **AAC audio codec** for compatibility with the RTMP relay (`-c copy` — no re-encoding).

### OBS Profile (BMBCStream)

`scripts/obs-profile/BMBCStream/` is the project's known-good OBS profile. `setup-dev-environment.sh` offers to install it (Y/N prompt) and make it OBS's default. To install it later, quit OBS and run `./scripts/install-obs-profile.sh`. OBS must have been launched once first so it has created its own config; the setup script does this by starting OBS for about 10 seconds when needed (this needs a graphical session).

The profile matters for two reasons:

- **Keyframe every 2 seconds (`keyint=60` at 30fps).** OBS Simple mode defaults to 250 frames (8.3s). Streaming and recording share one encoder, so a stream started while recording is already running sends nothing until the next keyframe. With the default, that gap outlasted the relay's idle timeout and OBS reconnected in a loop for about 19 minutes (2026-11-29). Starting the stream before the recording avoided it, which is why earlier streams worked.
- **Stream target.** The stream service is a custom RTMP server at `rtmp://localhost:1935/live` with key `stream`, which the backend verifies before streaming.

The profile does not include scenes or sources; those are in the scene collection. Re-running the script backs up an existing `BMBCStream` profile to `profile-backups/` (outside `profiles/`, so OBS does not list it as a profile).

### OBS WebSocket Connection

1. In OBS, go to **Tools** → **WebSocket Server Settings**
2. Enable the WebSocket server (default port 4455)
3. Note the password (or set one)
4. In the app, navigate to `/admin/devices` and add an OBS device with the IP, port, and password

### NDI Preview Output (DistroAV)

The setup script installed OBS with the DistroAV plugin. To enable the live preview widget:

1. In OBS, go to **Tools** → **NDI Output Settings**
2. Check **Main Output**
3. Note the output name (defaults to `MACHINE-NAME (OBS)`)
4. In the app, go to `/admin/devices`, select your OBS connection
5. Enter the NDI output name in the "NDI Output Name" field
6. Save

The preview is available whenever OBS is running — even without streaming or recording active.

### Lower-Third Browser Source

1. In OBS, add a **Browser** source to your scene
2. Check **Local file** and point it to:
   ```
   file:///path/to/invisible-av/packages/overlay/lower-thirds.html
   ```
3. Set **Width** to `1920` and **Height** to `1080`
4. Ensure these are **unchecked**:
   - ☐ Shutdown source when not visible
   - ☐ Refresh browser when scene becomes active
5. Leave "Custom CSS" empty
6. Edit `packages/overlay/lower-thirds.html` and set the overlay URL:
   ```html
   <body data-overlay-url="https://invisible.av/overlay/lower-thirds"></body>
   ```

> If the browser source resolution isn't 1920×1080, a warning banner will appear on the volunteer dashboard.

---

## 12. Configure Cameras (Optional)

### PTZ Control via VISCA

All camera pan/tilt/zoom/focus commands use VISCA over IP.

1. Navigate to `/admin/devices`
2. Add a camera-ptz device with the camera's IP address and VISCA port
3. Save

### Reset PTZ (recovering from a bumped camera)

If the camera head is knocked or turned by hand, its internal pan/tilt count drifts and tap-to-center stops landing where you tap. The **Reset PTZ** button (directly under the camera preview, shown for cameras with VISCA and pan/tilt) makes the camera re-run its power-on self-check: it goes to standby, powers back on, and sweeps the head to re-find zero, just like at boot. Expect up to a minute; the button shows "Camera is re-homing" until the camera has settled. The preview may go dark briefly during standby.

The button is disabled while a recording or stream is active (or starting/stopping), because the head visibly moves. The backend enforces this too, so it cannot be triggered from another tablet during a service. Stop the recording/stream first, then reset.

### AI Tracking (Tongveo NVS20A-4KN)

For supported camera models with AI tracking:

1. Open the camera's web interface (e.g., `http://192.168.1.x`) in a browser
2. Log in and enable AI tracking manually once
3. Open browser Developer Tools → Network tab
4. Toggle AI tracking on/off and find the request to `/api/aiControl`
5. Copy the `Cookie` header value
6. Find the request to `/api/setPTZCmd` and copy the `ID` field from the JSON body
7. Enter both values in the camera's admin configuration under "AI Tracking Configuration"

> **Warning:** These credentials may expire on camera reboot or session timeout. If AI tracking commands start failing, re-obtain the cookie from the camera's web interface.

---

## 13. Verify the Installation

With everything configured, verify the full system:

1. **Dashboard loads:** Open `https://invisible.av` on a tablet — you should see the dashboard with widgets
2. **OBS connected:** The OBS widget shows a green connection indicator
3. **Preview works:** The OBS preview widget shows a live feed (requires NDI output enabled in OBS)
4. **Streaming platforms connected:** Navigate to the Manage Streams modal — both YouTube and Facebook should show as connected
5. **Camera control:** If cameras are configured, PTZ controls respond

---

## 14. Configure the Sound Board (Optional)

The Sound Board widget controls a **Behringer X Air** mixer over OSC/UDP —
faders, mute, per-channel metering, preamp gain, and board presets.

> **Removed feature — channel audio capture / gain window.** An earlier design
> added a per-channel live "gain window" fed by the mixer's USB interface over
> PipeWire (the `channel-audio-capture` capability and a channel→USB-slot
> mapping). That layer and its config were **removed** — it was intentionally
> left unimplemented in the shipping product because the visualization did not
> justify the complexity (see the `sound-board-control` spec, Appendix A, and
> reference commit `0ea204d` to revive it). The X Air's USB audio interface is
> still used by **OBS** for the main mix; this software no longer reads it.

### Add the mixer in Admin

Admin → Devices → Add Device → **Sound Board**. Enter the label, host, and port
(default `10024`), the number of channels, and toggle the capabilities the
hardware supports (gain control, per-channel metering). Use **Test Connection**
to probe the mixer (`/xinfo`).

Presets are authored in the same form: **Add Preset** captures the live board,
**Load & edit** applies a preset to the board before editing it, and presets
can be dragged into the order the dashboard should show them.

### Channel meters: input and outgoing

Each channel strip shows two meters right of the fader: a **thin input meter**
(signal arriving at the channel, before the fader) and a **wider outgoing
meter** (what the channel actually sends, after fader and mute — read from the
board, not calculated).

- The outgoing meter needs the backend to open **one extra UDP connection to
  the mixer per unmuted channel** (the X Air only reports one channel's
  post-fader level per connected client). Nothing needs configuring, but a
  firewall between the booth PC and the mixer must allow these extra local
  ports, just like the main connection.
- With **four or more channels unmuted**, the board slows every meter stream to
  about 5 updates/second — ours and X AIR Edit's. Control (faders, mute, gain,
  presets) is unaffected.
- A just-unmuted channel's outgoing meter is blank for a moment (~0.1 s) until
  the board's first reading arrives.

### Optional: DAW playback tuning (`usb-trim-follows-gain`)

For tuning presets during the week against a recording played back from a DAW
through the mixer's USB returns. Off by default because it **overwrites the
board's USB-return trims**. Turn it on under Admin → Devices → your Sound Board
→ Features (takes effect immediately). While on, every gain change made in this
app (gain slider or preset) also sets that channel's USB-return trim to the
same dB, clamped to the trim's ±18 dB range. Gain changed in X AIR Edit or on
the board is not mirrored.

> **Before a live service**, switch any channel you set to play from USB back
> to its preamp input in X AIR Edit — the app does not change channel sources.

### Troubleshooting: channel level meters stay empty / grey

If the Sound Board control values (faders, mute, gain, names) sync correctly but
the per-channel **level meters never move** — while the official X‑Air Edit app
_does_ show levels — the mixer is streaming meter frames but the driver is not
decoding them. The most common cause is the **`/meters` blob endianness**.

The X Air `/meters/1` reply is a binary blob: a 32‑bit **count** header followed
by that many signed 16‑bit samples (1/256 dB each). Community documentation
conflicts on the count header's byte order — Patrick‑Gilles Maillot's X32 notes
describe it as **big‑endian**, but a real **Behringer XR18** sends the count
**little‑endian** (header bytes `28 00 00 00` = 40 samples). If the driver reads
the count with the wrong endianness it computes an absurd sample count, rejects
the whole blob, and emits zero levels — the meters render empty (and, before the
always‑on colour change, greyed out).

**If you bring up a different X Air / X32‑family device and the meters stay empty:**

1. Run the backend with `LOG_LEVEL=debug` and open the Sound Board.
2. Look for the meter blob header bytes in the debug log (a temporary
   `logger.debug` in `BehringerXAirDriver.handleMeterBlob` /
   `meterDecode.decodeMeterBlob` can dump `Array.from(blob.slice(0, 8))`).
3. For a 40‑sample bank‑1 blob the count is `40` (`0x28`). If the header reads
   `28 00 00 00`, the count is **little‑endian**; if it reads `00 00 00 28`, it
   is **big‑endian**.
4. Set the endianness accordingly in `decodeMeterBlob`
   (`packages/backend/src/mixer/osc/meterDecode.ts`): the `view.getUint32(0, …)`
   flag is `true` for little‑endian, `false` for big‑endian. The **sample**
   int16s have been little‑endian on every device observed so far, so normally
   only the count header flag needs changing.

The XR18 verified value (little‑endian count) is the current default.

### Troubleshooting: gain reads −12 dB / changes have no effect

If the Sound Board shows the **minimum gain (−12 dB)** for every channel and
moving the gain slider does nothing — while X‑Air Edit shows the real value
(e.g. +21 dB) — the headamp **OSC address** is wrong for this device model.

The X Air/X32 family uses slightly different address formats for the preamp
(headamp) gain:

| Family | Address example (ch 1) | Index base | Digit padding |
| ------ | ---------------------- | ---------- | ------------- |
| X Air  | `/headamp/01/gain`     | 1‑based    | 2‑digit       |
| X32    | `/headamp/000/gain`    | 0‑based    | 3‑digit       |

The console **silently ignores** an address it doesn't recognize — no error, no
reply, so the query returns nothing (gain stays at the −12 init default) and
the set is dropped (read‑back exhaust WARNs appear in the log).

**If you bring up a different model and gain doesn't work:**

1. Run the backend with `LOG_LEVEL=debug`.
2. Open the Sound Board and move the gain slider. Look for
   `Mixer read‑back exhausted` WARN lines — they include the full
   `address` field (e.g. `/headamp/01/gain`).
3. Cross‑reference with the model's parameter list (usually in the firmware
   zip's `parameters.txt` or a community reference like `xair‑api‑python`).
4. Adjust the `headampGain()` address builder in
   `packages/backend/src/mixer/BehringerXAirDriver.ts` — change the padding
   function (`pad2` vs `pad3`) and the index base (channel number vs
   channel − 1).

The wire value for all observed models is a normalized 0.0–1.0 float (linear
over −12…+60 dB), not raw dB. If a new model disagrees, the same DEBUG logs
in `handleExternalChange` (the gain regex branch) will reveal the raw value.

---

## 15. Add the Session Manager (Optional)

The Session Manager widget lets volunteers prepare several services ahead of time (speaker, title, scripture and
lower thirds for each), load one with a tap, start a new one, and clear everything at the end of the day.

1. Sign in as an admin and open the dashboard editor.
2. Add the **Session Manager** widget (minimum 2 columns × 3 rows). It is added to all four grid layouts.
3. Save the layout.

There is nothing else to configure. Things to know:

- **Sessions are kept in memory only.** Restarting the backend leaves one empty session, the same as the metadata and
  lower thirds today (session-manager Req 1.1, 13.1).
- **Locked while live.** While streaming or recording (including while a stream is starting), loading, creating, Delete
  All and deleting the loaded session are refused; deleting another session and editing the loaded one still work.
  Reset PTZ and Clear All lock at the same moments.

## Running in Development

### Full stack (recommended)

```bash
npm run dev:full
```

Starts Caddy + backend + Vite dev server. Caddy routes `/api/*` and `/socket.io/*` to the backend (port 3001), everything else to Vite (port 5173). Press Ctrl+C to stop all services.

### Individual servers

```bash
npm run dev:backend   # Express on :3001
npm run dev:frontend  # Vite on :5173
```

Each command ensures Caddy is running first (prompts for sudo once if needed). Access the app at **https://invisible.av** regardless of which command you use.

---

## Running in Production

Production runs the compiled backend (`node --conditions=compiled dist/index.js`) and serves the built frontend as static files through Caddy. Prefer it over `dev:full` on the booth machine: no file watchers (a stray save can't restart the backend and drop OBS/mixer connections), a minified frontend for tablets, and `secure` auth cookies (`NODE_ENV=production`).

### One-time install (start at boot, no password)

```bash
bash scripts/auto-launch-prod.sh   # as your normal user, NOT sudo; asks for your password once
```

This sits alongside `auto-launch-obs.sh` (which configures auto-login and OBS) and sets up:

- `/etc/sysctl.d/99-invisible-av.conf` — lets ordinary users bind ports ≥ 80, so Caddy runs without root. (Used instead of `setcap` because `setcap` is silently wiped when Caddy is upgraded, which would break the next boot.)
- Disables the distro `caddy.service` if enabled (it would take ports 80/443 first).
- A systemd **user** service, `invisible-av.service`, running `scripts/run-prod.sh` (Caddy + backend), restarted automatically on failure.
- `loginctl enable-linger`, so the service starts at boot.

### Deploying a new version

```bash
npm run prod
```

Stops the service, builds, restarts it, and verifies that Caddy and the backend answer. If the service isn't installed, it runs in the foreground instead (Ctrl+C to stop).

### Dev vs. production

Production and `dev:full` use the same ports and cannot run together. `run-prod.sh` automatically stops any dev processes (`tsx watch`, Vite, dev Caddy) and **verifies** they are gone before starting; it refuses to start if it can't. You can run that step alone with `npm run stop:dev`.

To go back to development, stop the service first, or it will restart itself:

```bash
systemctl --user stop invisible-av.service
npm run dev:full
```

### Operating the service

```bash
systemctl --user status invisible-av.service
journalctl --user -u invisible-av.service -f       # live logs
systemctl --user disable --now invisible-av.service # undo start-at-boot
```

### Notes

- `JWT_SECRET` is generated and saved to `packages/backend/.env` the first time production starts. Without it the backend falls back to a public, hardcoded secret, so production never runs that way. (Changing it logs everyone out.)
- `@invisible-av-booth/shared` exports TypeScript source for `tsx`/Vite/tests. Plain `node` can't load that, so production passes `--conditions=compiled` to use shared's compiled `dist/` output instead. Always start the compiled backend via `npm run prod` or `npm start` in `packages/backend`, never bare `node dist/index.js`.

---

## Appendix A: WSL2 Setup (Windows)

If running the server on WSL2, enable mirrored networking so that external devices can reach WSL services. Add to `C:\Users\<username>\.wslconfig`:

```ini
[wsl2]
networkingMode=mirrored
```

Then restart WSL:

```powershell
wsl --shutdown
```

Also open firewall ports on the Windows side:

```powershell
New-NetFirewallRule -DisplayName "Invisible AV Booth (HTTPS)" -Direction Inbound -Protocol TCP -LocalPort 443 -Action Allow
New-NetFirewallRule -DisplayName "Invisible AV Booth (HTTP)" -Direction Inbound -Protocol TCP -LocalPort 80 -Action Allow
```

---

## Appendix B: Key Rotation

If `DEVICE_SECRET_KEY` is changed, all stored device passwords and OAuth tokens become unreadable. User login is **not affected** — passwords are hashed with bcrypt and sessions are signed with `JWT_SECRET`, both independent of the device key. You can log in normally after rotating.

After rotating the key:

1. Update `DEVICE_SECRET_KEY` in `.env` and restart the server
2. Re-enter all device passwords via `/admin/devices`
3. Re-connect YouTube and Facebook via their respective admin pages

---

## Appendix C: Environment Variables Reference

All variables are set in `packages/backend/.env`. The file is gitignored and loaded automatically on startup.

| Variable                | Required | Default                                 | Description                                                 |
| ----------------------- | -------- | --------------------------------------- | ----------------------------------------------------------- |
| `DEVICE_SECRET_KEY`     | Yes      | —                                       | 64-character hex string for AES-256-GCM encryption          |
| `YOUTUBE_CLIENT_ID`     | Yes      | —                                       | Google Cloud OAuth client ID                                |
| `YOUTUBE_CLIENT_SECRET` | Yes      | —                                       | Google Cloud OAuth client secret                            |
| `FACEBOOK_APP_ID`       | Yes      | —                                       | Meta app ID                                                 |
| `FACEBOOK_APP_SECRET`   | Yes      | —                                       | Meta app secret                                             |
| `FACEBOOK_CONFIG_ID`    | No       | —                                       | Facebook Login for Business configuration ID (Page connect) |
| `APP_URL`               | No       | `https://localhost/api/auth/callback`   | OAuth redirect base URL (set when using a relay)            |
| `PORT`                  | No       | `3001`                                  | Backend server port                                         |
| `NODE_ENV`              | No       | `development`                           | `production` enables optimizations                          |
| `LOG_LEVEL`             | No       | `info`                                  | `debug`, `info`, `warn`, or `error`                         |
| `JWT_SECRET`            | No       | Dev: insecure fallback. Prod: generated | Secret for signing JWT tokens (see Running in Production)   |
| `BCRYPT_ROUNDS`         | No       | `12`                                    | Password hashing rounds (lower = faster, less secure)       |
| `RELAY_PORT`            | No       | `1935`                                  | Local RTMP relay port                                       |

---

## Appendix D: Admin Routes

All admin routes require an authenticated ADMIN JWT cookie. Navigate via the **Admin Pages** link in the title bar (visible to ADMIN users only).

| Route                       | Description                                                                       |
| --------------------------- | --------------------------------------------------------------------------------- |
| `/admin`                    | Admin index — card grid linking to all admin sections                             |
| `/admin/users`              | Two-panel user management: list + detail form (self-delete/role-change prevented) |
| `/admin/devices`            | Two-panel device management: list + detail form (supports multiple device types)  |
| `/admin/templates`          | Metadata template management: title and description templates with validation     |
| `/admin/platforms/youtube`  | YouTube streaming platform configuration and OAuth connection                     |
| `/admin/platforms/facebook` | Facebook streaming platform configuration and OAuth connection                    |

### REST API

| Route                                    | Method | Description                  |
| ---------------------------------------- | ------ | ---------------------------- |
| `/api/admin/users`                       | GET    | List all users               |
| `/api/admin/users`                       | POST   | Create a user                |
| `/api/admin/users/:id`                   | GET    | Get a user                   |
| `/api/admin/users/:id`                   | PUT    | Update a user                |
| `/api/admin/users/:id`                   | DELETE | Delete a user                |
| `/api/admin/users/:id/change-password`   | POST   | Reset a user's password      |
| `/api/admin/devices`                     | GET    | List device connections      |
| `/api/admin/devices`                     | POST   | Add a device connection      |
| `/api/admin/devices/:id`                 | GET    | Get a device connection      |
| `/api/admin/devices/:id`                 | PUT    | Update a device connection   |
| `/api/admin/devices/:id`                 | DELETE | Delete a device connection   |
| `/api/admin/dashboards`                  | GET    | List dashboards              |
| `/api/admin/dashboards`                  | POST   | Create a dashboard           |
| `/api/admin/dashboards/:id`              | GET    | Get a dashboard              |
| `/api/admin/dashboards/:id`              | PUT    | Update a dashboard           |
| `/api/admin/dashboards/:id`              | DELETE | Delete a dashboard           |
| `/api/admin/dashboards/:id/widgets`      | GET    | List widgets for a dashboard |
| `/api/admin/dashboards/:id/widgets`      | POST   | Add a widget to a dashboard  |
| `/api/admin/dashboards/:id/widgets/:wid` | GET    | Get a widget                 |
| `/api/admin/dashboards/:id/widgets/:wid` | PUT    | Update a widget              |
| `/api/admin/dashboards/:id/widgets/:wid` | DELETE | Delete a widget              |

---

## Appendix E: Overlay Environment Variables

| Variable                             | Default | Description                                                                                                               |
| ------------------------------------ | ------- | ------------------------------------------------------------------------------------------------------------------------- |
| `VITE_OVERLAY_DISCONNECT_TIMEOUT_MS` | `15000` | Time (ms) before the overlay auto-dismisses a stuck graphic when disconnected from the backend. Build-time configuration. |
