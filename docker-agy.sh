#!/bin/sh
# Run the Antigravity CLI with the HOME Bazarr uses, so a login made with `docker exec` is the one Bazarr finds.
set -e

export HOME=/config/antigravity
export AGY_CLI_DISABLE_AUTO_UPDATE=true
export AGY_CLI_FORCE_FILE_TOKEN_STORAGE=true

PUID="${PUID:-0}"
PGID="${PGID:-0}"

mkdir -p "$HOME"
if [ "$(id -u)" = "0" ] && { [ "$PUID" != "0" ] || [ "$PGID" != "0" ]; }; then
    # `docker exec` runs as root: files created here must belong to the user Bazarr runs as.
    chown "$PUID:$PGID" "$HOME"
    chmod 700 "$HOME"
    # su-exec resets HOME to the one in /etc/passwd, or to / when the user is not there.
    exec su-exec "$PUID:$PGID" env HOME="$HOME" /opt/antigravity/agy "$@"
fi
chmod 700 "$HOME"
exec /opt/antigravity/agy "$@"
