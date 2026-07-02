import type * as Posts from "@/types/publish/posts";

export interface PublishProps<Platform extends keyof Posts.PlatformContent> {
  post: Posts.Post<Platform>;
}
