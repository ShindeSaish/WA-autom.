import http from "node:http";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import { getDb } from "./db.js";
import { startScheduler } from "./scheduler.js";
import { createAuthRouter } from "./routes/auth.js";
import { createProjectsRouter } from "./routes/projects.js";
import { createContactsRouter } from "./routes/contacts.js";
import { createChatsRouter } from "./routes/chats.js";
import { createTemplatesRouter } from "./routes/templates.js";
import { createCampaignsRouter } from "./routes/campaigns.js";
import { createFlowsRouter } from "./routes/flows.js";
import { createWebhooksRouter } from "./routes/webhooks.js";

export function createApp({ dbPath } = {}) {
  const db = getDb(dbPath);
  const app = express();
  app.use(express.json({ limit: "2mb" }));

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: "/ws" });
  const clientsByProject = new Map();

  wss.on("connection", (ws, req) => {
    const url = new URL(req.url || "/ws", "http://localhost");
    const projectId = url.searchParams.get("projectId") || "prj_default";
    if (!clientsByProject.has(projectId)) {
      clientsByProject.set(projectId, new Set());
    }
    clientsByProject.get(projectId).add(ws);

    ws.send(JSON.stringify({ type: "connected", projectId }));

    ws.on("close", () => {
      clientsByProject.get(projectId)?.delete(ws);
    });
  });

  const broadcast = (projectId, event) => {
    const clients = clientsByProject.get(projectId);
    if (!clients) return;
    const payload = JSON.stringify(event);
    for (const client of clients) {
      if (client.readyState === 1) {
        client.send(payload);
      }
    }
  };

  const stopScheduler = startScheduler(db, broadcast);
  server.on("close", () => stopScheduler());

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, service: "wa-automation", version: "2.0.0" });
  });

  const webhooksRouter = createWebhooksRouter(db, broadcast);

  app.use("/api/auth", createAuthRouter(db));
  app.use("/api/projects", createProjectsRouter(db));
  app.use("/api/projects/:projectId/contacts", createContactsRouter(db, broadcast));
  app.use("/api/projects/:projectId/chats", createChatsRouter(db, broadcast));
  app.use("/api/projects/:projectId/templates", createTemplatesRouter(db));
  app.use("/api/projects/:projectId/campaigns", createCampaignsRouter(db, broadcast));
  app.use("/api/projects/:projectId/flows", createFlowsRouter(db));
  app.use("/webhook", webhooksRouter);
  app.use("/api", webhooksRouter);
  app.use("/", webhooksRouter); // Enables /r/:recipientId click-tracking links

  const candidateDirs = [
    path.join(process.cwd(), "client", "dist"),
    path.join(process.cwd(), "dist"),
    path.join(process.cwd(), "..", "client", "dist"),
    path.resolve(fileURLToPath(new URL("../client/dist", import.meta.url))),
    path.resolve(fileURLToPath(new URL("../../client/dist", import.meta.url))),
    path.resolve(fileURLToPath(new URL("../dist", import.meta.url))),
  ];
  const distDir = candidateDirs.find((d) => fs.existsSync(d) && fs.existsSync(path.join(d, "index.html")));
  if (distDir) {
    app.use(express.static(distDir));
    app.get(/^(?!\/api\/|\/webhook\/|\/r\/|\/ws).*/, (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  return { app, server, db, broadcast, wss };
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const port = Number(process.env.PORT || 4000);
  const { server } = createApp();
  server.listen(port, () => {
    console.log(`WA Automation server listening on http://localhost:${port}`);
  });
}
