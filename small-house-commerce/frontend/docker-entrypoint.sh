#!/bin/sh
# Container entrypoint: start the standalone Next server, and in the
# background kick the image optimizer's one-time disk-cache LRU scan as soon
# as it accepts connections (see scripts/warm-image-optimizer.cjs). `exec`
# keeps node as PID 1 so `docker stop` still delivers SIGTERM to it.
node /app/scripts/warm-image-optimizer.cjs &
exec node server.js
