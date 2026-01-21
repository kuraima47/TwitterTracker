import { WebSocketServer, WebSocket } from "ws";
import { getLatestPostsByHandles, addTrackedAccount, getUserPreferences, addUserPreference, removeUserPreference, clearAllTables, insertNewPost, selectPostExistsByPostId } from "./db/db";
import { InsertNewPostDetails } from "./types";
import { ScraperService } from "./services/scraper";
import { FarcasterService } from "./services/farcaster";

type Client = WebSocket & {
    subscribedHandles: Set<string>;
    wallet?: string;
};

const DEFAULT_TWITTER_ACCOUNTS = [
    "jessepollak", "base", "brian_armstrong", "Coinbase", "baseapp", "balajis",
    "zora", "faircaster", "dwr", "farcaster_xyz", "clanker_world", "longdotxyz",
    "framedotfun", "virtuals_io", "0xmikedee", "DegenerateNews", "bankrbot",
    "noicedotso", "VitalikButerin", "_proxystudio", "0xDeployer", "LarpVonTrier",
    "js_horne", "cobie", "0xyoussea", "XenBH", "0xAneri", "0FJAKE", "elonmusk", "tbtstl"
];

const DEFAULT_FARCASTER_ACCOUNTS = [
    "dwr", "proxystudio", "woj", "jesse.base.eth", "fredwilson.eth"
];

// Helper to determine platform from input handle (simple heuristic)
// If it contains "farcaster.xyz" or we know it's a farcaster handle from defaults.
// Actually, the user input might just be a username.
// We will look up in both or assume Twitter unless specified?
// The prompt says "ajouter un service en plus".
// Let's assume input could be "twitter/username" or "farcaster/username" OR we just try both?
// For defaults, we know which is which.
// For user subscriptions, we might need a convention.
// OR we just treat everything as "handle" and try to scrape/fetch from both if unsure?
// Simpler: If it's in the default Farcaster list, it's Farcaster.
// Ideally, the tracker should probably explicitly support platforms.
// But keeping it simple: We will just poll these specific lists.
// If a user subscribes to "dwr", they might mean Twitter DWR or Farcaster DWR.
// Given strict instructions, let's treat the defaults explicitly.

export class WSServer {
    private wss: WebSocketServer;
    private clients: Set<Client> = new Set();
    private pollingInterval: NodeJS.Timeout | null = null;

    // Track FIDs for Farcaster accounts to avoid repeated lookups
    private farcasterFidMap: Map<string, number> = new Map();

    constructor(port: number) {
        this.wss = new WebSocketServer({ port });
        console.log(`✅ WebSocket Server started on port ${port}`);

        this.initDefaults();

        this.wss.on("connection", (ws: WebSocket) => {
            console.log("🔌 New WS Connection");
            const client = ws as Client;
            client.subscribedHandles = new Set();
            this.clients.add(client);

            // Auto-subscribe to defaults for every client?
            // "par default pour tout les utilisateurs j'aimerais mettre cette liste"
            // Yes, all users get these.
            this.subscribeToDefaults(client);

            client.on("message", async (message: string) => {
                try {
                    const data = JSON.parse(message.toString());

                    // LOGIN
                    if (data.type === "login" && data.wallet && typeof data.wallet === "string") {
                        client.wallet = data.wallet;
                        console.log(`🔑 Client logged in with wallet: ${client.wallet}`);

                        if (client.wallet) {
                            const preferences = await getUserPreferences(client.wallet);
                            if (preferences.length > 0) {
                                preferences.forEach(h => client.subscribedHandles.add(h));
                                console.log(`📜 Loaded preferences for ${client.wallet}: ${preferences.join(", ")}`);
                            }
                            // Always refresh history including defaults + prefs
                            this.sendHistory(client);
                        }
                    }
                    // SUBSCRIBE
                    else if (data.type === "subscribe" && data.handles && Array.isArray(data.handles)) {
                        const handles: string[] = data.handles;
                        console.log(`📝 Client subscribing to: ${handles.join(", ")}`);

                        for (const handle of handles) {
                            client.subscribedHandles.add(handle);
                            await addTrackedAccount(handle, handle);
                            if (client.wallet) {
                                await addUserPreference(client.wallet, handle);
                            }
                        }
                        this.sendHistory(client);
                        this.fetchLatestForHandles(handles); // Trigger immediate fetch
                    }
                    // UNSUBSCRIBE
                    else if (data.type === "unsubscribe" && data.handles && Array.isArray(data.handles)) {
                        const handles: string[] = data.handles;
                        for (const handle of handles) {
                            client.subscribedHandles.delete(handle);
                            if (client.wallet) {
                                await removeUserPreference(client.wallet, handle);
                            }
                        }
                    }
                    // CLEAR DB
                    else if (data.type === "clear_db") {
                        console.log("⚠️ Clearing Database requested by client");
                        await clearAllTables();
                        this.broadcast("notification", { message: "Database cleared" });
                    }
                } catch (e) {
                    console.error("Error parsing WS message:", e);
                }
            });

            client.on("close", () => {
                this.clients.delete(client);
                console.log("❌ WS Connection closed");
            });
        });

        // Start Polling Loop
        this.startPolling();
    }

