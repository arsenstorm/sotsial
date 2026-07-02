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
import type { TwitterConfig } from "@/types/providers";
import type { PublishProps } from "@/types/publish";
import type { Response } from "@/types/response";
import type {
  RefreshAccessTokenProps,
  RefreshAccessTokenResponse,
} from "@/types/token";

// Security
import { fetchMediaBytes, toMediaArray } from "@/utils/media";
import { timestamp } from "@/utils/timestamp";

interface MediaItem {
  file?: File;
  type: string;
  url?: string;
}

const API_BASE = "https://api.x.com/2";
// X APPEND segments must be 5 MB or less
const MEDIA_CHUNK_SIZE = 5 * 1024 * 1024;
const STATUS_POLL_MAX_ATTEMPTS = 30;
const STATUS_POLL_INTERVAL_MS = 10_000;
const MAX_IMAGES = 4;
const POLL_MIN_OPTIONS = 2;
const POLL_MAX_OPTIONS = 4;
const POLL_MIN_MINUTES = 5;
const POLL_MAX_MINUTES = 10_080;

export class Twitter extends Provider<TwitterConfig, Account> {
  constructor({
    config,
    accounts,
  }: Readonly<{
    config: TwitterConfig;
    accounts?: Account | Account[];
  }>) {
    super({
      config: {
        ...config,
        scopes: config.scopes ?? [
          "tweet.read",
          "tweet.write",
          "users.read",
          "offline.access",
        ],
      },
      accounts,
    });
  }

  private basicAuthHeader(): string {
    return `Basic ${Buffer.from(
      `${this.config.clientId}:${this.config.clientSecret}`
    ).toString("base64")}`;
  }

  /**
   * Returns a URL that the user can be redirected to in order to grant
   * access to their Twitter account.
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
      base: "https://twitter.com/i/oauth2/authorize",
      scopes,
      delimiter: " ",
    });
  }

  /**
   * Validates a Twitter access token.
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
      const response = await fetch(`${API_BASE}/users/me`, {
        headers: { Authorization: `Bearer ${access_token}` },
      });

      if (!response.ok) {
        return {
          data: null,
          error: {
            message: "Twitter access token is invalid or expired",
          },
        };
      }

      // ponytail: X has no token introspection endpoint, so a liveness check
      // is the strongest validation available. Scopes are echoed back from
      // the request.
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
              : "Failed to validate Twitter access token",
        },
      };
    }
  }

  /**
   * Exchanges a Twitter code for useful tokens.
   *
   * @param code - The code to exchange
   * @param csrf_token - The CSRF token
   *
   * @returns The refresh token, long-lived access token, account ID, and expiry date
   */
  async exchange({
    code,
    csrf_token,
  }: Omit<
    ExchangeProps,
    "client_id" | "client_secret" | "redirect_uri"
  >): Promise<Response<ExchangeResponse | null>> {
    try {
      if (!this.config.redirectUri) {
        throw new Error("Redirect URI is required");
      }

      // Exchange code for access token
      const tokenResponse = await fetch(`${API_BASE}/oauth2/token`, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Authorization: this.basicAuthHeader(),
        },
        body: new URLSearchParams({
          code,
          grant_type: "authorization_code",
          redirect_uri: this.config.redirectUri,
          code_verifier: csrf_token ?? "",
        }),
      });

      if (!tokenResponse.ok) {
        const error = await tokenResponse.text();
        throw new Error(`Failed to exchange Twitter code: ${error}`);
      }

      const { access_token, refresh_token, expires_in, scope } =
        await tokenResponse.json();

      // Validate the scopes
      const scopes = scope?.split(" ") ?? [];
      const { data: scopeValidation } = this.local_validate({
        scopes,
      });

      if (!scopeValidation?.valid) {
        throw new Error(
          "Invalid scopes - the user has not granted the required scopes."
        );
      }

      // Get user information
      const userResponse = await fetch(
        `${API_BASE}/users/me?user.fields=id,name,username,profile_image_url`,
        {
          headers: {
            Authorization: `Bearer ${access_token}`,
          },
        }
      );

      if (!userResponse.ok) {
        const error = await userResponse.text();
        throw new Error(`Failed to get Twitter user info: ${error}`);
      }

      const userData = await userResponse.json();
      const user = userData.data;

