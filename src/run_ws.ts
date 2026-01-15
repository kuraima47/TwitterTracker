import { WSServer } from "./wss";
import { config } from "./config";
import * as dotenv from "dotenv";

dotenv.config();

console.log("Starting standalone WS Server...");

const port = config.bot_twitter.ws_port || 8080;
new WSServer(port);

console.log(`WS Server running on port ${port}`);

// Keep alive
setInterval(() => { }, 1000 * 60 * 60);
