const ws = new WebSocket("ws://localhost:4000/ws");
let count = 0;

ws.onopen = () => console.log("OPEN");
ws.onerror = () => console.log("ERR");
ws.onmessage = (event) => {
  const message = JSON.parse(event.data);
  const db = message.data.nodes.find((n) => n.label === "db");
  console.log(`MSG ${++count} db=${db?.status ?? "?"}/${db?.health ?? "?"}`);
};

setTimeout(() => process.exit(0), 12000);
