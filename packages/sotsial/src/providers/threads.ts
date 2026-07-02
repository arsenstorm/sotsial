// Base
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
import type { ErrorResponse } from "@/types/error";
import type { ThreadsConfig } from "@/types/providers";
import type { PublishProps } from "@/types/publish";
import type { Response } from "@/types/response";
import type {
  RefreshAccessTokenProps,
  RefreshAccessTokenResponse,
} from "@/types/token";

// Security
import { toMediaArray } from "@/utils/media";
import { timestamp } from "@/utils/timestamp";

interface PublishContainerSuccess {
  account_id: string;
  post_id: string;
  success: boolean;
}

const API_BASE = "https://graph.threads.net/v1.0";
const MAX_CAROUSEL_ITEMS = 20;
const STATUS_POLL_MAX_ATTEMPTS = 30;
const STATUS_POLL_INTERVAL_MS = 5000;

export class Threads extends Provider<ThreadsConfig, Account> {
  constructor({
    config,
    accounts,
  }: Readonly<{
    config: ThreadsConfig;
    accounts?: Account | Account[];
  }>) {
    super({
      config: {
        ...config,
        scopes: config.scopes ?? ["threads_basic", "threads_content_publish"],
      },
      accounts,
    });
  }

  /**
   * Returns a URL that the user can be redirected to in order to grant
   * access to their Threads account.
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
      base: "https://threads.net/oauth/authorize",
      scopes,
    });
  }

  /**
   * Validates a Threads access token.
   *
   * @param access_token - The access token to validate
   * @param scopes - The required scopes
   *
   * @returns The granted scopes and the expiry date of the access token.
   */
  async validate({
    access_token,
    scopes,
  }: Omit<ValidateProps, "client_id" | "client_secret">): Promise<
    Response<ValidateResponse | null>
  > {
    try {
      const response = await fetch(`${API_BASE}/me?fields=id`, {
        headers: { Authorization: `Bearer ${access_token}` },
      });

      if (!response.ok) {
        return {
          data: null,
          error: {
            message: "Threads access token is invalid or expired",
          },
        };
      }

      // ponytail: Threads does not support token introspection (debug_token
      // fails for Threads tokens), so a liveness check is the strongest
      // validation available. Scopes are echoed back from the request.
      return {
        data: {
          scopes: scopes ?? this.config.scopes ?? [],
          expires: undefined,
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
              : "Failed to validate Threads access token",
        },
      };
    }
  }

  /**
   * Exchanges a Threads code for useful tokens.
   *
   * @param code - The code to exchange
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

      // Step 1: Exchange code for access token
      const accessTokenResponse = await fetch(
        "https://graph.threads.net/oauth/access_token",
        {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            client_id: this.config.clientId,
            client_secret: this.config.clientSecret,
            grant_type: "authorization_code",
            redirect_uri: this.config.redirectUri,
            code,
          }),
        }
      );

      if (!accessTokenResponse.ok) {
        throw new Error("Failed to exchange Threads code for access token");
      }

      const { access_token } = await accessTokenResponse.json();

      // Step 2: Exchange the short-lived token for a long-lived one.
      // This endpoint requires query parameters.
      const longLivedUrl = new URL("https://graph.threads.net/access_token");
      longLivedUrl.searchParams.set("grant_type", "th_exchange_token");
      longLivedUrl.searchParams.set("client_secret", this.config.clientSecret);
      longLivedUrl.searchParams.set("access_token", access_token);

      const longLivedResponse = await fetch(longLivedUrl);

      if (!longLivedResponse.ok) {
        throw new Error("Failed to exchange access token for refresh token");
      }

      const { access_token: longLivedToken, expires_in } =
        await longLivedResponse.json();

      // Step 3: Validate the long-lived token
      const validation = await this.validate({
        access_token: longLivedToken,
        scopes: this.config.scopes ?? [],
      });

      if (validation.error) {
        return { data: null, error: validation.error };
      }

      // Step 4: Get user ID - This is required due to an issue with the access token endpoint
      const userResponse = await fetch(
        `${API_BASE}/me?fields=id,name,username,threads_profile_picture_url`,
        {
          headers: { Authorization: `Bearer ${access_token}` },
        }
      );

      if (!userResponse.ok) {
        throw await threadsError(userResponse, "Failed to get Threads user id");
      }

      const data = await userResponse.json();

      return {
        data: {
          // In the case of Threads, the long-lived access token doubles as
          // the credential we refresh later, so no separate refresh token.
          access_token: longLivedToken,
          refresh_token: undefined,
          account_id: data.id,
          expiry: timestamp(expires_in),
          details: {
            name: data.name ?? null,
            username: data.username ?? null,
            avatar_url: data.threads_profile_picture_url ?? null,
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
              : "Failed to exchange Threads code",
        },
      };
    }
  }

  /**
   * Refreshes a Threads access token or refresh token.
   *
   * @param token - The token to refresh
   *
   * @returns The new access token, refresh token, and expiry date
   */
  async refresh({
    token,
  }: Omit<RefreshAccessTokenProps, "client_id" | "client_secret">): Promise<
    Response<RefreshAccessTokenResponse | null>
  > {
    const url = new URL("https://graph.threads.net/refresh_access_token");
    url.searchParams.set("grant_type", "th_refresh_token");
    url.searchParams.set("access_token", token);

    const response = await fetch(url);

    if (!response.ok) {
      return {
        data: null,
        error: {
          message: "Failed to refresh Threads access token",
        },
      };
    }

    const data = await response.json();

    return {
      data: {
        token: data.access_token,
        expires_in: data.expires_in,
      },
      error: null,
    };
  }

