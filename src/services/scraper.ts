import puppeteer from "puppeteer";
import { config } from "../config";

export class ScraperService {
    private static instance: ScraperService;
    private browser: any;
    private isInitializing: boolean = false;

    private constructor() { }

    public static getInstance(): ScraperService {
        if (!ScraperService.instance) {
            ScraperService.instance = new ScraperService();
        }
        return ScraperService.instance;
    }

    private async initBrowser() {
        if (this.browser) return;
        if (this.isInitializing) {
            // Wait for initialization
            while (this.isInitializing) {
                await new Promise(resolve => setTimeout(resolve, 100));
            }
            return;
        }

        this.isInitializing = true;
        try {
            console.log("🚀 Launching Browser...");
            this.browser = await puppeteer.launch({
                headless: config.bot_twitter.run_headless || false,
                executablePath: config.bot_twitter.default_browser,
                userDataDir: config.bot_twitter.default_browser_data,
                args: ["--start-maximized"],
                defaultViewport: null,
            });
            console.log("✅ Browser Launched");
        } catch (error) {
            console.error("❌ Failed to launch browser:", error);
        } finally {
            this.isInitializing = false;
        }
    }

    private async login(page: any): Promise<boolean> {
        try {
            console.log("🔐 Checking login status...");
            await page.goto("https://x.com/home", { waitUntil: "load" });

            // Check if we are redirected to login
            const url = page.url();
            if (url.includes("login") || url.includes("logout")) {
                console.log("⚠️ Not logged in. Attempting login...");
                await page.goto("https://x.com/i/flow/login", { waitUntil: "networkidle2" });

                if (config.bot_twitter.twitter_username && config.bot_twitter.twitter_password) {
                    // ... (Login Logic) ...
                    // 1. Username
                    console.log("👉 Entering username...");
                    await page.waitForSelector('input[autocomplete="username"]');
                    await page.type('input[autocomplete="username"]', config.bot_twitter.twitter_username);
                    await page.keyboard.press('Enter');

                    // 2. Password or Email (unusual activity)
                    await new Promise(r => setTimeout(r, 2000));

                    // Check for "Enter your phone number or email address" challenge
                    const input = await page.$('input[name="text"]');
                    if (input) {
                        console.log("👉 Entering email for verification...");
                        await page.type('input[name="text"]', config.bot_twitter.twitter_email);
                        await page.keyboard.press('Enter');
                        await new Promise(r => setTimeout(r, 2000));
                    }

                    // 3. Password
                    console.log("👉 Entering password...");
                    await page.waitForSelector('input[name="password"]');
                    await page.type('input[name="password"]', config.bot_twitter.twitter_password);
                    await page.keyboard.press('Enter');

                    await page.waitForNavigation({ waitUntil: "load" });
                    console.log("✅ Login successful");
                    return true;
                } else {
                    console.warn("❌ No credentials provided in config. Scraping as guest (limited data).");
                    return false;
                }
            } else {
                console.log("✅ Already logged in");
                return true;
            }
        } catch (error) {
            console.error("❌ Login failed:", error);
            return false;
        }
    }

    public async getLatestPosts(name: string, handle: string): Promise<{ url: string, content: string, images: string[], avatar: string, is_reply: boolean, reply_to: string }[]> {
        if (!name || !handle) return [];

        await this.initBrowser();
        if (!this.browser) return [];

        try {
            const page = await this.browser.newPage();

            // Attempt login once per session (or check session)
            const isLoggedIn = await this.login(page);

            const scrapeUrl = isLoggedIn
                ? "https://x.com/" + handle + "/with_replies"
                : "https://x.com/" + handle;

            console.log(`🔍 Scraping ${handle} on ${scrapeUrl}...`);
            await page.goto(scrapeUrl, { waitUntil: "load" });

            // Wait a bit for dynamic content
            await new Promise((resolve) => setTimeout(resolve, 3000));

            const scrapeResult = await page.evaluate(
                (name: string, handle: string) => {
                    // 1. Try to get the main profile avatar from the header (Profile Page)
                    let mainAvatar = "";
                    const profileHeaderImg = document.querySelector('div[data-testid="UserProfileHeader_Items"] img[src*="profile_images"]');
                    if (profileHeaderImg) {
                        mainAvatar = (profileHeaderImg as HTMLImageElement).src;
                    }

                    const articles = Array.from(document.querySelectorAll('article'));
                    const posts: { url: string, content: string, images: string[], avatar: string, is_reply: boolean, reply_to: string }[] = [];

                    articles.forEach(article => {
                        const anchors = Array.from(article.querySelectorAll('a'));
                        let tweetUrl = "";

                        // Find the link to the status
                        for (const a of anchors) {
                            if (a.href.includes(`/status/`) && !a.href.includes("/analytics") && !a.href.includes("/photo")) {
                                tweetUrl = a.href;
                                break;
                            }
                        }

                        if (tweetUrl) {
                            const contentDiv = article.querySelector('div[data-testid="tweetText"]');
                            const content = contentDiv ? contentDiv.textContent || "" : "";

                            const images: string[] = [];

                            // 1. Photos
                            const photoDivs = Array.from(article.querySelectorAll('div[data-testid="tweetPhoto"]'));
                            photoDivs.forEach(div => {
                                const img = div.querySelector('img');
                                if (img && img.src) images.push(img.src);
                            });

                            // 2. Video Posters
                            const videoDivs = Array.from(article.querySelectorAll('div[data-testid="videoPlayer"]'));
                            videoDivs.forEach(div => {
                                const video = div.querySelector('video');
                                if (video && video.poster) images.push(video.poster);
                            });

                            // 3. Cards
                            const cardDivs = Array.from(article.querySelectorAll('div[data-testid="card.layoutLarge.media"] img, div[data-testid="card.wrapper"] img'));
                            cardDivs.forEach(img => {
                                const src = (img as HTMLImageElement).src;
                                if (src && !images.includes(src)) images.push(src);
                            });

                            // Avatar Logic:
                            let avatarUrl = "";
                            const avatarDiv = article.querySelector('div[data-testid="Tweet-User-Avatar"]');
                            if (avatarDiv) {
                                const img = avatarDiv.querySelector('img');
                                if (img) avatarUrl = img.src;
                            }

                            // Fallback to main profile avatar if scrape failed or if it's the main user's tweet
                            if ((!avatarUrl || avatarUrl.includes("default_profile_images")) && mainAvatar) {
                                avatarUrl = mainAvatar;
                            }

                            // Reply Logic
                            let isReply = false;
                            let replyTo = "";
                            const socialContext = article.innerText;
                            if (socialContext.includes("Replying to")) {
                                isReply = true;
                                const match = socialContext.match(/Replying to\s+(@\w+)/);
                                if (match) replyTo = match[1];
                            }

                            posts.push({ url: tweetUrl, content: content, images: images, avatar: avatarUrl, is_reply: isReply, reply_to: replyTo });
                        }
                    });

                    // Filter duplicates based on URL
                    const uniquePosts = posts.filter((post, index, self) =>
                        index === self.findIndex((t) => (
                            t.url === post.url
                        ))
                    );

                    return uniquePosts;
                },
                name,
                handle
            );

            await page.close();
            console.log(`📊 Found ${scrapeResult.length} tweets for ${handle}`);
            return scrapeResult;

        } catch (error) {
            console.error(`❌ Error scraping ${handle}:`, error);
            // If browser crashed, reset it
            try { await this.browser.close(); } catch (e) { }
            this.browser = null;
            return [];
        }
    }

    public async close() {
        if (this.browser) {
            await this.browser.close();
            this.browser = null;
        }
    }
}
