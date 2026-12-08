#!/bin/sh
set -e

PUID="${PUID:-0}"
PGID="${PGID:-0}"

if [ "$PUID" != "0" ] || [ "$PGID" != "0" ]; then
    if [ -d /config ] && [ "$(stat -c '%u:%g' /config)" != "$PUID:$PGID" ]; then
        chown "$PUID:$PGID" /config
    fi
    export HOME=/config
    exec su-exec "$PUID:$PGID" "$@"
fi

exec "$@"
