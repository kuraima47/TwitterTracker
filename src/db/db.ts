import sqlite3 from "sqlite3";
import { open } from "sqlite";
import { config } from "../config";
import { InsertNewPostDetails } from "../types";

export const getLatestPostsByHandles = async (handles: string[], limit: number = 20): Promise<any[]> => {
  try {
    const db = await open({
      filename: config.db.db_name_tracker_tweets,
      driver: sqlite3.Database,
    });

    const placeholders = handles.map(() => '?').join(',');
    const posts = await db.all(
      `SELECT * FROM posts WHERE handle IN (${placeholders}) ORDER BY created DESC LIMIT ?`,
      [...handles, limit]
    );

    // Parse images if they are strings
    posts.forEach(p => {
      if (p.post_images && typeof p.post_images === 'string') {
        try {
          p.post_images = JSON.parse(p.post_images);
        } catch (e) { p.post_images = []; }
      }
    });

    await db.close();
    return posts;
  } catch (error) {
    console.error("Error fetching posts:", error);
    return [];
  }
};

export const addTrackedAccount = async (name: string, handle: string): Promise<boolean> => {
  try {
    const db = await open({
      filename: config.db.db_name_tracker_tweets,
      driver: sqlite3.Database,
    });

    await db.exec(`
            CREATE TABLE IF NOT EXISTS accounts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                handle TEXT NOT NULL UNIQUE
            )
        `);

    await db.run(`INSERT OR IGNORE INTO accounts (name, handle) VALUES (?, ?)`, [name, handle]);
    await db.close();
    return true;
  } catch (error) {
    console.error("Error adding account:", error);
    return false;
  }
};

export const getTrackedAccounts = async (): Promise<{ name: string, handle: string }[]> => {
  try {
    const db = await open({
      filename: config.db.db_name_tracker_tweets,
      driver: sqlite3.Database,
    });

    await db.exec(`
            CREATE TABLE IF NOT EXISTS accounts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                handle TEXT NOT NULL UNIQUE
            )
        `);

    const rows = await db.all(`SELECT name, handle FROM accounts`);
    await db.close();
    return rows;
  } catch (e) { return []; }
}

export const getUserPreferences = async (wallet: string): Promise<string[]> => {
  try {
    const db = await open({
      filename: config.db.db_name_tracker_tweets,
      driver: sqlite3.Database,
    });

    // Ensure table exists
    await db.exec(`
            CREATE TABLE IF NOT EXISTS user_preferences (
                wallet TEXT NOT NULL,
                handle TEXT NOT NULL,
                PRIMARY KEY (wallet, handle)
            )
        `);

    const rows = await db.all(`SELECT handle FROM user_preferences WHERE wallet = ?`, [wallet]);
    await db.close();
    return rows.map(r => r.handle);
  } catch (error) {
    console.error("Error getting preferences:", error);
    return [];
  }
};

export const addUserPreference = async (wallet: string, handle: string): Promise<boolean> => {
  try {
    const db = await open({
      filename: config.db.db_name_tracker_tweets,
      driver: sqlite3.Database,
    });

    await db.exec(`
            CREATE TABLE IF NOT EXISTS user_preferences (
                wallet TEXT NOT NULL,
                handle TEXT NOT NULL,
                PRIMARY KEY (wallet, handle)
            )
        `);

    await db.run(`INSERT OR IGNORE INTO user_preferences (wallet, handle) VALUES (?, ?)`, [wallet, handle]);
    await db.close();
    return true;
  } catch (e) { return false; }
};

export const removeUserPreference = async (wallet: string, handle: string): Promise<boolean> => {
  try {
    const db = await open({
      filename: config.db.db_name_tracker_tweets,
      driver: sqlite3.Database,
    });
    await db.run(`DELETE FROM user_preferences WHERE wallet = ? AND handle = ?`, [wallet, handle]);
    await db.close();
    return true;
  } catch (e) { return false; }
};

