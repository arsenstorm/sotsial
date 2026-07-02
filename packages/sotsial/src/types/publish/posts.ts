export interface BasicMediaOptions {
  /**
   * Accessibility alt text for the media. Sent to providers that support it
   * (Threads, LinkedIn); ignored elsewhere.
   */
  alt_text?: string;
  file?: File;
  type: "image" | "video";
  url?: string;
}

export interface FileMediaOptions extends BasicMediaOptions {
  /**
   * The file of the media to be added to the post.
   */
  file: File;
  url?: never;
}

export interface UrlMediaOptions extends BasicMediaOptions {
  file?: never;
  /**
   * The URL of the media to be added to the post.
   */
  url: string;
}

export type MediaOptions = (FileMediaOptions | UrlMediaOptions) & {
  /**
   * The type of media to be added to the post.
   */
  type: "image" | "video";
};

/**
 * All platforms except LinkedIn only support URL media options
 */
export type StandardMediaOptions = UrlMediaOptions & {
  type: "image" | "video";
};

export interface PostContent {
  /**
   * The media to be added to the post.
   */
  media?: MediaOptions[] | MediaOptions;

  /**
   * The privacy of the post.
   */
  privacy?: string;
  /**
   * The text of the post.
   */
  text?: string;
}

// Threads
export interface ThreadsPostContent extends PostContent {
  /**
   * The media to be added to the post.
   */
  media?: StandardMediaOptions[] | StandardMediaOptions;

  /**
   * Additional options for the post.
   */
  options?: {
    /**
     * A URL to attach as a link preview. Only allowed on text-only posts.
     */
    link_attachment?: string;

    /**
     * The ID of a post to quote.
     */
    quote_post_id?: string;

    /**
     * Who can reply to the post.
     */
    reply_control?: "everyone" | "accounts_you_follow" | "mentioned_only";

    /**
     * The ID of a post to reply to.
     */
    reply_to_id?: string;

    /**
     * A topic tag to attach to the post.
     */
    topic_tag?: string;
  };
}

// Instagram
export interface InstagramPostContent extends PostContent {
  /**
   * The type of Instagram post to be published.
   */
  ig_type?: "feed" | "reel" | "story"; // single and carousel are part of feed (default)
  /**
   * The media to be added to the post.
   */
  media?: StandardMediaOptions[] | StandardMediaOptions;
}

// TikTok
export interface TikTokPostContent extends PostContent {
  /**
   * The media to be added to the post.
   *
   * @required - TikTok requires at least one media item
   */
  media: StandardMediaOptions[];

  /**
   * Options for the post.
   *
   * @required - This is required as you need to set the promotion settings
   */
  options: {
    /**
     * Whether TikTok should automatically add music to a photo post.
     */
    auto_add_music?: boolean;

    /**
     * Whether the content is AI-generated. TikTok requires AI-generated
     * content to be labelled as such.
     */
    is_aigc?: boolean;

    /**
     * Additional safety settings for the post.
     */
    safety?: {
      /**
       * Whether comments are allowed on the post.
       */
      allow_comments?: boolean;

      /**
       * Whether duets are allowed on the post.
       */
      allow_duet?: boolean;

      /**
       * Whether stitches are allowed on the post.
       */
      allow_stitch?: boolean;
    };

    /**
     * Promotional settings for the post.
     *
     * @required - TikTok requires you to set promotion settings
     */
    promotion: TikTokPromotion;

    /**
     * The frame (in milliseconds) of the video to use as the cover image.
     */
    video_cover_timestamp_ms?: number;
  };

  /**
   * The privacy of the post.
   *
   * @required - You must always set this for TikTok
   */
  privacy: "public" | "mutual" | "private";
  /**
   * The type of TikTok post to be published.
   */
  tk_type: "video" | "image";
}

interface TikTokPromotionOff {
  is_branded_content?: never;
  is_your_brand_content?: never;
  self_promotion: false;
}

interface TikTokPromotionOn {
  /**
   * Is this post branded content?
   */
  is_branded_content: boolean;

  /**
   * Is this post *your* brand content?
   */
  is_your_brand_content: boolean;
  /**
   * Is this post promotional?
   */
  self_promotion: true;
}

export type TikTokPromotion = TikTokPromotionOff | TikTokPromotionOn;

// Facebook
export interface FacebookPostContent extends PostContent {
  /**
   * The type of Facebook post to be published.
   *
   * @note - If not specified, the type will be automatically determined.
   */
  fb_type?: "feed" | "reel";

  /**
   * An optional link to be added to the post.
   */
  link?: string;

  /**
   * The media to be added to the post.
   */
  media?: StandardMediaOptions[] | StandardMediaOptions;

