
import axios from 'axios';

interface FarcasterUser {
    fid: number;
    username: string;
    displayName: string;
    pfp?: {
        url: string;
        verified: boolean;
    };
}

interface FarcasterCast {
    hash: string;
    author: {
        fid: number;
        username: string;
        displayName: string;
        pfp?: {
            url: string;
        };
    };
    text: string;
    timestamp: number;
    embeds?: {
        images?: { url: string }[];
        urls?: { url: string }[];
        videos?: { url: string, thumbnailUrl?: string }[];
    }[];
    parentHash?: string; // If present, it's a reply
    recast?: boolean;
}

export class FarcasterService {
    private static instance: FarcasterService;

    private constructor() { }

    public static getInstance(): FarcasterService {
        if (!FarcasterService.instance) {
            FarcasterService.instance = new FarcasterService();
        }
        return FarcasterService.instance;
    }

    public async getUserByUsername(username: string): Promise<FarcasterUser | null> {
        try {
            // Remove @ if present
            const cleanUsername = username.replace('@', '');
            const url = `https://farcaster.xyz/~api/v2/user-by-username?username=${cleanUsername}`;
            console.log(`🔍 [Farcaster] Fetching user: ${cleanUsername}`);

            const response = await axios.get(url, {
                headers: {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'
                }
            });

            if (response.data && response.data.result && response.data.result.user) {
                return response.data.result.user as FarcasterUser;
            }
            return null;
        } catch (error) {
            console.error(`❌ [Farcaster] Error fetching user ${username}:`, error);
            return null;
        }
    }

    public async getRecentCasts(fid: number, limit: number = 15): Promise<FarcasterCast[]> {
        try {
            const url = `https://farcaster.xyz/~api/v2/casts?fid=${fid}&limit=${limit}`;
            console.log(`🔍 [Farcaster] Fetching casts for FID: ${fid}`);

            const response = await axios.get(url, {
                headers: {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'
                }
            });

            if (response.data && response.data.result && response.data.result.casts) {
                return response.data.result.casts as FarcasterCast[];
            }
            return [];
        } catch (error) {
            console.error(`❌ [Farcaster] Error fetching casts for ${fid}:`, error);
            return [];
        }
    }
}
