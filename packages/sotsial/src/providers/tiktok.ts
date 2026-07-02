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
import type { TikTokConfig } from "@/types/providers";
import type { PublishProps } from "@/types/publish";
import type { StandardMediaOptions } from "@/types/publish/posts";
import type { Response } from "@/types/response";
import type {
  RefreshAccessTokenProps,
  RefreshAccessTokenResponse,
} from "@/types/token";

// Security
import { toMediaArray } from "@/utils/media";
import { timestamp } from "@/utils/timestamp";

interface TikTokProfileData {
  data?: {
    user?: {
      avatar_url?: string;
      display_name?: string;
      username?: string;
    };
  };
}

interface TikTokCreatorInfo {
  data: {
    comment_disabled: boolean;
    duet_disabled: boolean;
    max_video_post_duration_sec: number;
    privacy_level_options: string[];
    stitch_disabled: boolean;
  };
  error?: { code?: string };
}

interface TikTokPostInfoBase {
  brand_content_toggle: boolean;
  brand_organic_toggle: boolean;
  disable_comment: boolean;
  privacy_level: string;
}

interface TikTokVideoPostInfo extends TikTokPostInfoBase {
  disable_duet: boolean;
  disable_stitch: boolean;
  is_aigc?: boolean;
  title: string;
  video_cover_timestamp_ms?: number;
}

interface TikTokPhotoPostInfo extends TikTokPostInfoBase {
  auto_add_music?: boolean;
  description: string;
}

const PRIVACY_MAP = {
  public: "PUBLIC_TO_EVERYONE",
  mutual: "MUTUAL_FOLLOW_FRIENDS",
  private: "SELF_ONLY",
} as const;

const STATUS_POLL_MAX_ATTEMPTS = 30;
const STATUS_POLL_INTERVAL_MS = 10_000;
const TERMINAL_PUBLISH_STATUSES = new Set(["PUBLISH_COMPLETE", "FAILED"]);

export class TikTok extends Provider<TikTokConfig, Account> {
  constructor({
    config,
    accounts,
  }: Readonly<{
    config: TikTokConfig;
    accounts?: Account | Account[];
  }>) {
    super({
      config: {
        ...config,
        scopes: config.scopes ?? [
          "video.publish",
          "video.upload",
          "user.info.basic",
          "user.info.profile",
        ],
      },
      accounts,
    });
  }

