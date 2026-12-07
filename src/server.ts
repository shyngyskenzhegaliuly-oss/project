import { fileURLToPath } from "node:url";
import { createApp } from "./app.ts";
import { Store } from "./store.ts";

const port = Number(process.env.PORT ?? 3000);
const file = fileURLToPath(new URL("../data/db.json", import.meta.url));

createApp(new Store(file)).listen(port, process.env.HOST ?? "127.0.0.1", () => {
  console.log(`http://localhost:${port}`);
});
