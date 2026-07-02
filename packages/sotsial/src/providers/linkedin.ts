// Base

import jwt from "jsonwebtoken";
import Provider from "@/base/provider";
// Types
import type { Account } from "@/types/auth";
import type {
  ExchangeProps,
  ExchangeResponse,
  GrantProps,
  GrantResponse,
  ValidateProps,
  ValidateResponse,
} from "@/types/connect";
import type { LinkedInConfig } from "@/types/providers";
import type { PublishProps } from "@/types/publish";
import type { Response } from "@/types/response";
import type {
  RefreshAccessTokenProps,
  RefreshAccessTokenResponse,
} from "@/types/token";
// Security
import { timestamp } from "@/utils/timestamp";

export class LinkedIn extends Provider<LinkedInConfig, Account> {
  constructor({
    config,
    accounts,
  }: Readonly<{
    config: LinkedInConfig;
    accounts?: Account | Account[];
  }>) {
    super({
      config: {
        ...config,
        scopes: config.scopes ?? [
          "openid",
          "profile",
          "email",
          "w_member_social",
        ],
      },
      accounts,
    });
  }

  /**
   * Returns a URL that the user can be redirected to in order to grant
   * access to their LinkedIn account.
   *
   * @param client_id - The client ID
   * @param redirect_uri - The redirect URI
   * @param scopes - The scopes
   *
   * @returns The URL to redirect to
   */
  grant(
    { scopes }: Omit<GrantProps, "client_id" | "redirect_uri"> = {
      scopes: this.config.scopes ?? [],
    }
  ): Promise<Response<GrantResponse | null>> {
    return super.grant({
      base: "https://www.linkedin.com/oauth/v2/authorization",
      scopes,
      noChallenge: true,
    });
  }

  /**
   * Validates a LinkedIn access token against the required scopes.
   *
   * @param access_token - The access token to validate
   * @param scopes - The required scopes
   *
   * @returns The granted scopes and the expiry date of the access token.
   */
  validate({
    access_token,
    scopes,
  }: Omit<ValidateProps, "client_id" | "client_secret">): Promise<
    Response<ValidateResponse | null>
  > {
    // TODO: Implement this

    return super.validate({
      access_token,
      scopes,
    });
  }

  /**
   * Exchanges a LinkedIn code for useful tokens.
   *
   * @param code - The code to exchange
   *
   * @note it appears that LinkedIn does not support the CSRF token.
   *
   * @returns The refresh token, long-lived access token, account ID, and expiry date
   */
  async exchange({
    code,
  }: Omit<
    ExchangeProps,
    "client_id" | "client_secret" | "redirect_uri"
  >): Promise<Response<ExchangeResponse | null>> {
    try {
      if (!this.config.redirectUri) {
        throw new Error("Redirect URI is required");
      }

      const tokenResponse = await fetch(
        "https://www.linkedin.com/oauth/v2/accessToken",
        {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            code,
            grant_type: "authorization_code",
            client_id: this.config.clientId,
            client_secret: this.config.clientSecret,
            redirect_uri: this.config.redirectUri,
          }),
        }
      );

      if (!tokenResponse.ok) {
        const error = await tokenResponse.text();
        throw new Error(`Failed to exchange LinkedIn code: ${error}`);
      }

      const { access_token, refresh_token, expires_in, id_token, scope } =
        await tokenResponse.json();

      const { data: scopeValidation } = this.local_validate({
        scopes: scope.split(","),
      });

      if (!scopeValidation?.valid) {
        throw new Error(
          "Invalid scopes - the user has not granted the required scopes."
        );
      }

      const decoded = jwt.decode(id_token) as unknown as {
        iss: string;
        aud: string;
        iat: number;
        exp: number;
        sub: string;
        name: string;
        given_name: string;
        family_name: string;
        picture: string;
        email: string;
        email_verified: string;
        locale: string;
      };

      let name: string | null = null;
      let avatarUrl: string | null = null;

      if (decoded) {
        name = decoded.name;
        avatarUrl = decoded.picture;
      }

      return {
        data: {
          access_token,
          refresh_token,
          account_id: decoded.sub,
          expiry: timestamp(expires_in),
          details: {
            name,
            username: null, // LinkedIn doesn't have usernames in the same way as other platforms
            avatar_url: avatarUrl,
          },
        },
        error: null,
      };
    } catch (error) {
      return {
        data: null,
        error: {
          message:
            error instanceof Error
              ? error.message
              : "Failed to exchange LinkedIn code",
        },
      };
    }
  }

  /**
   * Refreshes a LinkedIn access token.
   *
   * @param _props - The refresh props (not yet implemented)
   *
   * @returns The new access token, refresh token, and expiry date
   */
  refresh(
    _props: Omit<RefreshAccessTokenProps, "client_id" | "client_secret"> & {
      option?: "refresh_token";
    }
  ): Promise<Response<RefreshAccessTokenResponse | null>> {
    // TODO: Implement this

    return Promise.resolve({
      data: null,
      error: {
        message: "LinkedIn token refresh is not implemented",
      },
    });
  }

  /**
   * Publishes a post to LinkedIn.
   *
   * @param _props - The post to publish (LinkedIn publishing is not supported)
   *
   * @returns The response from the publish request
   */
  publish(_props: PublishProps<"linkedin">): Promise<
    Response<
      | {
          success: boolean;
          post_id: string;
          account_id: string;
        }[]
      | null
    >
  > {
    return Promise.resolve({
      data: null,
      error: {
        message: "LinkedIn publishing is not supported",
      },
    });
  }
}

export default LinkedIn;
