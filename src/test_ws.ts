import { WebSocket } from "ws";

const ws = new WebSocket("ws://localhost:8080");

ws.on("open", () => {
    console.log("Connected to WS");

    // Login with a wallet
    const wallet = "0x123...abc";
    console.log(`Logging in with wallet: ${wallet}`);
    ws.send(JSON.stringify({ type: "login", wallet }));

    // Subscribe to an account
    const handle = "ElonMusk";
    console.log(`Subscribing to: ${handle}`);
    ws.send(JSON.stringify({ type: "subscribe", handles: [handle] }));
});

ws.on("message", (data) => {
    const message = JSON.parse(data.toString());
    console.log("Received message:", message.type);
    if (message.type === "history") {
        console.log(`History received: ${message.posts.length} posts`);
        // console.log(message.posts);
    } else if (message.type === "new_tweet") {
        console.log("New tweet received:", message.tweet);
    }
});

ws.on("error", (err) => {
    console.error("WS Error:", err);
});
