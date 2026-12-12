import { createServer } from "node:http";

process.env.TELEGRAM_BOT_TOKEN = "test-token";
process.env.TELEGRAM_CHAT_ID = "12345";
process.env.TELEGRAM_API_BASE = "http://127.0.0.1:4555";

const { sendTestAlert } = await import("../src/alerts.js");

let received:
  | { url: string; body: { chat_id?: string; text?: string } }
  | null = null;

const server = createServer((req, res) => {
  let body = "";
  req.on("data", (chunk) => {
    body += chunk;
  });
  req.on("end", () => {
    received = { url: req.url ?? "", body: JSON.parse(body) };
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ ok: true }));
  });
});

await new Promise<void>((resolve) => server.listen(4555, resolve));

const result = await sendTestAlert();
server.close();

console.log(JSON.stringify({ result, received }, null, 2));

if (
  !received ||
  received.url !== "/bottest-token/sendMessage" ||
  received.body.chat_id !== "12345" ||
  !String(received.body.text).includes("test alert")
) {
  console.error("Telegram payload test failed");
  process.exit(1);
}

console.log("Telegram payload test passed");
