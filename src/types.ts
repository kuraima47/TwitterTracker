
export interface InsertNewPostDetails {
  id?: number;
  post_id: string; // Changed from number to string for Farcaster hashes
  post_content: string;
  post_pinned: number;
  handle: string;
  retweet: number;
  retweet_handle: string;
  crypto_related: number;
  created: number;
  post_images?: string[];
  user_avatar?: string;
  is_reply?: number; // 0 or 1
  broadcasted: number;
  platform?: string; // "twitter" or "farcaster"
}

export interface Account {
  handle: string;
  name: string;
}
