#!/bin/sh
set -e

PUID="${PUID:-0}"
PGID="${PGID:-0}"

# In the background: Bazarr must not wait for it.
(
    if ! timeout 20 agy login --status >/dev/null 2>&1; then
        echo "Antigravity is not signed in. To use it for transcription or translation, run once:"
        echo "  docker exec -it <this container> agy login --no-browser"
    fi
) &

if [ "$PUID" != "0" ] || [ "$PGID" != "0" ]; then
    if [ -d /config ] && [ "$(stat -c '%u:%g' /config)" != "$PUID:$PGID" ]; then
        chown "$PUID:$PGID" /config
    fi
    export HOME=/config
    exec su-exec "$PUID:$PGID" "$@"
fi

exec "$@"
