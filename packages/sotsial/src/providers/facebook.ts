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
import type { FacebookConfig, FacebookPage } from "@/types/providers";
import type { PublishProps } from "@/types/publish";
import type { Response } from "@/types/response";
import type {
  RefreshAccessTokenProps,
  RefreshAccessTokenResponse,
} from "@/types/token";

// Security
import { toMediaArray } from "@/utils/media";
import { timestamp } from "@/utils/timestamp";

// Helper types for the Facebook provider
interface MediaItem {
  type: string;
  url: string;
}

type PublishResult = {
  success: boolean;
  post_id: string;
  account_id: string;
} | null;

// Facebook rejects scheduled_publish_time outside 10 minutes - 30 days
const SCHEDULE_MIN_MS = 10 * 60 * 1000;
const SCHEDULE_MAX_MS = 30 * 24 * 60 * 60 * 1000;
const REEL_POLL_MAX_ATTEMPTS = 30;
const REEL_POLL_INTERVAL_MS = 10_000;

export class Facebook extends Provider<FacebookConfig, Account> {
  private readonly version: "v21.0" | "v22.0";

  constructor({
    config,
    accounts,
  }: Readonly<{
    config: FacebookConfig;
    accounts?: Account | Account[];
  }>) {
    super({
      config: {
        ...config,
        scopes: config.scopes ?? [
          "pages_show_list",
          "publish_video",
          "pages_manage_posts",
          // Required to publish to pages
          "pages_read_engagement",
          // Required to retrieve the list of pages the account is connected to
          "business_management",
        ],
      },
      accounts,
    });

    this.version = config.version ?? "v22.0";
  }

