#!/bin/bash
#
# Installs the BMBCStream OBS profile (scripts/obs-profile/BMBCStream) and makes it OBS's
# default profile.
#
# WHY A PROFILE INSTEAD OF EDITING AN EXISTING ONE
# The profile pins settings the system depends on:
#   - Simple output, x264, keyint=60 (a keyframe every 2s at 30fps). OBS Simple mode
#     otherwise uses 250 frames (8.3s). Streaming and recording share one encoder, so
#     starting the stream while recording is running sends nothing until the next
#     keyframe, the relay's idle timeout closes the connection, and OBS reconnects in a
#     loop. This took the stream down for ~19 minutes on 2026-11-29.
#   - Stream service = custom RTMP to the local relay (rtmp://localhost:1935/live, key
#     "stream"). ObsService verifies this URL before streaming.
# Shipping a whole profile means a fresh booth machine gets the known-good settings
# without anyone clicking through OBS's settings.
#
# WHAT IT DOES NOT TOUCH
# Scene collections (sources, NDI camera, overlays) are separate from profiles and are
# not installed here.
#
# CONSTRAINTS
# - OBS rewrites user.ini (where the default profile is stored) when it exits, so OBS
#   must be closed or this change is lost.
# - OBS must have been launched (and closed) once so it has created its own user.ini and
#   config layout. We deliberately do not fabricate those files: the caller
#   (setup-dev-environment.sh) runs OBS once to create them, which keeps this script
#   limited to installing the profile and selecting it.
# - basic.ini is a template. @HOME@ is replaced with the current user's home directory
#   because OBS stores absolute recording paths.
# - An existing BMBCStream profile is backed up, not overwritten in place, so local
#   tweaks are recoverable.
#
# Idempotent: safe to run repeatedly.

set -euo pipefail

RED=$'\033[0;31m'
GREEN=$'\033[0;32m'
NC=$'\033[0m'

info()  { echo -e "${GREEN}[INFO]${NC} $*"; }
error() { echo -e "${RED}[ERROR]${NC} $*" >&2; }

PROFILE_NAME="BMBCStream"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TEMPLATE_DIR="$SCRIPT_DIR/obs-profile/$PROFILE_NAME"

# OBS_CONFIG_DIR is overridable so the script can be tested against a scratch directory.
DEFAULT_CONFIG_DIR="$HOME/.var/app/com.obsproject.Studio/config/obs-studio"
OBS_CONFIG_DIR="${OBS_CONFIG_DIR:-$DEFAULT_CONFIG_DIR}"
PROFILES_DIR="$OBS_CONFIG_DIR/basic/profiles"
TARGET_DIR="$PROFILES_DIR/$PROFILE_NAME"
USER_INI="$OBS_CONFIG_DIR/user.ini"

if [ ! -f "$TEMPLATE_DIR/basic.ini" ] || [ ! -f "$TEMPLATE_DIR/service.json" ]; then
    error "Profile template not found in $TEMPLATE_DIR"
    exit 1
fi

# The running-OBS check only matters for the real config; a scratch directory is safe.
if [ "$OBS_CONFIG_DIR" = "$DEFAULT_CONFIG_DIR" ] && command -v flatpak > /dev/null \
    && flatpak ps --columns=application 2> /dev/null | grep -q "com.obsproject.Studio"; then
    error "OBS is running. Quit OBS first, otherwise it overwrites the default-profile setting on exit."
    exit 1
fi

if [ ! -f "$USER_INI" ]; then
    error "OBS has not been launched yet ($USER_INI is missing). Launch OBS once, quit it, then re-run this script."
    exit 1
fi

mkdir -p "$PROFILES_DIR"

if [ -d "$TARGET_DIR" ]; then
    # Backups live outside profiles/ because OBS lists every directory in profiles/ in its
    # Profile menu; a stray backup there would look like a real profile to a volunteer.
    BACKUP_DIR="$OBS_CONFIG_DIR/profile-backups/$PROFILE_NAME-$(date +%Y%m%d-%H%M%S)"
    mkdir -p "$(dirname "$BACKUP_DIR")"
    mv "$TARGET_DIR" "$BACKUP_DIR"
    info "Existing profile backed up to $BACKUP_DIR"
fi

mkdir -p "$TARGET_DIR"
# '|' as the sed delimiter because $HOME contains '/'.
sed "s|@HOME@|$HOME|g" "$TEMPLATE_DIR/basic.ini" > "$TARGET_DIR/basic.ini"
cp "$TEMPLATE_DIR/service.json" "$TARGET_DIR/service.json"
info "Installed profile to $TARGET_DIR"

# Set the default profile.
python3 - "$USER_INI" "$PROFILE_NAME" << 'PY'
import configparser
import sys

path, profile = sys.argv[1], sys.argv[2]

# interpolation=None: OBS values can contain '%'. optionxform=str: OBS keys are case-sensitive.
config = configparser.ConfigParser(interpolation=None)
config.optionxform = str
config.read(path)

if not config.has_section("Basic"):
    config.add_section("Basic")
config.set("Basic", "Profile", profile)
config.set("Basic", "ProfileDir", profile)

with open(path, "w") as handle:
    config.write(handle, space_around_delimiters=False)
PY
info "Set $PROFILE_NAME as the default OBS profile ($USER_INI)"