      return {
        data: {
          access_token,
          refresh_token,
          account_id: user.id,
          expiry: timestamp(expires_in),
          details: {
            name: user.name ?? null,
            username: user.username ?? null,
            avatar_url: user.profile_image_url ?? null,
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
              : "Failed to exchange Twitter code",
        },
      };
    }
  }

  /**
   * Refreshes a Twitter access token.
   *
   * @param token - The refresh token
   *
   * @returns The new access token, rotated refresh token, and expiry
   */
  async refresh({
    token,
  }: Omit<RefreshAccessTokenProps, "client_id" | "client_secret"> & {
    option?: "refresh_token";
  }): Promise<Response<RefreshAccessTokenResponse | null>> {
    const response = await fetch(`${API_BASE}/oauth2/token`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: this.basicAuthHeader(),
      },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: token,
      }),
    });

    const data = await response.json();

    if (!response.ok) {
      return {
        data: null,
        error: {
          message: `Failed to refresh Twitter access token: ${
            data.error_description ?? data.error ?? "Unknown error"
          }`,
        },
      };
    }

    return {
      data: {
        token: data.access_token,
        expires_in: data.expires_in,
        // X rotates refresh tokens - callers must store this
        refresh_token: data.refresh_token,
      },
      error: null,
    };
  }

  /**
   * Publishes a post to Twitter.
   *
   * @param post - The post to publish
   *
   * @returns The response from the publish request
   */
  async publish({ post }: PublishProps<"twitter">): Promise<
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

    const mediaArray: MediaItem[] = toMediaArray(post?.media);

    const validationError = validateTwitterPost(post, mediaArray);
    if (validationError) {
      return { data: null, error: validationError };
    }

    try {
      const results: {
        success: boolean;
        post_id: string;
        account_id: string;
      }[] = [];
      const errors: ErrorResponse[] = [];

      for (const account of this.accounts) {
        try {
          results.push(await this.publishForAccount(account, post, mediaArray));
        } catch (error) {
          errors.push({
            message:
              error instanceof Error
                ? error.message
                : "Failed to publish to Twitter",
            details: { account_id: account.id },
          });
        }
      }

      return {
        data: results.length > 0 ? results : null,
        error:
          errors.length > 0
            ? {
                message: "Failed to publish to some or all accounts",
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
          hint: "Please check your credentials and try again",
        },
      };
    }
  }

  private async publishForAccount(
    account: Account,
    post: PublishProps<"twitter">["post"],
    mediaArray: MediaItem[]
  ): Promise<{ success: boolean; post_id: string; account_id: string }> {
    const mediaIds: string[] = [];

    for (const media of mediaArray) {
      mediaIds.push(await this.uploadMedia(account, media));
    }

    const body = {
      ...(post.text ? { text: post.text } : {}),
      ...(mediaIds.length > 0 ? { media: { media_ids: mediaIds } } : {}),
      ...(post.options?.reply_settings
        ? { reply_settings: post.options.reply_settings }
        : {}),
      ...(post.options?.quote_tweet_id
        ? { quote_tweet_id: post.options.quote_tweet_id }
        : {}),
      ...(post.options?.reply_to_tweet_id
        ? { reply: { in_reply_to_tweet_id: post.options.reply_to_tweet_id } }
        : {}),
      ...(post.options?.poll
        ? {
            poll: {
              options: post.options.poll.options,
              duration_minutes: post.options.poll.duration_minutes,
            },
          }
        : {}),
    };

    const response = await fetch(`${API_BASE}/tweets`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${account.access_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      throw await twitterError(response, "Failed to publish post");
    }

    const result = await response.json();

    return {
      success: true,
      post_id: result.data.id,
      account_id: account.id,
    };
  }

  /**
   * Uploads one media item via the chunked v2 flow
   * (initialize -> append <=5MB segments -> finalize -> processing poll).
   */
  private async uploadMedia(
    account: Account,
    media: MediaItem
  ): Promise<string> {
    const { bytes, contentType } = await fetchMediaBytes(media);

    const initResponse = await fetch(`${API_BASE}/media/upload/initialize`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${account.access_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        media_type: contentType,
        total_bytes: bytes.byteLength,
        media_category: media.type === "video" ? "tweet_video" : "tweet_image",
      }),
    });

    if (!initResponse.ok) {
      throw await twitterError(
        initResponse,
        "Failed to initialize media upload"
      );
    }

    const initResult = await initResponse.json();
    const mediaId: string = initResult.data.id;

    for (
      let segmentIndex = 0;
      segmentIndex * MEDIA_CHUNK_SIZE < bytes.byteLength;
      segmentIndex++
    ) {
      const chunk = bytes.slice(
        segmentIndex * MEDIA_CHUNK_SIZE,
        (segmentIndex + 1) * MEDIA_CHUNK_SIZE
      );

      const form = new FormData();
      form.append("media", new Blob([chunk], { type: contentType }));
      form.append("segment_index", String(segmentIndex));

      const appendResponse = await fetch(
        `${API_BASE}/media/upload/${mediaId}/append`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${account.access_token}` },
          body: form,
        }
      );

      if (!appendResponse.ok) {
        throw await twitterError(
          appendResponse,
          "Failed to upload media chunk"
        );
      }
    }

    const finalizeResponse = await fetch(
      `${API_BASE}/media/upload/${mediaId}/finalize`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${account.access_token}` },
      }
    );

    if (!finalizeResponse.ok) {
      throw await twitterError(
        finalizeResponse,
        "Failed to finalize media upload"
      );
    }

    const finalizeResult = await finalizeResponse.json();

    if (finalizeResult.data?.processing_info) {
      await this.waitForMediaProcessing(
        account,
        mediaId,
        finalizeResult.data.processing_info.check_after_secs
      );
    }

    return mediaId;
  }

  /**
   * Polls the media processing status until it succeeds or fails.
   */
  private async waitForMediaProcessing(
    account: Account,
    mediaId: string,
    initialWaitSecs?: number
  ): Promise<void> {
    let waitMs = initialWaitSecs
      ? initialWaitSecs * 1000
      : STATUS_POLL_INTERVAL_MS;

    for (let attempt = 0; attempt < STATUS_POLL_MAX_ATTEMPTS; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));

      const response = await fetch(
        `${API_BASE}/media/upload?command=STATUS&media_id=${mediaId}`,
        {
          headers: { Authorization: `Bearer ${account.access_token}` },
        }
      );

      if (!response.ok) {
        throw await twitterError(response, "Failed to check media status");
      }

      const body = await response.json();
      const processingInfo = body.data?.processing_info;

      if (!processingInfo || processingInfo.state === "succeeded") {
        return;
      }

      if (processingInfo.state === "failed") {
        throw new Error("Twitter failed to process the media");
      }

      waitMs = processingInfo.check_after_secs
        ? processingInfo.check_after_secs * 1000
        : STATUS_POLL_INTERVAL_MS;
    }

    throw new Error("Timed out waiting for Twitter media processing");
  }
}