  /**
   * Returns a URL that the user can be redirected to in order to grant
   * access to their Facebook account.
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
      base: `https://www.facebook.com/${this.version}/dialog/oauth`,
      scopes,
    });
  }

  /**
   * Validates a Facebook access token against the required scopes.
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
    const url = new URL("https://graph.facebook.com/debug_token");
    url.searchParams.set("input_token", access_token);
    url.searchParams.set(
      "access_token",
      `${this.config.clientId}|${this.config.clientSecret}`
    );

    const response = await fetch(url);
    const body = await response.json();

    const granted_scopes = body?.data?.scopes;

    if (!granted_scopes) {
      return {
        data: null,
        error: {
          message: "Failed to validate access token",
          hint: "The token debug endpoint did not return any scopes.",
        },
      };
    }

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

    // expires_at is unix seconds; 0 means the token never expires
    const expiresAt = body?.data?.expires_at;

    return {
      data: {
        scopes: granted_scopes,
        ...(expiresAt ? { expires: new Date(expiresAt * 1000) } : {}),
      },
      error: null,
    };
  }

  /**
   * Exchanges a Facebook code for useful tokens.
   *
   * @param code - The code to exchange
   * @param csrf_token - The CSRF token
   *
   * @returns An array of refresh token, long-lived access token, account ID, and expiry date for each page
   */
  async exchange({
    code,
    csrf_token,
  }: Omit<
    ExchangeProps,
    "client_id" | "client_secret" | "redirect_uri"
  >): Promise<Response<ExchangeResponse[] | null>> {
    try {
      if (!this.config.redirectUri) {
        throw new Error("Redirect URI is required");
      }

      const baseUrl = `https://graph.facebook.com/${this.version}`;
      const params = new URLSearchParams({
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
        grant_type: "authorization_code",
        redirect_uri: this.config.redirectUri,
        code,
        ...(csrf_token ? { code_verifier: csrf_token } : {}),
      });

      const accessTokenResponse = await fetch(`${baseUrl}/oauth/access_token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: params,
      });

      if (!accessTokenResponse.ok) {
        const error = await accessTokenResponse.text();
        throw new Error(`Failed to exchange Facebook code: ${error}`);
      }

      const { access_token: shortLivedToken } =
        await accessTokenResponse.json();

      // The code exchange returns a short-lived (~1-2h) user token. Exchange
      // it for a ~60-day one: page tokens derived from a long-lived user
      // token never expire, while ones from a short-lived token die with it.
      const longLivedResponse = await fetch(`${baseUrl}/oauth/access_token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "fb_exchange_token",
          client_id: this.config.clientId,
          client_secret: this.config.clientSecret,
          fb_exchange_token: shortLivedToken,
        }),
      });

      if (!longLivedResponse.ok) {
        const error = await longLivedResponse.text();
        throw new Error(`Failed to get long-lived Facebook token: ${error}`);
      }

      const { access_token } = await longLivedResponse.json();

      const pagesResponse = await fetch(
        `${baseUrl}/me/accounts?fields=id,access_token,name,picture,username`,
        {
          headers: { Authorization: `Bearer ${access_token}` },
        }
      );

      if (!pagesResponse.ok) {
        const error = await pagesResponse.text();
        throw new Error(`Failed to get Facebook pages: ${error}`);
      }

      const pages: FacebookPage = await pagesResponse.json();

      return {
        data: pages.data.map((page) => ({
          access_token: page.access_token,
          refresh_token: undefined,
          account_id: page.id,
          // Page tokens from a long-lived user token do not expire, but data
          // access does (90 days) - surface that as the effective expiry.
          expiry: timestamp(90 * 24 * 60 * 60),
          details: {
            name: page.name,
            username: page.username ?? null,
            avatar_url: page.picture.data.url,
          },
        })),
        error: null,
      };
    } catch (error) {
      return {
        data: null,
        error: {
          message:
            error instanceof Error
              ? error.message
              : "Failed to exchange Facebook code",
        },
      };
    }
  }

  /**
   * Facebook does not issue refresh tokens, so this always errors.
   *
   * Page tokens returned by `exchange()` are derived from a long-lived user
   * token and do not expire - reconnect the account if access is revoked or
   * data access lapses (90 days without use).
   */
  refresh(
    _props: Omit<RefreshAccessTokenProps, "client_id" | "client_secret">
  ): Promise<Response<RefreshAccessTokenResponse | null>> {
    return Promise.resolve({
      data: null,
      error: {
        message: "Facebook does not issue refresh tokens",
        hint: "Page tokens from exchange() do not expire. Reconnect the account instead.",
      },
    });
  }

  /**
   * Publishes a post to Facebook.
   *
   * @param post - The post to publish
   *
   * @returns The response from the publish request
   */
  async publish({ post }: PublishProps<"facebook">): Promise<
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

    // Convert media to array format for easier processing
    const mediaArray: MediaItem[] = toMediaArray(post?.media);
    // fb_type is inferred when not set: a video publishes as a feed video post
    const fbType = post.fb_type ?? "feed";
    const videos = mediaArray.filter((media) => media.type === "video");

    const validationError = validateFacebookPost(
      post,
      fbType,
      mediaArray,
      videos
    );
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

      for (const page of this.accounts) {
        try {
          const result: PublishResult = await this.publishToPage(
            page,
            post,
            fbType,
            mediaArray,
            videos
          );

          if (result) {
            results.push(result);
          }
        } catch (error) {
          errors.push({
            message:
              error instanceof Error
                ? error.message
                : "Failed to publish to page",
            details: { account_id: page.id },
          });
        }
      }

      return {
        data: results.length > 0 ? results : null,
        error:
          errors.length > 0
            ? {
                message: "Failed to publish to some or all pages",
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

  /**
   * Routes a post to the right endpoint for its type.
   */
  private publishToPage(
    page: Account,
    post: PublishProps<"facebook">["post"],
    fbType: "feed" | "reel",
    mediaArray: MediaItem[],
    videos: MediaItem[]
  ): Promise<PublishResult> {
    const video = videos[0];

    if (video && fbType === "reel") {
      return this.publishReel(page, post, video);
    }

    if (video) {
      return this.publishVideo(page, post, video);
    }

    return this.handleRegularPost(page, post, mediaArray);
  }

  /**
   * Handles publishing a regular post (text-only or with images)
   */
  private async handleRegularPost(
    page: Account,
    post: PublishProps<"facebook">["post"],
    mediaArray: MediaItem[]
  ): Promise<PublishResult> {
    const attachedMedia = await this.uploadMedia(
      page,
      mediaArray,
      Boolean(post.options?.publish_at)
    );

    const postBody = buildFacebookPostBody(page, post, attachedMedia);

    const publishUrl = new URL(
      `https://graph.facebook.com/${this.version}/${page.id}/feed`
    );
    const publishResponse = await fetch(publishUrl.toString(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(postBody),
    });

    if (!publishResponse.ok) {
      throw await graphError(publishResponse, "Failed to publish post");
    }

    const publishResult = await publishResponse.json();

    return {
      success: true,
      post_id: publishResult.id,
      account_id: page.id,
    };
  }

  /**
   * Publishes a single video as a feed video post.
   */
  private async publishVideo(
    page: Account,
    post: PublishProps<"facebook">["post"],
    video: MediaItem
  ): Promise<PublishResult> {
    const isScheduled = Boolean(post.options?.publish_at);

    const body = {
      file_url: video.url,
      description: post.options?.video?.description ?? post.text ?? "",
      access_token: page.access_token,
      published: !isScheduled,
      ...(post.options?.video?.title
        ? { title: post.options.video.title }
        : {}),
      ...(post.options?.publish_at
        ? { scheduled_publish_time: toUnixSeconds(post.options.publish_at) }
        : {}),
    };

    const response = await fetch(
      `https://graph.facebook.com/${this.version}/${page.id}/videos`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }
    );

    if (!response.ok) {
      throw await graphError(response, "Failed to publish video");
    }

    const result = await response.json();

    return {
      success: true,
      post_id: result.id,
      account_id: page.id,
    };
  }

  /**
   * Publishes a reel via the three-phase video_reels flow
   * (start -> upload from hosted URL -> finish).
   */
  private async publishReel(
    page: Account,
    post: PublishProps<"facebook">["post"],
    video: MediaItem
  ): Promise<PublishResult> {
    const base = `https://graph.facebook.com/${this.version}/${page.id}/video_reels`;

    const startResponse = await fetch(base, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        upload_phase: "start",
        access_token: page.access_token,
      }),
    });

    if (!startResponse.ok) {
      throw await graphError(startResponse, "Failed to start reel upload");
    }

    const startResult = await startResponse.json();
    const videoId: string = startResult.video_id;

    // Facebook pulls the hosted file itself - no bytes pass through us
    const uploadResponse = await fetch(
      `https://rupload.facebook.com/video-upload/${this.version}/${videoId}`,
      {
        method: "POST",
        headers: {
          Authorization: `OAuth ${page.access_token}`,
          file_url: video.url,
        },
      }
    );

    if (!uploadResponse.ok) {
      throw await graphError(uploadResponse, "Failed to upload reel video");
    }

    const isScheduled = Boolean(post.options?.publish_at);
    const collaborators = post.options?.reel?.collaborators;

    const finishBody = {
      upload_phase: "finish",
      video_id: videoId,
      video_state: isScheduled ? "SCHEDULED" : "PUBLISHED",
      description: post.text ?? "",
      access_token: page.access_token,
      ...(post.options?.publish_at
        ? { scheduled_publish_time: toUnixSeconds(post.options.publish_at) }
        : {}),
      ...(post.options?.reel?.place_id
        ? { place_id: post.options.reel.place_id }
        : {}),
      ...(collaborators?.length
        ? { collaborators: JSON.stringify(collaborators) }
        : {}),
    };

    const finishResponse = await fetch(base, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(finishBody),
    });

    if (!finishResponse.ok) {
      throw await graphError(finishResponse, "Failed to publish reel");
    }

    if (!isScheduled) {
      await this.waitForReelProcessing(page, videoId);
    }

    return {
      success: true,
      post_id: videoId,
      account_id: page.id,
    };
  }

  /**
   * Polls a reel's processing status until it is ready or errors.
   */
  private async waitForReelProcessing(
    page: Account,
    videoId: string
  ): Promise<void> {
    for (let attempt = 0; attempt < REEL_POLL_MAX_ATTEMPTS; attempt++) {
      await new Promise((resolve) =>
        setTimeout(resolve, REEL_POLL_INTERVAL_MS)
      );

      const response = await fetch(
        `https://graph.facebook.com/${this.version}/${videoId}?fields=status`,
        { headers: { Authorization: `Bearer ${page.access_token}` } }
      );

      if (!response.ok) {
        throw await graphError(response, "Failed to check reel status");
      }

      const body = await response.json();
      const videoStatus = body?.status?.video_status;

      if (videoStatus === "error") {
        throw new Error("Facebook failed to process the reel");
      }

      if (videoStatus === "ready") {
        return;
      }
    }
    // ponytail: still processing after 5 minutes - Facebook publishes
    // asynchronously, so treat the timeout as success rather than failing a
    // reel that will likely go live.
  }

  /**
   * Uploads images and returns their attachment refs for use in a post body.
   */
  private async uploadMedia(
    page: Account,
    mediaArray: MediaItem[],
    isScheduled: boolean
  ): Promise<{ media_fbid: string }[]> {
    const attachedMedia: { media_fbid: string }[] = [];

    for (const media of mediaArray) {
      const uploadUrl = new URL(
        `https://graph.facebook.com/${this.version}/${page.id}/photos`
      );

      const uploadBody = {
        url: media.url,
        published: false,
        access_token: page.access_token,
        ...(isScheduled ? { temporary: true } : {}),
      };

      const uploadResponse = await fetch(uploadUrl.toString(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(uploadBody),
      });

      if (!uploadResponse.ok) {
        throw await graphError(uploadResponse, "Failed to upload media");
      }

      const { id } = await uploadResponse.json();
      attachedMedia.push({ media_fbid: id });
    }

    return attachedMedia;
  }
}

