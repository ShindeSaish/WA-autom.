import { createApp } from "../../index.js";
import { onShutdown } from "@netlify/server";

const port = Number(process.env.PORT || 4000);
const { app, server, db, broadcast, wss } = createApp();

server.listen(port, () => {
  console.log(`WA Automation Netlify Server listening on port ${port}`);
});

onShutdown(async () => {
  if (wss?.clients) {
    for (const client of wss.clients) {
      try {
        client.close(1012, "Server restarting");
      } catch {}
    }
  }
});

export const config = {
  path: "/*",
};