function validateTwitterPost(
  post: PublishProps<"twitter">["post"],
  mediaArray: MediaItem[]
): ErrorResponse | null {
  const poll = post.options?.poll;

  if (!(post.text || mediaArray.length > 0 || poll)) {
    return {
      message: "A Twitter post needs text, media, or a poll",
    };
  }

  if (poll && mediaArray.length > 0) {
    return {
      message: "A Twitter post cannot have both a poll and media",
    };
  }

  const videos = mediaArray.filter((media) => media.type === "video");

  if (videos.length > 1 || (videos.length === 1 && mediaArray.length > 1)) {
    return {
      message: "Twitter posts support one video with no other media",
      hint: "Publish the video on its own, or up to 4 images.",
    };
  }

  if (mediaArray.length > MAX_IMAGES) {
    return {
      message: `Twitter posts support at most ${MAX_IMAGES} images`,
    };
  }

  if (
    poll &&
    (poll.options.length < POLL_MIN_OPTIONS ||
      poll.options.length > POLL_MAX_OPTIONS ||
      poll.duration_minutes < POLL_MIN_MINUTES ||
      poll.duration_minutes > POLL_MAX_MINUTES)
  ) {
    return {
      message:
        "Twitter polls need 2-4 options and a duration of 5-10080 minutes",
    };
  }

  return null;
}

/**
 * Builds an Error from an X API error response, keeping the title/detail
 * so callers can tell failures apart.
 */
async function twitterError(
  response: globalThis.Response,
  context: string
): Promise<Error> {
  let body: {
    title?: string;
    detail?: string;
    errors?: { message?: string }[];
  } = {};

  try {
    body = await response.json();
  } catch {
    // Non-JSON error body - fall through to the generic message
  }

  const detail =
    body.detail ?? body.errors?.[0]?.message ?? body.title ?? "Unknown error";

  return new Error(`${context}: ${detail}`);
}

export default Twitter;