interface FacebookPostBody {
  access_token: string;
  attached_media?: { media_fbid: string }[];
  link?: string;
  message: string;
  published: boolean;
  scheduled_publish_time?: number;
  unpublished_content_type?: string;
}

function buildFacebookPostBody(
  page: Account,
  post: PublishProps<"facebook">["post"],
  attachedMedia: { media_fbid: string }[]
): FacebookPostBody {
  const isScheduled = Boolean(post.options?.publish_at);

  const body: FacebookPostBody = {
    message: post.text ?? "",
    access_token: page.access_token,
    published: !isScheduled,
    ...(post.link ? { link: post.link } : {}),
    ...(attachedMedia.length > 0 ? { attached_media: attachedMedia } : {}),
  };

  if (post.options?.publish_at) {
    body.scheduled_publish_time = toUnixSeconds(post.options.publish_at);
    if (attachedMedia.length > 0) {
      body.unpublished_content_type = "SCHEDULED";
    }
  }

  return body;
}

function validateFacebookPost(
  post: PublishProps<"facebook">["post"],
  fbType: "feed" | "reel",
  mediaArray: MediaItem[],
  videos: MediaItem[]
): ErrorResponse | null {
  if (fbType === "reel" && (videos.length !== 1 || mediaArray.length !== 1)) {
    return {
      message: "Facebook reels require exactly one video",
      hint: 'Pass a single video media item when fb_type is "reel".',
    };
  }

  if (fbType === "feed" && videos.length > 0 && mediaArray.length > 1) {
    return {
      message: "Facebook feed posts support one video with no other media",
      hint: "Publish the video on its own, or images without a video.",
    };
  }

  if (post.options?.publish_at) {
    const delta = new Date(post.options.publish_at).getTime() - Date.now();
    if (delta < SCHEDULE_MIN_MS || delta > SCHEDULE_MAX_MS) {
      return {
        message: "publish_at must be between 10 minutes and 30 days from now",
        hint: "Facebook rejects scheduled_publish_time outside this window.",
      };
    }
  }

  return null;
}

function toUnixSeconds(date: Date): number {
  return Math.floor(new Date(date).getTime() / 1000);
}

/**
 * Builds an Error from a Graph API error response, keeping the error
 * code/subcode and user message so callers can tell failures apart.
 */
async function graphError(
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

export default Facebook;