  /**
   * Returns a URL that the user can be redirected to in order to grant
   * access to their TikTok account.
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
      base: "https://www.tiktok.com/v2/auth/authorize/",
      scopes,
      params: {
        // TikTok uses client_key instead of client_id
        client_key: this.config.clientId,
      },
    });
  }

  /**
   * Validates a TikTok access token against the required scopes.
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
        "https://open.tiktokapis.com/v2/user/info/?fields=open_id",
        {
          headers: { Authorization: `Bearer ${access_token}` },
        }
      );

      const result = await response.json();

      if (!response.ok || (result.error && result.error.code !== "ok")) {
        return {
          data: null,
          error: {
            message: "TikTok access token is invalid or expired",
            details: result.error ?? null,
          },
        };
      }

      // ponytail: TikTok has no scope introspection endpoint, so a token
      // liveness check is the strongest validation available. Scopes are
      // echoed back from the request.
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
              : "Failed to validate TikTok access token",
        },
      };
    }
  }

  /**
   * Exchanges a TikTok code for useful tokens.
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
      if (!csrf_token) {
        throw new Error("CSRF token is required for TikTok authorisation.");
      }

      if (!this.config.redirectUri) {
        throw new Error("Redirect URI is required");
      }

      const accessTokenResponse = await fetch(
        "https://open.tiktokapis.com/v2/oauth/token/",
        {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            client_key: this.config.clientId,
            client_secret: this.config.clientSecret,
            grant_type: "authorization_code",
            redirect_uri: this.config.redirectUri,
            code,
            code_verifier: csrf_token,
          }),
        }
      );

      if (!accessTokenResponse.ok) {
        throw new Error("Failed to exchange TikTok code for access token");
      }

      const data = await accessTokenResponse.json();

      // TikTok returns OAuth errors with HTTP 200 and an error body
      if (data.error) {
        throw new Error(
          `Failed to exchange TikTok code: ${data.error_description ?? data.error}`
        );
      }

      const {
        access_token,
        refresh_token,
        open_id,
        refresh_expires_in,
        scope,
      } = data;

      let profileData: TikTokProfileData | undefined;

      if (scope.split(",").includes("user.info.profile")) {
        const response = await fetch(
          "https://open.tiktokapis.com/v2/user/info/?fields=open_id,username,avatar_url,display_name",
          {
            method: "GET",
            headers: {
              Authorization: `Bearer ${access_token}`,
            },
          }
        );

        if (!response.ok) {
          throw new Error("Failed to get TikTok user profile");
        }

        profileData = await response.json();
      }

      return {
        data: {
          access_token,
          refresh_token,
          account_id: open_id,
          expiry: timestamp(refresh_expires_in),
          details: {
            name: profileData?.data?.user?.display_name ?? null,
            username: profileData?.data?.user?.username ?? null,
            avatar_url: profileData?.data?.user?.avatar_url ?? null,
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
              : "Failed to exchange TikTok code",
        },
      };
    }
  }

  /**
   * Refreshes a TikTok access token or refresh token.
   *
   * @param token - The token to refresh
   * @param option - The token to refresh
   *
   * @returns The new access token, refresh token, and expiry date
   */
  async refresh({
    token,
    option = "refresh_token",
  }: Omit<RefreshAccessTokenProps, "client_id" | "client_secret"> & {
    option?: "refresh_token";
  }): Promise<Response<RefreshAccessTokenResponse | null>> {
    const response = await fetch(
      "https://open.tiktokapis.com/v2/oauth/token/",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          client_key: this.config.clientId,
          client_secret: this.config.clientSecret,
          grant_type: option,
          refresh_token: token,
        }),
      }
    );

    if (!response.ok) {
      return {
        data: null,
        error: {
          message: "Failed to refresh TikTok access token",
        },
      };
    }

    const data = await response.json();

    // TikTok returns OAuth errors with HTTP 200 and an error body
    if (data.error) {
      return {
        data: null,
        error: {
          message: `Failed to refresh TikTok access token: ${
            data.error_description ?? data.error
          }`,
        },
      };
    }

    return {
      data: {
        token: data.access_token,
        expires_in: data.expires_in,
        // TikTok rotates refresh tokens - callers must store this
        refresh_token: data.refresh_token,
      },
      error: null,
    };
  }

  /**
   * Publishes a post to TikTok.
   *
   * @param post - The post to publish
   *
   * @returns The response from the publish request
   */
  async publish({ post }: PublishProps<"tiktok">): Promise<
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

    try {
      const mediaArray = toMediaArray(post?.media);
      const data: {
        success: boolean;
        post_id: string;
        account_id: string;
      }[] = [];
      const errors: ErrorResponse[] = [];

      const mixedTypeError = checkMixedMediaTypes(mediaArray);
      if (mixedTypeError) {
        return { data: null, error: mixedTypeError };
      }

      if (post.tk_type && post.tk_type !== mediaArray[0]?.type) {
        return {
          data: null,
          error: {
            message: `tk_type is "${post.tk_type}" but the media is of type "${mediaArray[0]?.type ?? "none"}"`,
          },
        };
      }

      for (const account of this.accounts) {
        const result = await this.publishForAccount(account, post, mediaArray);

        if (result.error) {
          errors.push(result.error);
          continue;
        }

        if (result.data) {
          data.push(result.data);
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
      console.error(error);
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
   * Publishes a TikTok post for a single account.
   */
  private async publishForAccount(
    account: Account,
    post: PublishProps<"tiktok">["post"],
    mediaArray: StandardMediaOptions[]
  ): Promise<
    Response<{
      success: boolean;
      post_id: string;
      account_id: string;
    } | null>
  > {
    const creatorInfo = await this.fetchCreatorInfo(account);

    if (!creatorInfo) {
      return makeAccountError("Failed to get creator info", account.id);
    }

    if (creatorInfo.error?.code !== "ok") {
      return makeAccountError(
        "Creator cannot post more content at this time",
        account.id
      );
    }

    if (mediaArray.length === 0) {
      return makeAccountError(
        "TikTok requires at least one media item (photo or video)",
        account.id
      );
    }

    const privacyLevel = resolvePrivacyLevel(post.privacy, creatorInfo);
    const privacyError = validatePrivacy(privacyLevel, creatorInfo, post);
    if (privacyError) {
      return makeAccountError(privacyError, account.id);
    }

    const publishId = await this.initPublish(
      account,
      mediaArray,
      post,
      creatorInfo,
      privacyLevel
    );

    if (!publishId) {
      return makeAccountError("Failed to create post", account.id);
    }

    const { status, failReason, postId } = await this.pollStatus(
      account,
      publishId
    );

    if (status !== "PUBLISH_COMPLETE") {
      return {
        data: null,
        error: {
          message: "Failed to publish post",
          details: {
            account_id: account.id,
            status,
            ...(failReason ? { fail_reason: failReason } : {}),
          },
        },
      };
    }

    return {
      data: {
        success: true,
        post_id: postId ?? publishId,
        account_id: account.id,
      },
      error: null,
    };
  }

  /**
   * Fetches creator info for an account.
   */
  private async fetchCreatorInfo(
    account: Account
  ): Promise<TikTokCreatorInfo | null> {
    const response = await fetch(
      "https://open.tiktokapis.com/v2/post/publish/creator_info/query/",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${account.access_token}`,
          "Content-Type": "application/json; charset=UTF-8",
        },
      }
    );

    if (!response.ok) {
      return null;
    }

    return (await response.json()) as TikTokCreatorInfo;
  }

  /**
   * Initializes a publish request and returns the publish ID, or undefined on failure.
   */
  private async initPublish(
    account: Account,
    mediaArray: StandardMediaOptions[],
    post: PublishProps<"tiktok">["post"],
    creatorInfo: TikTokCreatorInfo,
    privacyLevel: string
  ): Promise<string | undefined> {
    const mediaType = mediaArray[0]?.type;

    if (mediaType === "image") {
      return await this.initPhotoPost(
        account,
        mediaArray,
        buildPhotoPostInfo(post, creatorInfo, privacyLevel)
      );
    }

    if (mediaType === "video") {
      return await this.initVideoPost(
        account,
        mediaArray[0],
        buildVideoPostInfo(post, creatorInfo, privacyLevel)
      );
    }

    return;
  }

  private async initPhotoPost(
    account: Account,
    mediaArray: StandardMediaOptions[],
    postInfo: TikTokPhotoPostInfo
  ): Promise<string | undefined> {
    const response = await fetch(
      "https://open.tiktokapis.com/v2/post/publish/content/init/",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${account.access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          post_info: postInfo,
          source_info: {
            source: "PULL_FROM_URL",
            photo_cover_index: 0,
            photo_images: mediaArray.map((media) => media.url),
          },
          post_mode: "DIRECT_POST",
          media_type: "PHOTO",
        }),
      }
    );

    if (!response.ok) {
      console.error(response.statusText);
      console.error(await response.json());
      return;
    }

    const result = await response.json();
    return result.data.publish_id;
  }

  private async initVideoPost(
    account: Account,
    media: StandardMediaOptions,
    postInfo: TikTokVideoPostInfo
  ): Promise<string | undefined> {
    const response = await fetch(
      "https://open.tiktokapis.com/v2/post/publish/video/init/",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${account.access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          post_info: postInfo,
          source_info: {
            source: "PULL_FROM_URL",
            video_url: media.url,
          },
        }),
      }
    );

    if (!response.ok) {
      return;
    }

    const result = await response.json();
    return result.data.publish_id;
  }

  /**
   * Polls the publish status until it reaches a terminal state
   * (PUBLISH_COMPLETE or FAILED) or the maximum number of attempts
   * is exceeded.
   */
  private async pollStatus(
    account: Account,
    publishId: string
  ): Promise<{ status: string; failReason?: string; postId?: string }> {
    let status = "PROCESSING_DOWNLOAD";
    let failReason: string | undefined;
    let postId: string | undefined;
    let attempts = 0;

    while (
      !TERMINAL_PUBLISH_STATUSES.has(status) &&
      attempts < STATUS_POLL_MAX_ATTEMPTS
    ) {
      await new Promise((resolve) =>
        setTimeout(resolve, STATUS_POLL_INTERVAL_MS)
      );
      attempts++;

      const statusResponse = await fetch(
        "https://open.tiktokapis.com/v2/post/publish/status/fetch/",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${account.access_token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ publish_id: publishId }),
        }
      );

      if (!statusResponse.ok) {
        continue;
      }

      const statusResult = await statusResponse.json();
      status = statusResult.data?.status ?? status;
      failReason = statusResult.data?.fail_reason || undefined;
      // TikTok's (misspelt) field for the public post id, present once the
      // post has passed moderation
      postId =
        statusResult.data?.publicaly_available_post_id?.[0]?.toString() ??
        postId;
    }

    return { status, failReason, postId };
  }
}

function checkMixedMediaTypes(
  mediaArray: StandardMediaOptions[]
): ErrorResponse | null {
  if (mediaArray.length === 0) {
    return null;
  }

  const firstType = mediaArray[0].type;
  const hasMixedTypes = mediaArray.some((media) => media.type !== firstType);

  if (hasMixedTypes) {
    return {
      message:
        "TikTok posts must contain either all images or all videos, not a mix of both",
    };
  }

  return null;
}

function resolvePrivacyLevel(
  postPrivacy: PublishProps<"tiktok">["post"]["privacy"] | undefined,
  creatorInfo: TikTokCreatorInfo
): string {
  const defaultLevel =
    creatorInfo.data.privacy_level_options[0] ?? "PUBLIC_TO_EVERYONE";

  if (!postPrivacy) {
    return defaultLevel;
  }

  return PRIVACY_MAP[postPrivacy as keyof typeof PRIVACY_MAP] ?? defaultLevel;
}

function validatePrivacy(
  privacyLevel: string,
  creatorInfo: TikTokCreatorInfo,
  post: PublishProps<"tiktok">["post"]
): string | null {
  if (!creatorInfo.data.privacy_level_options.includes(privacyLevel)) {
    return `Privacy level ${privacyLevel} is not allowed for this creator`;
  }

  const isCommercialContent = Boolean(
    post.options?.promotion?.self_promotion ||
      post.options?.promotion?.is_branded_content
  );

  if (isCommercialContent && privacyLevel === "SELF_ONLY") {
    return "Commercial content cannot be set to private visibility";
  }

  return null;
}

function buildBasePostInfo(
  post: PublishProps<"tiktok">["post"],
  creatorInfo: TikTokCreatorInfo,
  privacyLevel: string
): TikTokPostInfoBase {
  const promotion = post.options?.promotion;

  return {
    privacy_level: privacyLevel,
    disable_comment:
      post.options?.safety?.allow_comments === false ||
      creatorInfo.data.comment_disabled,
    brand_content_toggle: promotion?.is_branded_content ?? false,
    brand_organic_toggle: promotion?.is_your_brand_content ?? false,
  };
}

function buildVideoPostInfo(
  post: PublishProps<"tiktok">["post"],
  creatorInfo: TikTokCreatorInfo,
  privacyLevel: string
): TikTokVideoPostInfo {
  return {
    ...buildBasePostInfo(post, creatorInfo, privacyLevel),
    title: post.text ?? "",
    disable_duet:
      post.options?.safety?.allow_duet === false ||
      creatorInfo.data.duet_disabled,
    disable_stitch:
      post.options?.safety?.allow_stitch === false ||
      creatorInfo.data.stitch_disabled,
    ...(post.options?.is_aigc ? { is_aigc: true } : {}),
    ...(post.options?.video_cover_timestamp_ms === undefined
      ? {}
      : { video_cover_timestamp_ms: post.options.video_cover_timestamp_ms }),
  };
}

function buildPhotoPostInfo(
  post: PublishProps<"tiktok">["post"],
  creatorInfo: TikTokCreatorInfo,
  privacyLevel: string
): TikTokPhotoPostInfo {
  return {
    ...buildBasePostInfo(post, creatorInfo, privacyLevel),
    // Photo captions go in `description` (max 4000 runes); `title` is a
    // separate 90-rune field we leave unset.
    description: post.text ?? "",
    ...(post.options?.auto_add_music === undefined
      ? {}
      : { auto_add_music: post.options.auto_add_music }),
  };
}

function makeAccountError(
  message: string,
  accountId: string
): Response<{ success: boolean; post_id: string; account_id: string } | null> {
  return {
    data: null,
    error: {
      message,
      details: { account_id: accountId },
    },
  };
}

export default TikTok;
