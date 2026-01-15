import { WebSocketServer, WebSocket } from "ws";
import { getLatestPostsByHandles, addTrackedAccount, getUserPreferences, addUserPreference, removeUserPreference, clearAllTables, insertNewPost, selectPostExistsByPostId } from "./db/db";
import { InsertNewPostDetails } from "./types";
import { ScraperService } from "./services/scraper";

type Client = WebSocket & {
    subscribedHandles: Set<string>;
    wallet?: string;
};

export class WSServer {
    private wss: WebSocketServer;
    private clients: Set<Client> = new Set();

    constructor(port: number) {
        this.wss = new WebSocketServer({ port });
        console.log(`✅ WebSocket Server started on port ${port}`);

        this.wss.on("connection", (ws: WebSocket) => {
            console.log("🔌 New WS Connection");
            const client = ws as Client;
            client.subscribedHandles = new Set();
            this.clients.add(client);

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

                                const history = await getLatestPostsByHandles(preferences, 20);
                                client.send(JSON.stringify({ type: "history", posts: history }));
                            }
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

                            // Check history
                            const existing = await getLatestPostsByHandles([handle], 1);
                            if (existing.length === 0) {
                                console.log(`🕵️ No history for ${handle}, scraping...`);
                                const scrapedPosts = await ScraperService.getInstance().getLatestPosts(handle, handle);

                                for (const post of scrapedPosts) {
                                    // Process link similar to bot_twitter.ts
                                    // Link format: https://x.com/handle/status/id
                                    const match = post.url.match(/^https:\/\/x\.com\/([\w_]+)\/status\/(\d+)$/);
                                    if (match) {
                                        const urlHandle = match[1];
                                        const id = match[2];

                                        // Check exists (double check)
                                        const exists = await selectPostExistsByPostId(Number(id));
                                        if (exists.length === 0) {
                                            const newPost: InsertNewPostDetails = {
                                                post_id: Number(id),
                                                post_content: post.content,
                                                post_images: post.images,
                                                post_pinned: 0,
                                                handle: handle, // The tracked handle
                                                retweet: urlHandle.toLowerCase() !== handle.toLowerCase() ? 1 : 0,
                                                retweet_handle: urlHandle,
                                                crypto_related: 1,
                                                created: Date.now(),
                                                broadcasted: 0,
                                                user_avatar: post.avatar,
                                            };
                                            await insertNewPost(newPost);
                                            this.broadcastNewTweet(newPost);
                                        }
                                    }
                                }
                            }
                        }

                        // Send history for these handles
                        const history = await getLatestPostsByHandles(Array.from(client.subscribedHandles), 20);
                        client.send(JSON.stringify({ type: "history", posts: history }));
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
                        // Optionally force clients to refresh or clear local state?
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
