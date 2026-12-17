import { useEffect, useRef, useState } from "react";
import { Room, RoomEvent, Track } from "livekit-client";
import { trpc } from "@/lib/trpc";

type LiveKitViewerProps = {
  sessionId: number;
  onClose?: () => void;
};

/** Connects an authenticated viewer to a live Lumen Live room. */
export function LiveKitViewer({ sessionId, onClose }: LiveKitViewerProps) {
  const mediaContainerRef = useRef<HTMLDivElement>(null);
  const roomRef = useRef<Room | null>(null);
  const [status, setStatus] = useState("Connecting to live room…");
  const [error, setError] = useState("");
  const tokenMutation = trpc.live.viewerToken.useMutation();

  useEffect(() => {
    let cancelled = false;
    let room: Room | null = null;
    const attachedElements = new Set<HTMLElement>();

    const attachTrack = (track: Track) => {
      const container = mediaContainerRef.current;
      if (!container || cancelled) return;
      const element = track.attach();
      element.style.width = "100%";
      element.style.height = "100%";
      element.style.objectFit = "contain";
      container.appendChild(element);
      attachedElements.add(element);
    };

    const connect = async () => {
      try {
        const credentials = await tokenMutation.mutateAsync({
          sessionId,
          connectionId: crypto.randomUUID(),
        });
        if (cancelled) return;
        room = new Room({ adaptiveStream: true, dynacast: true });
        roomRef.current = room;
        room.on(RoomEvent.TrackSubscribed, track => attachTrack(track));
        room.on(RoomEvent.TrackUnsubscribed, track => {
          track.detach().forEach(element => {
            attachedElements.delete(element);
            element.remove();
          });
        });
        room.on(RoomEvent.Disconnected, () => {
          if (!cancelled) setStatus("The broadcast has disconnected.");
        });
        await room.connect(credentials.url, credentials.token);
        if (cancelled) {
          await room.disconnect();
          return;
        }
        room.remoteParticipants.forEach(participant => {
          participant.trackPublications.forEach(publication => {
            if (publication.track && publication.isSubscribed)
              attachTrack(publication.track);
          });
        });
        setStatus("Connected · waiting for the creator’s video…");
      } catch (cause) {
        if (!cancelled)
          setError(
            cause instanceof Error
              ? cause.message
              : "Unable to join this live room."
          );
      }
    };

    void connect();
    return () => {
      cancelled = true;
      attachedElements.forEach(element => element.remove());
      attachedElements.clear();
      if (roomRef.current === room) roomRef.current = null;
      void room?.disconnect();
    };
    // A new session ID should establish a new room connection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  return (
    <section className="livekit-viewer" aria-label="Live video player">
      <div ref={mediaContainerRef} className="livekit-viewer-media" />
      {!error && <div className="livekit-viewer-status">{status}</div>}
      {error && (
        <div className="livekit-viewer-error" role="alert">
          {error}
        </div>
      )}
      {onClose && (
        <button
          type="button"
          className="secondary-modal-button"
          onClick={onClose}
        >
          Close player
        </button>
      )}
    </section>
  );
}