  /**
   * Publishes a post to Threads.
   *
   * @param post - The post to publish
   *
   * @returns The response from the publish request
   */
  async publish({ post }: PublishProps<"threads">): Promise<
    Response<
      | {
          success: boolean;
          post_id: string;
          account_id: string;
        }[]
      | null
    >
  > {
    if (this.accounts.length === 0) {
      throw new Error("No account connected");
    }

    const mediaArray = toMediaArray(post?.media);

    const validationError = validateThreadsPost(post, mediaArray);
    if (validationError) {
      return { data: null, error: validationError };
    }

    try {
      const data: {
        success: boolean;
        post_id: string;
        account_id: string;
      }[] = [];
      const errors: ErrorResponse[] = [];

      for (const account of this.accounts) {
        try {
          const containerId =
            mediaArray.length <= 1
              ? await this.createSingleContainer(account, post)
              : await this.createCarouselContainer(account, post);

          // Containers (especially video) process asynchronously and must be
          // FINISHED before they can be published
          await this.waitForContainer(account, containerId);

          const result = await this.publishContainer(account, containerId);
          data.push(result);
        } catch (error) {
          errors.push({
            message:
              error instanceof Error
                ? error.message
                : "Failed to publish to Threads",
            details: { account_id: account.id },
          });
        }
      }

      return {
        data,
        error:
          errors.length > 0
            ? {
                message: "Failed to publish post",
                details: errors,
              }
            : null,
      };
    } catch (error) {
      return {
        data: null,
        error: {
          message:
            error instanceof Error ? error.message : "Failed to publish post",
          hint: "Please try again later",
        },
      };
    }
  }

