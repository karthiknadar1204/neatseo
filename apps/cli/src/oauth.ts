import * as oauth from "oauth4webapi";
import { agentConsentLifetimeMs } from "@repo/contracts";
import { CliError, store, type Storage, type Session } from "./session";

function endpoints(origin: string) {
  return {
    issuer: origin,
    token_endpoint: origin + "/api/oauth/token",
    revocation_endpoint: origin + "/api/oauth/revoke",
    registration_endpoint: origin + "/api/oauth/register",
  };
}

function options(origin: string, resource: string) {
  return {
    signal: AbortSignal.timeout(30_000),
    [oauth.allowInsecureRequests]: origin.startsWith("http:"),
    additionalParameters: { resource: origin + resource },
  };
}

function save(
  origin: string,
  clientId: string,
  result: oauth.TokenEndpointResponse,
  target: Storage,
  previous?: string,
) {
  const refresh = result.refresh_token ?? previous;
  if (result.token_type !== "bearer" || !result.expires_in || !refresh)
    throw new CliError("Neatseo did not issue a complete session.");
  target.save({
    origin,
    clientId,
    refresh,
    access: result.access_token,
    expires: Date.now() + 1000 * result.expires_in,
  });
  return result.access_token;
}

export async function accessToken(
  session: Session,
  target: Storage = store,
  resource = "/api/v1",
) {
  if (session.expires > Date.now() + 30_000) return session.access;
  const as = endpoints(session.origin);
  const client = { client_id: session.clientId };
  const response = await oauth.refreshTokenGrantRequest(
    as,
    client,
    oauth.None(),
    session.refresh,
    options(session.origin, resource),
  );
  const tokens = await oauth.processRefreshTokenResponse(as, client, response);
  return save(
    session.origin,
    session.clientId,
    tokens,
    target,
    session.refresh,
  );
}

export async function logout(
  session: Session,
  target: Storage = store,
  resource = "/api/v1",
) {
  const response = await oauth.revocationRequest(
    endpoints(session.origin),
    { client_id: session.clientId },
    oauth.None(),
    session.refresh,
    {
      ...options(session.origin, resource),
      additionalParameters: { token_type_hint: "refresh_token" },
    },
  );
  await oauth.processRevocationResponse(response);
  target.remove();
}

function openBrowser(url: string) {
  const args =
    process.platform === "darwin"
      ? ["open"]
      : process.platform === "win32"
        ? ["explorer.exe"]
        : ["xdg-open"];
  try {
    const proc = Bun.spawnSync([...args, url], {
      stdout: "ignore",
      stderr: "ignore",
    });
    return proc.success;
  } catch {
    return false;
  }
}

export async function login(
  origin: string,
  scope: string,
  launch: boolean,
  target: Storage = store,
  resource = "/api/v1",
  setup?: "workspace" | "project",
) {
  const as = endpoints(origin);
  const state = oauth.generateRandomState();
  const verifier = oauth.generateRandomCodeVerifier();
  const callback = Promise.withResolvers<URL>();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    development: false,
    fetch(request) {
      const url = new URL(request.url);
      if (
        request.method !== "GET" ||
        url.origin !== server.url.origin ||
        url.pathname !== "/callback" ||
        url.searchParams.get("state") !== state
      )
        return new Response("Invalid sign-in request.", { status: 400 });
      callback.resolve(url);
      return new Response(
        "Return to the terminal to finish signing in to Neatseo.",
        {
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "no-store",
            "Referrer-Policy": "no-referrer",
          },
        },
      );
    },
  });
  try {
    const redirect = new URL("/callback", server.url).href;
    const registration = await oauth.dynamicClientRegistrationRequest(
      as,
      {
        client_name:
          resource === "/api/mcp" ? "Neatseo CLI MCP" : "Neatseo CLI",
        redirect_uris: [redirect],
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
      },
      options(origin, resource),
    );
    const client =
      await oauth.processDynamicClientRegistrationResponse(registration);
    const authorize = new URL("/api/oauth/authorize", origin);
    authorize.search = new URLSearchParams({
      response_type: "code",
      client_id: client.client_id,
      redirect_uri: redirect,
      scope,
      state,
      code_challenge: await oauth.calculatePKCECodeChallenge(verifier),
      code_challenge_method: "S256",
      resource: origin + resource,
      ...(setup && { setup }),
    }).toString();
    if (!launch || !openBrowser(authorize.href)) console.error(authorize.href);
    if (setup)
      console.error(
        "Finish setup in the browser, then choose Allow access. If the website is already saved, choose Use existing website.",
      );
    const timer = setTimeout(
      () =>
        callback.reject(
          new CliError(
            setup
              ? "Setup timed out. If you saved the website, run neatseo login --url " +
                  origin +
                  " --scopes " +
                  scope.split(" ").join(",") +
                  " and select the existing project. Otherwise repeat the create command."
              : "Sign-in timed out. Restart the connection from the CLI.",
            3,
            "SIGN_IN_TIMEOUT",
          ),
        ),
      agentConsentLifetimeMs,
    );
    const url = await callback.promise.finally(() => clearTimeout(timer));
    const params = oauth.validateAuthResponse(as, client, url, state);
    const response = await oauth.authorizationCodeGrantRequest(
      as,
      client,
      oauth.None(),
      params,
      redirect,
      verifier,
      options(origin, resource),
    );
    const tokens = await oauth.processAuthorizationCodeResponse(
      as,
      client,
      response,
    );
    save(origin, client.client_id, tokens, target);
    return { connected: true, origin, scopes: tokens.scope?.split(" ") };
  } finally {
    await server.stop();
  }
}
