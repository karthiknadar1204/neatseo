set -eu
ports=$(bun --no-env-file -e '
  const listeners = Array.from({ length: 3 }, () =>
    Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } })
  );
  console.log(listeners.map(listener => listener.port).join(" "));
  for (const listener of listeners) listener.stop();
')
set -- $ports
exec inngest --log-level warn dev --host 127.0.0.1 --port "${INNGEST_PORT:-8288}" \
  --connect-gateway-port "$1" --connect-gateway-grpc-port "$2" --connect-executor-grpc-port "$3" \
  --no-discovery --persist \
  -u "http://127.0.0.1:${API_PORT:-4000}/api/inngest" \
  -u "http://127.0.0.1:${WORKER_PORT:-4010}/api/inngest"
