// Security

import type { GrantProps, GrantResponse } from "@/types/connect";
// Types
import type { Response } from "@/types/response";
import { generateCodeChallenge } from "@/utils/code-challenge";
import { generate } from "@/utils/tokens";

/**
 * Returns a URL that the user can be redirected to in order to grant
 * access to their Threads account.
 *
 * @param client_id - The app ID
 * @param redirect_uri - The redirect URI
 * @param scopes - The scopes
 *
 * @returns The URL to redirect to
 */
export async function baseGrant({
  base,
  client_id,
  redirect_uri,
  scopes,
  params = {},
  delimiter = ",",
  noChallenge = false,
}: GrantProps & {
  readonly base: string;
  params?: Record<string, string>;
  readonly delimiter?: string;
  readonly noChallenge?: boolean;
}): Promise<Response<GrantResponse | null>> {
  const url = new URL(base);

  url.searchParams.set("client_id", client_id);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", redirect_uri);
  url.searchParams.set("scope", scopes.join(delimiter));

  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }

  const csrf_token = generate();

  // The state param must never contain the PKCE verifier (csrf_token) —
  // it travels in the authorization URL and the OAuth redirect. We use the
  // S256 challenge, which is safe to expose and lets consumers verify the
  // returned state by recomputing the hash of their stored csrf_token.
  const challenge = await generateCodeChallenge({ code: csrf_token });

  url.searchParams.set("state", challenge);

  if (!noChallenge) {
    url.searchParams.set("code_challenge", challenge);
    url.searchParams.set("code_challenge_method", "S256");
  }

  return {
    data: {
      url: url.toString(),
      csrf_token,
    },
    error: null,
  };
}
