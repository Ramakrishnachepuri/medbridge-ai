// M9 reports: the camera fallback for a computer (or a browser that ignores capture="environment"). The
// picture is taken from a live camera preview into a canvas on this device and read like any photo;
// the camera stream stops as soon as the photo is taken or the preview is closed.
import { useEffect, useRef, useState } from "react";
import { bPrimary, bQuiet } from "../../clinical/brand";
import type { Lang } from "../types";
import { frameToFile } from "./camera";
import { rt } from "./text";

export function CameraCapture({ lang, onPhoto, onClose }: { lang: Lang; onPhoto: (f: File) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [err, setErr] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let live = true;
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1440 } }, audio: false })
      .then(
        (s) => {
          if (!live) return s.getTracks().forEach((t) => t.stop());
          stream.current = s;
          if (video.current) {
            video.current.srcObject = s;
            void video.current.play().catch(() => undefined);
          }
          setReady(true);
        },
        () => live && setErr(true),
      );
    return () => {
      live = false;
      stream.current?.getTracks().forEach((t) => t.stop());
      stream.current = null;
    };
  }, []);
  const stop = () => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  };
  return (
    <div className="grid gap-2 rounded-[12px] border border-brand-200 bg-brand-50 p-2" data-testid="rep-camera">
      {err ? (
        <p className="m-0 text-[15px] text-danger" role="alert" data-testid="rep-camera-error">{rt(lang, "cameraFailed")}</p>
      ) : (
        <video ref={video} className="max-h-[60vh] w-full rounded-[10px] bg-black" playsInline muted aria-label={rt(lang, "camera")} data-testid="rep-camera-video" />
      )}
      <div className="flex flex-wrap gap-2">
        {!err ? (
          <button
            type="button"
            className={bPrimary}
            disabled={!ready}
            data-testid="rep-camera-shoot"
            onClick={async () => {
              if (!video.current) return;
              try {
                const f = await frameToFile(video.current);
                stop();
                onPhoto(f);
              } catch {
                setErr(true);
              }
            }}
          >
            {rt(lang, "capture")}
          </button>
        ) : null}
        <button type="button" className={bQuiet} onClick={() => (stop(), onClose())} data-testid="rep-camera-close">{rt(lang, "closeCamera")}</button>
      </div>
    </div>
  );
}
