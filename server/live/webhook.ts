import type { Express, Request, Response } from "express";
import { WebhookReceiver } from "livekit-server-sdk";
import { reconcileLiveKitRoomFinished } from "../db";
import { ENV } from "../_core/env";

type ReconcileRoomFinished = (roomName: string) => Promise<unknown>;

function rawBody(req: Request) {
  return Buffer.isBuffer(req.body) ? req.body.toString("utf8") : "";
}

export function registerLiveKitWebhook(
  app: Express,
  reconcileRoomFinished: ReconcileRoomFinished = reconcileLiveKitRoomFinished
) {
  app.post("/api/livekit/webhook", async (req: Request, res: Response) => {
    if (!ENV.liveKitApiKey || !ENV.liveKitApiSecret) {
      res.status(503).json({ error: "LiveKit is not configured" });
      return;
    }
    const body = rawBody(req);
    if (!body) {
      res.status(400).json({ error: "Webhook body is required" });
      return;
    }
    let event;
    try {
      event = await new WebhookReceiver(
        ENV.liveKitApiKey,
        ENV.liveKitApiSecret
      ).receive(body, req.header("Authorization") ?? undefined);
    } catch (error) {
      console.warn(
        "LiveKit webhook authentication rejected",
        error instanceof Error ? error.message : "unknown error"
      );
      res.status(401).json({ error: "Invalid LiveKit webhook" });
      return;
    }
    try {
      const roomName = event.room?.name;
      if (event.event === "room_finished" && roomName) {
        await reconcileRoomFinished(roomName);
      }
      res.status(200).json({ received: true });
    } catch (error) {
      console.warn(
        "LiveKit webhook processing failed",
        error instanceof Error ? error.message : "unknown error"
      );
      res.status(500).json({ error: "LiveKit webhook processing failed" });
    }
  });
}