  /**
   * Creates a single container with 0 or 1 media items and returns its ID.
   */
  private async createSingleContainer(
    account: Account,
    post: PublishProps<"threads">["post"]
  ): Promise<string> {
    const url = new URL(`${API_BASE}/${account.id}/threads`);
    url.searchParams.set("media_type", "TEXT");
    url.searchParams.set("text", post?.text ?? "");
    applyPostOptions(url, post);

    const media = toMediaArray(post?.media)[0];

    if (media) {
      if (media.type === "image") {
        url.searchParams.set("media_type", "IMAGE");
        url.searchParams.set("image_url", media.url);
      } else if (media.type === "video") {
        url.searchParams.set("media_type", "VIDEO");
        url.searchParams.set("video_url", media.url);
      }

      if (media.alt_text) {
        url.searchParams.set("alt_text", media.alt_text);
      }
    }

    const response = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${account.access_token}` },
    });

    if (!response.ok) {
      throw await threadsError(response, "Failed to create container");
    }

    const data = await response.json();

    return data.id;
  }

  /**
   * Creates a carousel container with multiple media items and returns
   * its ID.
   */
  private async createCarouselContainer(
    account: Account,
    post: PublishProps<"threads">["post"]
  ): Promise<string> {
    const mediaArray = toMediaArray(post?.media);

    // Upload each media item as a carousel child
    const children = await Promise.all(
      mediaArray.map(async (media) => {
        if (!["image", "video"].includes(media.type)) {
          throw new Error(`Invalid media type: ${media.type}`);
        }

        const url = new URL(`${API_BASE}/${account.id}/threads`);
        url.searchParams.set("is_carousel_item", "true");
        url.searchParams.set(
          "media_type",
          media.type === "image" ? "IMAGE" : "VIDEO"
        );
        url.searchParams.set(
          media.type === "image" ? "image_url" : "video_url",
          media.url
        );

        if (media.alt_text) {
          url.searchParams.set("alt_text", media.alt_text);
        }

        const response = await fetch(url, {
          method: "POST",
          headers: { Authorization: `Bearer ${account.access_token}` },
        });

        if (!response.ok) {
          throw await threadsError(response, "Failed to upload media");
        }

        const data = await response.json();

        return data.id as string;
      })
    );

    // Create the carousel from the children
    const url = new URL(`${API_BASE}/${account.id}/threads`);
    url.searchParams.set("media_type", "CAROUSEL");
    url.searchParams.set("children", children.join(","));
    url.searchParams.set("text", post?.text ?? "");
    applyPostOptions(url, post);

    const response = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${account.access_token}` },
    });

    if (!response.ok) {
      throw await threadsError(response, "Failed to create carousel");
    }

    const data = await response.json();

    return data.id;
  }

  /**
   * Polls a container until Threads has finished processing it.
   */
  private async waitForContainer(
    account: Account,
    containerId: string
  ): Promise<void> {
    for (let attempt = 0; attempt < STATUS_POLL_MAX_ATTEMPTS; attempt++) {
      const response = await fetch(
        `${API_BASE}/${containerId}?fields=status,error_message`,
        {
          headers: { Authorization: `Bearer ${account.access_token}` },
        }
      );

      if (!response.ok) {
        throw await threadsError(response, "Failed to check container status");
      }

      const body = await response.json();
      const status = body.status;

      if (status === "FINISHED" || status === "PUBLISHED") {
        return;
      }

      if (status === "ERROR" || status === "EXPIRED") {
        throw new Error(
          `Threads failed to process the post: ${body.error_message ?? status}`
        );
      }

      // Text and image containers are usually ready immediately, so check
      // first and only sleep while Threads reports IN_PROGRESS
      await new Promise((resolve) =>
        setTimeout(resolve, STATUS_POLL_INTERVAL_MS)
      );
    }

    throw new Error("Timed out waiting for the Threads container to be ready");
  }

  /**
   * Publishes a container that has been created
   */
  private async publishContainer(
    account: Account,
    containerId: string
  ): Promise<PublishContainerSuccess> {
    const url = new URL(`${API_BASE}/${account.id}/threads_publish`);
    url.searchParams.set("creation_id", containerId);

    const response = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${account.access_token}` },
    });

    if (!response.ok) {
      throw await threadsError(response, "Failed to publish post");
    }

    const data = await response.json();

    return {
      success: true,
      post_id: data.id,
      account_id: account.id,
    };
  }
}

/**
 * Applies top-level post options to a container creation URL.
 */
function applyPostOptions(
  url: URL,
  post: PublishProps<"threads">["post"]
): void {
  const options = post.options;

  if (!options) {
    return;
  }

  if (options.reply_control) {
    url.searchParams.set("reply_control", options.reply_control);
  }

  if (options.topic_tag) {
    url.searchParams.set("topic_tag", options.topic_tag);
  }

  if (options.quote_post_id) {
    url.searchParams.set("quote_post_id", options.quote_post_id);
  }

  if (options.reply_to_id) {
    url.searchParams.set("reply_to_id", options.reply_to_id);
  }

  if (options.link_attachment) {
    url.searchParams.set("link_attachment", options.link_attachment);
  }
}

function validateThreadsPost(
  post: PublishProps<"threads">["post"],
  mediaArray: { type: string }[]
): ErrorResponse | null {
  if (post.options?.link_attachment && mediaArray.length > 0) {
    return {
      message: "Threads link attachments are only allowed on text-only posts",
    };
  }

  if (mediaArray.length > MAX_CAROUSEL_ITEMS) {
    return {
      message: `Threads only allows up to ${MAX_CAROUSEL_ITEMS} media items per carousel`,
    };
  }

  return null;
}

/**
 * Builds an Error from a Threads Graph API error response.
 */
async function threadsError(
  response: globalThis.Response,
  context: string
): Promise<Error> {
  let details: {
    message?: string;
    code?: number;
    error_subcode?: number;
    error_user_msg?: string;
  } = {};

  try {
    details = (await response.json())?.error ?? {};
  } catch {
    // Non-JSON error body - fall through to the generic message
  }

  const code = details.code
    ? ` (code ${details.code}${details.error_subcode ? `/${details.error_subcode}` : ""})`
    : "";

  return new Error(
    `${context}: ${details.error_user_msg ?? details.message ?? "Unknown error"}${code}`
  );
}

export default Threads;
