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
import type { ErrorResponse } from "@/types/error";
import type { LinkedInConfig } from "@/types/providers";
import type { PublishProps } from "@/types/publish";
import type { Response } from "@/types/response";
import type {
  RefreshAccessTokenProps,
  RefreshAccessTokenResponse,
} from "@/types/token";
// Security
import { openMediaStream, toMediaArray } from "@/utils/media";
import { timestamp } from "@/utils/timestamp";

interface MediaItem {
  alt_text?: string;
  file?: File;
  type: string;
  url?: string;
}

const REST_BASE = "https://api.linkedin.com/rest";
const VIDEO_POLL_MAX_ATTEMPTS = 30;
const VIDEO_POLL_INTERVAL_MS = 10_000;

export class LinkedIn extends Provider<LinkedInConfig, Account> {
  private readonly version: string;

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

    this.version = config.version ?? "202506";
  }

  private restHeaders(token: string): Record<string, string> {
    return {
      Authorization: `Bearer ${token}`,
      "LinkedIn-Version": this.version,
      "X-Restli-Protocol-Version": "2.0.0",
      "Content-Type": "application/json",
    };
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
  async validate({
    access_token,
    scopes,
  }: Omit<ValidateProps, "client_id" | "client_secret">): Promise<
    Response<ValidateResponse | null>
  > {
    try {
      const response = await fetch(
        "https://www.linkedin.com/oauth/v2/introspectToken",
        {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            client_id: this.config.clientId,
            client_secret: this.config.clientSecret,
            token: access_token,
          }),
        }
      );

      const body = await response.json();

      if (!(response.ok && body.active)) {
        return {
          data: null,
          error: {
            message: "LinkedIn access token is invalid or expired",
          },
        };
      }

      const granted_scopes: string[] = body.scope?.split(",") ?? [];

      if (!scopes.every((required) => granted_scopes.includes(required))) {
        return {
          data: null,
          error: {
            message: `Invalid scope(s). Missing: ${scopes
              .filter((required) => !granted_scopes.includes(required))
              .join(", ")}`,
            hint: "The necessary permissions are not set for this connection.",
          },
        };
      }

      return {
        data: {
          scopes: granted_scopes,
          ...(body.expires_at
            ? { expires: new Date(body.expires_at * 1000) }
            : {}),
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
              : "Failed to validate LinkedIn access token",
        },
      };
    }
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
   * @param token - The refresh token
   *
   * @note Programmatic refresh tokens are only issued to approved LinkedIn
   * partner applications; for other apps this call fails and the account
   * must be reconnected.
   *
   * @returns The new access token, refresh token, and expiry date
   */
  async refresh({
    token,
  }: Omit<RefreshAccessTokenProps, "client_id" | "client_secret"> & {
    option?: "refresh_token";
  }): Promise<Response<RefreshAccessTokenResponse | null>> {
    const response = await fetch(
      "https://www.linkedin.com/oauth/v2/accessToken",
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: token,
          client_id: this.config.clientId,
          client_secret: this.config.clientSecret,
        }),
      }
    );

    const data = await response.json();

    if (!response.ok) {
      return {
        data: null,
        error: {
          message: `Failed to refresh LinkedIn access token: ${
            data.error_description ?? data.error ?? "Unknown error"
          }`,
        },
      };
    }

    return {
      data: {
        token: data.access_token,
        expires_in: data.expires_in,
        ...(data.refresh_token ? { refresh_token: data.refresh_token } : {}),
      },
      error: null,
    };
  }

  /**
   * Publishes a post to LinkedIn.
   *
   * @param post - The post to publish
   *
   * @returns The response from the publish request
   */
  async publish({ post }: PublishProps<"linkedin">): Promise<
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

    const validationError = validateLinkedInPost(post, mediaArray);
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
                : "Failed to publish to LinkedIn",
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
    post: PublishProps<"linkedin">["post"],
    mediaArray: MediaItem[]
  ): Promise<{ success: boolean; post_id: string; account_id: string }> {
    const author = `urn:li:person:${account.id}`;
    const content = await this.buildContent(account, post, mediaArray);

    const body = {
      author,
      commentary: post.text,
      visibility:
        post.options?.visibility === "connections" ? "CONNECTIONS" : "PUBLIC",
      distribution: {
        feedDistribution: "MAIN_FEED",
        targetEntities: [],
        thirdPartyDistributionChannels: [],
      },
      lifecycleState: "PUBLISHED",
      isReshareDisabledByAuthor: false,
      ...(content ? { content } : {}),
    };

    const response = await fetch(`${REST_BASE}/posts`, {
      method: "POST",
      headers: this.restHeaders(account.access_token),
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      throw await linkedinError(response, "Failed to publish post");
    }

    const postId = response.headers.get("x-restli-id");

    if (!postId) {
      throw new Error("LinkedIn did not return a post ID");
    }

    return {
      success: true,
      post_id: postId,
      account_id: account.id,
    };
  }

  /**
   * Builds the post `content` object: an article share, a single media
   * item, or a multi-image collection.
   */
  private async buildContent(
    account: Account,
    post: PublishProps<"linkedin">["post"],
    mediaArray: MediaItem[]
  ): Promise<Record<string, unknown> | null> {
    const article = post.options?.article;

    if (article) {
      return {
        article: {
          source: article.source,
          ...(article.title ? { title: article.title } : {}),
          ...(article.description ? { description: article.description } : {}),
        },
      };
    }

    if (mediaArray.length === 0) {
      return null;
    }

    const uploads: { id: string; altText?: string }[] = [];

    for (const media of mediaArray) {
      const urn =
        media.type === "video"
          ? await this.uploadVideo(account, media)
          : await this.uploadImage(account, media);

      uploads.push({
        id: urn,
        ...(media.alt_text ? { altText: media.alt_text } : {}),
      });
    }

    if (uploads.length === 1) {
      return { media: uploads[0] };
    }

    return { multiImage: { images: uploads } };
  }

  /**
   * Uploads an image and returns its URN.
   */
  private async uploadImage(
    account: Account,
    media: MediaItem
  ): Promise<string> {
    const initResponse = await fetch(
      `${REST_BASE}/images?action=initializeUpload`,
      {
        method: "POST",
        headers: this.restHeaders(account.access_token),
        body: JSON.stringify({
          initializeUploadRequest: {
            owner: `urn:li:person:${account.id}`,
          },
        }),
      }
    );

    if (!initResponse.ok) {
      throw await linkedinError(
        initResponse,
        "Failed to initialize image upload"
      );
    }

    const { value } = await initResponse.json();
    const stream = await openMediaStream(media);

    const uploadResponse = await fetch(value.uploadUrl, {
      method: "PUT",
      headers: { Authorization: `Bearer ${account.access_token}` },
      body: await stream.read(stream.size),
    });

    if (!uploadResponse.ok) {
      throw await linkedinError(uploadResponse, "Failed to upload image");
    }

    return value.image;
  }

  /**
   * Uploads a video via initialize -> ranged PUTs -> finalize, then waits
   * for LinkedIn to finish processing it.
   */
  private async uploadVideo(
    account: Account,
    media: MediaItem
  ): Promise<string> {
    // Stream the media so only one chunk is held in memory at a time
    const stream = await openMediaStream(media);

    const initResponse = await fetch(
      `${REST_BASE}/videos?action=initializeUpload`,
      {
        method: "POST",
        headers: this.restHeaders(account.access_token),
        body: JSON.stringify({
          initializeUploadRequest: {
            owner: `urn:li:person:${account.id}`,
            fileSizeBytes: stream.size,
          },
        }),
      }
    );

    if (!initResponse.ok) {
      throw await linkedinError(
        initResponse,
        "Failed to initialize video upload"
      );
    }

    const { value } = await initResponse.json();
    const uploadedPartIds: string[] = [];

    // uploadInstructions are contiguous ascending byte ranges, so
    // sequential reads line up with them exactly
    for (const instruction of value.uploadInstructions ?? []) {
      const chunk = await stream.read(
        instruction.lastByte - instruction.firstByte + 1
      );

      const uploadResponse = await fetch(instruction.uploadUrl, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${account.access_token}`,
          "Content-Type": "application/octet-stream",
        },
        body: chunk,
      });

      if (!uploadResponse.ok) {
        throw await linkedinError(
          uploadResponse,
          "Failed to upload video chunk"
        );
      }

      const etag = uploadResponse.headers.get("etag");

      if (!etag) {
        throw new Error("LinkedIn did not return an ETag for a video chunk");
      }

      uploadedPartIds.push(etag);
    }

    const finalizeResponse = await fetch(
      `${REST_BASE}/videos?action=finalizeUpload`,
      {
        method: "POST",
        headers: this.restHeaders(account.access_token),
        body: JSON.stringify({
          finalizeUploadRequest: {
            video: value.video,
            uploadToken: value.uploadToken ?? "",
            uploadedPartIds,
          },
        }),
      }
    );

    if (!finalizeResponse.ok) {
      throw await linkedinError(
        finalizeResponse,
        "Failed to finalize video upload"
      );
    }

    await this.waitForVideoReady(account, value.video);

    return value.video;
  }

  /**
   * Polls a video's processing status until it is available.
   */
  private async waitForVideoReady(
    account: Account,
    videoUrn: string
  ): Promise<void> {
    for (let attempt = 0; attempt < VIDEO_POLL_MAX_ATTEMPTS; attempt++) {
      await new Promise((resolve) =>
        setTimeout(resolve, VIDEO_POLL_INTERVAL_MS)
      );

      const response = await fetch(
        `${REST_BASE}/videos/${encodeURIComponent(videoUrn)}`,
        {
          headers: this.restHeaders(account.access_token),
        }
      );

      if (!response.ok) {
        throw await linkedinError(response, "Failed to check video status");
      }

      const body = await response.json();

      if (body.status === "PROCESSING_FAILED") {
        throw new Error("LinkedIn failed to process the video");
      }

      if (body.status === "AVAILABLE") {
        return;
      }
    }
    // Still processing after 5 minutes - proceed and let the post call
    // surface an error if the video genuinely is not ready.
  }
}

function validateLinkedInPost(
  post: PublishProps<"linkedin">["post"],
  mediaArray: MediaItem[]
): ErrorResponse | null {
  if (!post.text?.trim()) {
    return {
      message: "LinkedIn posts require text",
    };
  }

  if (post.options?.article && mediaArray.length > 0) {
    return {
      message: "A LinkedIn post cannot have both an article link and media",
    };
  }

  for (const media of mediaArray) {
    if (!(media.url || media.file)) {
      return {
        message: "Each LinkedIn media item needs a url or a file",
      };
    }
  }

  const videos = mediaArray.filter((media) => media.type === "video");

  if (videos.length > 1 || (videos.length === 1 && mediaArray.length > 1)) {
    return {
      message: "LinkedIn posts support one video with no other media",
      hint: "Publish the video on its own, or images without a video.",
    };
  }

  return null;
}

/**
 * Builds an Error from a LinkedIn API error response.
 */
async function linkedinError(
  response: globalThis.Response,
  context: string
): Promise<Error> {
  let body: { message?: string; serviceErrorCode?: number; status?: number } =
    {};

  try {
    body = await response.json();
  } catch {
    // Non-JSON error body - fall through to the generic message
  }

  const code = body.serviceErrorCode ? ` (code ${body.serviceErrorCode})` : "";

  return new Error(`${context}: ${body.message ?? "Unknown error"}${code}`);
}

export default LinkedIn;