export async function createPostsTable(database: any): Promise<boolean> {
  try {
    // Note: post_id changed to TEXT to support Farcaster hashes.
    // Platform column added.
    await database.exec(`
        CREATE TABLE IF NOT EXISTS posts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            post_id TEXT NOT NULL UNIQUE,  
            post_content STRING,
            post_images TEXT,
            post_pinned INTEGER DEFAULT 0,
            handle STRING NOT NULL,
            retweet INTEGER DEFAULT 0,
            retweet_handle STRING,
            crypto_related INTEGER DEFAULT 0,
            created INTEGER NOT NULL,
            broadcasted INTEGER DEFAULT 0,
            user_avatar STRING,
            is_reply INTEGER DEFAULT 0,
            platform TEXT DEFAULT 'twitter'
        );
      `);

    // Migration detection
    // 1. Add post_images
    try {
      await database.exec(`ALTER TABLE posts ADD COLUMN post_images TEXT;`);
    } catch (e: any) { }

    // 2. Add broadcasted
    try {
      await database.exec(`ALTER TABLE posts ADD COLUMN broadcasted INTEGER DEFAULT 0;`);
    } catch (e: any) { }

    // 3. Add user_avatar
    try {
      await database.exec(`ALTER TABLE posts ADD COLUMN user_avatar STRING;`);
    } catch (e: any) { }

    // 4. Add is_reply
    try {
      await database.exec(`ALTER TABLE posts ADD COLUMN is_reply INTEGER DEFAULT 0;`);
    } catch (e: any) { }

    // 5. Add platform
    try {
      await database.exec(`ALTER TABLE posts ADD COLUMN platform TEXT DEFAULT 'twitter';`);
    } catch (e: any) { }

    // Note: Changing post_id from INTEGER to TEXT in SQLite does not require a strict migration because SQLite acts as "Manifest Typing" essentially.
    // However, for strictness, we assume existing Integer IDs work fine as Text queries.
    // If strict mode was on, we would need to rebuild the table. For now, we assume simple SQLite usage.

    return true;
  } catch (error: any) {
    console.error("Error creating Posts table:", error);
    return false;
  }
}

export async function selectPostExistsByPostId(postId: string): Promise<any[]> {
  try {
    const db = await open({
      filename: config.db.db_name_tracker_tweets,
      driver: sqlite3.Database,
    });

    const postsTableExists = await createPostsTable(db);
    if (!postsTableExists) {
      await db.close();
      throw new Error("Could not create posts table.");
    }

    const transfer = await db.all(
      `SELECT * FROM posts WHERE post_id=?`,
      [postId]
    );

    await db.close();
    return transfer;
  } catch (error: any) {
    console.error("Error while checking post:", error);
    return [];
  }
}

export async function insertNewPost(newPost: InsertNewPostDetails): Promise<boolean> {
  try {
    const db = await open({
      filename: config.db.db_name_tracker_tweets,
      driver: sqlite3.Database,
    });

    const postsTableExists = await createPostsTable(db);
    if (!postsTableExists) {
      await db.close();
      throw new Error("Could not create posts table.");
    }

    if (postsTableExists) {
      const { post_id, post_content, post_images, post_pinned, handle, retweet, retweet_handle, crypto_related, created, broadcasted, user_avatar, is_reply, platform } = newPost;

      await db.run(
        `
      INSERT INTO posts (post_id, post_content, post_images, post_pinned, handle, retweet, retweet_handle, crypto_related, created, broadcasted, user_avatar, is_reply, platform)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
    `,
        [post_id, post_content, JSON.stringify(post_images || []), post_pinned, handle, retweet, retweet_handle, crypto_related, created, broadcasted, user_avatar || "", is_reply || 0, platform || 'twitter']
      );

      await db.close();
    }
    return true;
  } catch (error: any) {
    console.error("Error storing post:", error);
    return false;
  }
}

export async function clearAllTables(): Promise<boolean> {
  try {
    const db = await open({
      filename: config.db.db_name_tracker_tweets,
      driver: sqlite3.Database,
    });

    await db.exec(`DELETE FROM posts`);
    await db.exec(`DELETE FROM accounts`);

    await db.close();
    return true;
  } catch (e) { return false; }
}
