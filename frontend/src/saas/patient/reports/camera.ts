// M9 reports: camera helpers for the computer camera fallback (CameraCapture.tsx), unit tested in logic.test.ts.
// The review site sends "Permissions-Policy: camera=(self)" (owner approval 2026-12-17, DEC-4), so the computer
// camera is offered there; the Docker stack sends camera=(), so there only the phone's own camera (the file
// input with capture="environment") is offered.

type PolicyDoc = { featurePolicy?: { allowsFeature?: (f: string) => boolean }; permissionsPolicy?: { allowsFeature?: (f: string) => boolean } };

export function canUseCamera(
  n: { mediaDevices?: { getUserMedia?: unknown } } | undefined = typeof navigator === "undefined" ? undefined : navigator,
  doc: PolicyDoc | undefined = typeof document === "undefined" ? undefined : (document as unknown as PolicyDoc),
): boolean {
  if (typeof n?.mediaDevices?.getUserMedia !== "function") return false;
  const policy = doc?.permissionsPolicy ?? doc?.featurePolicy;
  return typeof policy?.allowsFeature === "function" ? policy.allowsFeature("camera") : true;
}

/** Draws the current video frame and returns it as a PNG file. */
export async function frameToFile(video: HTMLVideoElement, doc: Document = document): Promise<File> {
  const c = doc.createElement("canvas");
  c.width = video.videoWidth || 1280;
  c.height = video.videoHeight || 960;
  c.getContext("2d")!.drawImage(video, 0, 0, c.width, c.height);
  const blob = await new Promise<Blob | null>((res) => c.toBlob(res, "image/png"));
  if (!blob) throw new Error("no frame");
  return new File([blob], "camera-photo.png", { type: "image/png" });
}