  /**
   * Additional options for the post.
   */
  options?: {
    /**
     * An optional date and time to schedule the post to be published at.
     *
     * If this is not set, the post will be published immediately.
     */
    publish_at?: Date;

    /**
     * Video-specific options.
     */
    video?: {
      /**
       * Title for the video.
       */
      title?: string;

      /**
       * Description for the video.
       */
      description?: string;
    };

    /**
     * Reel-specific options.
     */
    reel?: {
      /**
       * Whether to tag a location in the reel.
       */
      place_id?: string;

      /**
       * Collaborators to invite for the reel.
       */
      collaborators?: string[];
    };
  };

  /**
   * The privacy of the post.
   *
   * @note - Facebook only allows public posts for pages
   */
  privacy?: "public";
  /**
   * The text of the post.
   */
  text: string;
}

// LinkedIn
export interface LinkedInPostContent extends PostContent {
  /**
   * The media to be added to the post.
   */
  media?: MediaOptions[] | MediaOptions;

  /**
   * Additional options for the post.
   */
  options?: {
    /**
     * An article link to share. Mutually exclusive with media.
     */
    article?: {
      description?: string;
      source: string;
      title?: string;
    };

    /**
     * Who can see the post.
     *
     * @default "public"
     */
    visibility?: "public" | "connections";
  };

  /**
   * The text of the post.
   *
   * @required - LinkedIn requires text for the post
   */
  text: string;
}

// Twitter
export interface TwitterPostContent extends PostContent {
  /**
   * The media to be added to the post.
   */
  media?: StandardMediaOptions[] | StandardMediaOptions;

  /**
   * Additional options for the post.
   */
  options?: {
    /**
     * A poll to attach to the post. Mutually exclusive with media.
     */
    poll?: {
      /**
       * How long the poll runs for, in minutes (5 - 10080).
       */
      duration_minutes: number;

      /**
       * The poll choices (2 - 4).
       */
      options: string[];
    };

    /**
     * The ID of a post to quote.
     */
    quote_tweet_id?: string;

    /**
     * Who can reply to the post. Defaults to everyone.
     */
    reply_settings?: "following" | "mentionedUsers" | "subscribers";

    /**
     * The ID of a post to reply to.
     */
    reply_to_tweet_id?: string;
  };

  /**
   * The text of the post.
   */
  text: string;
}

// Google
// TODO: Figure this out
export interface GooglePostContent extends PostContent {}

// YouTube
export interface YouTubePostContent extends PostContent {
  /**
   * The description of the video.
   */
  description?: string;

  /**
   * The media.
   */
  media?: MediaOptions;

  /**
   * Additional options for the YouTube video.
   */
  options?: {
    /**
     * The type of YouTube video to be published.
     * - 'standard' for long-form videos
     * - 'short' for YouTube Shorts (vertical format videos under 60 seconds)
     */
    yt_type?: "standard" | "short";

    /**
     * Tags to be added to the video.
     */
    tags?: string[];

    /**
     * Category ID for the video.
     * See https://developers.google.com/youtube/v3/docs/videoCategories/list
     * Common categories:
     * - 1: Film & Animation
     * - 2: Autos & Vehicles
     * - 10: Music
     * - 15: Pets & Animals
     * - 17: Sports
     * - 20: Gaming
     * - 22: People & Blogs
     * - 23: Comedy
     * - 24: Entertainment
     * - 25: News & Politics
     * - 26: Howto & Style
     * - 27: Education
     * - 28: Science & Technology
     */
    category_id?: string;

    /**
     * Whether the video is made for kids.
     * This affects certain YouTube features like comments and recommendations.
     */
    made_for_kids?: boolean;

    /**
     * Whether to notify subscribers of the upload.
     */
    notify_subscribers?: boolean;

    /**
     * A date and time to schedule the video to go public at.
     *
     * @note YouTube requires scheduled videos to be private until then, so
     * `privacy` is forced to "private" when this is set.
     */
    publish_at?: Date;
  };
  /**
   * The title of the video.
   */
  text: string;
}

export interface PlatformContent {
  facebook: FacebookPostContent;
  google: GooglePostContent;
  instagram: InstagramPostContent;
  linkedin: LinkedInPostContent;
  threads: ThreadsPostContent;
  tiktok: TikTokPostContent;
  twitter: TwitterPostContent;
  youtube: YouTubePostContent;
}

export type Post<P extends keyof PlatformContent = keyof PlatformContent> =
  P extends keyof PlatformContent ? PlatformContent[P] : never;

export type AllPosts = Post<keyof PlatformContent>;
