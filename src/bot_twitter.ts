import * as dotenv from "dotenv";
import puppeteer from "puppeteer"; // Puppeteer is a JavaScript library which provides a high-level API to control Chrome or Firefox
import { config } from "./config"; // Configuration parameters for our bot
import { insertNewPost, selectPostExistsByPostId, getTrackedAccounts, addTrackedAccount } from "./db/db";
import { sendMessageOnDiscord } from "./discord/discordSend";
import { Client, Events, GatewayIntentBits, EmbedBuilder } from "discord.js";
import { InsertNewPostDetails } from "./types";
import { WSServer } from "./wss";

// Load environment variables from the .env file
dotenv.config();

// Create a new browser
import { ScraperService } from "./services/scraper";

// Discord
let discordClient: any = null;
let botChannel: any = null;
// WebSocket
let wsServer: WSServer | null = null;

async function initializeDiscord(channel: string, botToken: string): Promise<boolean> {
  const discordBotToken = botToken || "";
  const botChannelId = channel || "";

  if (!discordBotToken || !botChannelId) {
    console.log("🚫 Discord Bot not started. Missing Discord bot token or channel ID.");
    return false;
  }

  try {
    // Initialize and log in the Discord client
    discordClient = new Client({
      intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
    });
    await discordClient.login(discordBotToken);

    // Make sure bot is ready
    await discordClient.on(Events.ClientReady, () => {
      // Fetch the bot channel
      botChannel = discordClient.channels.cache.get(botChannelId);

      if (botChannel) {
        console.log("✅ Discord bot connected.");
      } else {
        console.log("🚫 Bot channel not found or is not a TextChannel.");
        return false;
      }
    });

    return true;
  } catch (error) {
    console.error("🚫 Error initializing Discord bot:", error);
    return false;
  }
}

// Main to fetch tweets
async function main(): Promise<void> {
  if (!discordClient && !botChannel) {
    // Discord Parameters
    const discordChannel = process.env.DISCORD_CT_TRACKER_CHANNEL || "";
    const discordBot = process.env.DISCORD_BOT_TOKEN || "";
    const init = await initializeDiscord(discordChannel, discordBot);
    if (init) console.log("✅ Discord bot ready for use.");
  }

  // Initialize WS if not ready
  if (!wsServer && config.bot_twitter.ws_port) {
    wsServer = new WSServer(config.bot_twitter.ws_port);
  }

  try {
    // Seed default accounts from config
    for (const acc of config.bot_twitter.accounts) {
      await addTrackedAccount(acc.handle, acc.name);
    }

    // Accounts
    const xAccounts = await getTrackedAccounts();
    const discordMessages: string[] = [];

    // Get all the accounts
    for (const xAccount of xAccounts) {
      // Get account details
      const xName = xAccount.name;
      const xhandle = xAccount.handle;
      if (!xName || !xhandle) continue;

      //Output Logs
      console.log("🔍 Checking posts for " + xName);

      const latestPosts = await ScraperService.getInstance().getLatestPosts(xName, xhandle);
      if (!latestPosts) continue;

      for (const post of latestPosts) {
        const match = post.url.match(/^https:\/\/x\.com\/([\w_]+)\/status\/(\d+)$/);
        if (match) {
          const urlHandle = match[1];
          const id = match[2];
          const retweet = urlHandle !== xhandle ? 1 : 0;
          let newPost: InsertNewPostDetails;

          // Check if proper formats
          if (typeof urlHandle === "string" && !isNaN(Number(id))) {
            // Check if exists in db already
            const exists = await selectPostExistsByPostId(Number(id));
            if (exists.length !== 0) continue;

            // Optional: Still send to discord if needed, or purely rely on WS now?
            // User said: "au lieu de repost on discord... faudrait le changer en repost on WS"
            // So we primarily rely on WS broadcast.

            // Add to db
            const unixTimestampMs = Date.now();
            newPost = {
              post_id: Number(id),
              post_content: post.content,
              post_images: post.images, // Use extracted images
              post_pinned: 0,
              handle: xhandle,
              retweet: retweet,
              retweet_handle: urlHandle,
              crypto_related: 1,
              created: unixTimestampMs,
              broadcasted: 1,
              user_avatar: post.avatar,
              is_reply: post.is_reply ? 1 : 0,
            };
            const added = await insertNewPost(newPost);
            if (added) {
              console.log("✅ Twitter post stored in database");
              // Broadcast to WS
              if (wsServer) {
                wsServer.broadcastNewTweet(newPost);
              }
            }
          }
        }
      }

      // Wait for 3 more second before moving to the other account
      const randomWaitTime = Math.floor(Math.random() * (10000 - 3000 + 1)) + 3000;
      await new Promise((resolve) => setTimeout(resolve, randomWaitTime));
    }

    // Send to Discord
    if (botChannel && discordMessages.length !== 0) {
      // Output amount of posts
      console.log("✅ Collected " + discordMessages.length + " tweets.");

      const sentConfirmation = await sendMessageOnDiscord(botChannel, discordMessages);
      if (sentConfirmation) console.log("✅ Discord Messages Sent!");
    }

    setTimeout(main, config.bot_twitter.tracker_timeout);
  } catch (error) {
    console.error("Error:", error);
  }
}

main().catch((err) => {
  console.error("Initialization error:", err.message);
  process.exit(1); // Exit if initialization fails
});
