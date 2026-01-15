import * as dotenv from "dotenv";
dotenv.config();

export const config = {
  db: {
    db_name_tracker_tweets: "src/db/tweets.db", // Sqlite Database location
  },
  bot_twitter: {
    tracker_timeout: 300000, // 5 min
    run_headless: true,
    ws_port: 8080,
    twitter_username: process.env.TWITTER_USERNAME || "",
    twitter_password: process.env.TWITTER_PASSWORD || "",
    twitter_email: process.env.TWITTER_EMAIL || "",
    default_browser: "C:/Program Files/Google/Chrome/Application/chrome.exe", // Replace with the path to your browser
    default_browser_data: "./.chrome_user_data", // Local data directory
    accounts: [
      {
        name: "Elon Musk",
        handle: "elonmusk",
      }
    ],
  },
};
