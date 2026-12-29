set -eu
export BUILD_REVISION="$(git rev-parse --short=12 HEAD)"
export INNGEST_DEV="${INNGEST_DEV:-1}"
if [ "$INNGEST_DEV" != 1 ] && [ "$INNGEST_DEV" != 0 ]; then
  echo "INNGEST_DEV must be 1 for local development or 0 for signed requests." >&2
  exit 1
fi
set -- web#dev api#dev worker#dev "$@"
if [ "$INNGEST_DEV" = 1 ]; then
  if [ -n "${INNGEST_EVENT_KEY:-}${INNGEST_SIGNING_KEY:-}" ]; then
    echo "Local development requires unset Inngest keys. Set INNGEST_DEV=0 for a signed deployment." >&2
    exit 1
  fi
  if [ -z "${INNGEST_BASE_URL:-}" ]; then
    export INNGEST_BASE_URL="http://127.0.0.1:${INNGEST_PORT:-8288}"
    set -- //#dev:inngest "$@"
  fi
fi
exec turbo run "$@"