    private subscribeToDefaults(client: Client) {
        DEFAULT_TWITTER_ACCOUNTS.forEach(h => client.subscribedHandles.add(h));
        DEFAULT_FARCASTER_ACCOUNTS.forEach(h => client.subscribedHandles.add(h));
        this.sendHistory(client);
    }

    private async initDefaults() {
        console.log("⚙️ Initializing default accounts...");
        for (const h of DEFAULT_TWITTER_ACCOUNTS) {
            await addTrackedAccount(h, h);
        }
        for (const h of DEFAULT_FARCASTER_ACCOUNTS) {
            await addTrackedAccount(h, h);
            // Pre-fetch FID
            const user = await FarcasterService.getInstance().getUserByUsername(h);
            if (user) {
                this.farcasterFidMap.set(h, user.fid);
            }
        }
    }

    private async sendHistory(client: Client) {
        if (client.subscribedHandles.size === 0) return;
        const history = await getLatestPostsByHandles(Array.from(client.subscribedHandles), 50);
        client.send(JSON.stringify({ type: "history", posts: history }));
    }

    private startPolling() {
        // Poll every 60 seconds (or more frequent if API allows)
        // Farcaster is API based, Twitter is scraper based (be careful with limits).
        if (this.pollingInterval) clearInterval(this.pollingInterval);

        const loop = async () => {
            console.log("🔄 Starting polling cycle...");
            const allTrackedHandles = new Set<string>();
            this.clients.forEach(c => c.subscribedHandles.forEach(h => allTrackedHandles.add(h)));
            // Also ensure defaults are tracked even if no clients (optional, but good for data building)
            DEFAULT_TWITTER_ACCOUNTS.forEach(h => allTrackedHandles.add(h));
            DEFAULT_FARCASTER_ACCOUNTS.forEach(h => allTrackedHandles.add(h));

            await this.fetchLatestForHandles(Array.from(allTrackedHandles));
        };

        // Initial run
        loop();
        // Interval
        this.pollingInterval = setInterval(loop, 60 * 1000);
    }

    private async fetchLatestForHandles(handles: string[]) {
        for (const handle of handles) {
            // Determine platform
            // In a real app we'd store platform in `accounts` table.
            // Here we check against our known lists or guess.

            const isFarcaster = DEFAULT_FARCASTER_ACCOUNTS.includes(handle) || this.farcasterFidMap.has(handle);
            // Fallback: If not explicitly Farcaster, assume Twitter OR try both?
            // "ajouter un service en plus de twitter".

            if (isFarcaster) {
                await this.pollFarcaster(handle);
            } else {
                await this.pollTwitter(handle);
            }
        }
    }

    private async pollFarcaster(handle: string) {
        let fid = this.farcasterFidMap.get(handle);
        if (!fid) {
            const user = await FarcasterService.getInstance().getUserByUsername(handle);
            if (user) {
                fid = user.fid;
                this.farcasterFidMap.set(handle, fid);
            }
        }

        if (fid) {
            const casts = await FarcasterService.getInstance().getRecentCasts(fid, 10);
            for (const cast of casts) {
                // Check if exists
                const exists = await selectPostExistsByPostId(cast.hash);
                if (exists.length === 0) {

                    // Extract images
                    const images: string[] = [];
                    if (cast.embeds) {
                        cast.embeds.forEach(embed => {
                            if (embed.images) embed.images.forEach(i => images.push(i.url));
                            if (embed.videos) embed.videos.forEach(v => images.push(v.thumbnailUrl || v.url)); // Use thumbnail or video url
                        });
                    }

                    const newPost: InsertNewPostDetails = {
                        post_id: cast.hash,
                        post_content: cast.text,
                        post_images: images,
                        post_pinned: 0,
                        handle: handle,
                        retweet: cast.recast ? 1 : 0,
                        retweet_handle: cast.recast ? "Recast" : "", // API doesn't always give original author in simple list, would need more parsing
                        crypto_related: 1, // Assume yes for this context
                        created: cast.timestamp,
                        broadcasted: 0,
                        user_avatar: cast.author.pfp?.url,
                        is_reply: cast.parentHash ? 1 : 0,
                        platform: "farcaster"
                    };

                    await insertNewPost(newPost);
                    this.broadcastNewTweet(newPost);
                }
            }
        }
    }

    private async pollTwitter(handle: string) {
        // Checking history to see if we need to scrape
        // Actually, we should just scrape periodically for "new" stuff.
        // The original logic only scraped if NO history existed.
        // We should improve this to scrape if it's been a while, but for now let's respect the "push" model.
        // But the user probably wants updates. 
        // Let's scrape if we haven't in a while?
        // Modifying original logic: ScraperService handles browser.
        // We will call it.
        try {
            const scrapedPosts = await ScraperService.getInstance().getLatestPosts(handle, handle);
            for (const post of scrapedPosts) {
                const match = post.url.match(/^https:\/\/x\.com\/([\w_]+)\/status\/(\d+)$/);
                if (match) {
                    const urlHandle = match[1];
                    const id = match[2];

                    const exists = await selectPostExistsByPostId(id);
                    if (exists.length === 0) {
                        const newPost: InsertNewPostDetails = {
                            post_id: id,
                            post_content: post.content,
                            post_images: post.images,
                            post_pinned: 0,
                            handle: handle,
                            retweet: urlHandle.toLowerCase() !== handle.toLowerCase() ? 1 : 0,
                            retweet_handle: urlHandle,
                            crypto_related: 1,
                            created: Date.now(), // Twitter scrape doesn't always give exact timestamp easily without parsing "1h", "2m", etc. ScraperService might need update for accurate time, simplified to Now()
                            broadcasted: 0,
                            user_avatar: post.avatar,
                            is_reply: post.is_reply ? 1 : 0,
                            platform: "twitter"
                        };
                        await insertNewPost(newPost);
                        this.broadcastNewTweet(newPost);
                    }
                }
            }
        } catch (e) {
            console.error(`Error polling Twitter for ${handle}:`, e);
        }
    }

    public broadcastNewTweet(tweet: InsertNewPostDetails) {
        this.clients.forEach((client) => {
            if (client.subscribedHandles.has(tweet.handle)) {
                if (client.readyState === WebSocket.OPEN) {
                    client.send(JSON.stringify({ type: "new_tweet", tweet }));
                }
            }
        });
    }

    public broadcast(type: string, data: any) {
        this.clients.forEach(client => {
            if (client.readyState === WebSocket.OPEN) {
                client.send(JSON.stringify({ type, data }));
            }
        });
    }
}
