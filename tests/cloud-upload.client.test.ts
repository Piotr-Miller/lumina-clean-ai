import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STRINGS } from "@/lib/enhance-strings";
import { prepareMaximUpload, prepareSunburstUpload, submitCloudJob } from "@/lib/services/cloud-upload.client";
import { UploadRefusedError } from "@/lib/engines/redraw-bound";
import { exifApp1, jfifApp0, jpegBytes, orientedJpegBytes, tiff, type Bytes } from "./helpers/jpeg-bytes";

// The redraw needs a DOM canvas; under `node` the default preparation reaches this stub instead.
const redrawUprightJpeg = vi.hoisted(() => vi.fn<(file: File) => Promise<File>>());
const redrawToSrgbJpeg = vi.hoisted(() =>
  vi.fn<(file: File, opts: { maxPixels: number; quality: number }) => Promise<File>>(),
);
const redrawToMaximPng = vi.hoisted(() => vi.fn<(file: File) => Promise<File>>());
vi.mock("@/lib/engines/canvas-helpers", () => ({ redrawUprightJpeg, redrawToSrgbJpeg, redrawToMaximPng }));

const ENDPOINT = "/api/enhance/cloud/create-job";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function jpeg(): File {
  return new File([new Uint8Array([1, 2, 3])], "night.jpg", { type: "image/jpeg" });
}

function png(): File {
  return new File([new Uint8Array([4, 5, 6])], "shot.png", { type: "image/png" });
}

function jpegFile(bytes: Bytes, name = "phone.jpg"): File {
  return new File([bytes], name, { type: "image/jpeg" });
}

/** A fetch stub where create-job succeeds and the PUT returns 200. */
function okFetch(jobId = "job-p") {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(
      jsonResponse({ jobId, uploadUrl: "https://x/u/j/source?token=t", uploadToken: "t", sourcePath: "u/j/source" }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function putInit(fetchMock: ReturnType<typeof vi.fn>): RequestInit {
  return (fetchMock.mock.calls[1] as [string, RequestInit])[1];
}

beforeEach(() => {
  redrawUprightJpeg.mockReset();
  redrawToSrgbJpeg.mockReset();
  redrawToMaximPng.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("submitCloudJob", () => {
  it("posts the derived jpg body, PUTs to the signed URL, and returns the jobId", async () => {
    const uploadUrl = "https://proj.supabase.co/storage/v1/object/upload/sign/photos/u/j/source.jpg?token=tok";
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({ jobId: "job-1", uploadUrl, uploadToken: "tok", sourcePath: "u/j/source.jpg" }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const file = jpeg();
    const result = await submitCloudJob(file, { pathId: "bread" });

    expect(result).toEqual({ jobId: "job-1" });

    const [postUrl, postInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(postUrl).toBe(ENDPOINT);
    expect(postInit.method).toBe("POST");
    expect(JSON.parse(postInit.body as string)).toEqual({
      fileExtension: "jpg",
      mimeType: "image/jpeg",
      pathId: "bread",
    });

    const [putUrl, putInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(putUrl).toBe(uploadUrl);
    expect(putInit.method).toBe("PUT");
    expect((putInit.headers as Record<string, string>)["Content-Type"]).toBe("image/jpeg");
    expect(putInit.body).toBe(file);
  });

  it("derives the png body and Content-Type for a png file", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({
          jobId: "job-2",
          uploadUrl: "https://x/u/j/source.png?token=t",
          uploadToken: "t",
          sourcePath: "u/j/source.png",
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await submitCloudJob(png(), { pathId: "bread" });

    const [, postInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(postInit.body as string)).toEqual({
      fileExtension: "png",
      mimeType: "image/png",
      pathId: "bread",
    });
    const [, putInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect((putInit.headers as Record<string, string>)["Content-Type"]).toBe("image/png");
  });

  it("maps a 401 from the route to a sign-in message and never PUTs", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse({ error: { code: "unauthorized" } }, 401));
    vi.stubGlobal("fetch", fetchMock);

    await expect(submitCloudJob(jpeg(), { pathId: "bread" })).rejects.toThrow("Please sign in to use Cloud AI.");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("maps the stale-page 400 to the reload message, not the photo-format message", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({ error: { code: "invalid_body", message: STRINGS.uploadErrors.stalePage } }, 400),
      );
    vi.stubGlobal("fetch", fetchMock);

    await expect(submitCloudJob(jpeg(), { pathId: "bread" })).rejects.toThrow(STRINGS.uploadErrors.stalePage);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("keeps the photo-format message for any other invalid_body", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(
          { error: { code: "invalid_body", message: "Expected fileExtension (jpg|png) and matching mimeType." } },
          400,
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    await expect(submitCloudJob(jpeg(), { pathId: "bread" })).rejects.toThrow(STRINGS.uploadErrors.route.invalid_body);
  });

  it("maps a 429 daily_cap_reached from the route to the cap message and never PUTs", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse({ error: { code: "daily_cap_reached" } }, 429));
    vi.stubGlobal("fetch", fetchMock);

    await expect(submitCloudJob(jpeg(), { pathId: "bread" })).rejects.toThrow(
      "The daily Cloud AI limit has been reached. Try the Local engine, or come back tomorrow.",
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("maps a 429 monthly_cap_reached from the route to the monthly message (no 'tomorrow') and never PUTs", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse({ error: { code: "monthly_cap_reached" } }, 429));
    vi.stubGlobal("fetch", fetchMock);

    await expect(submitCloudJob(jpeg(), { pathId: "bread" })).rejects.toThrow(
      "The monthly Cloud AI limit has been reached. Please use the Local engine until next month.",
    );
    expect(STRINGS.uploadErrors.route.monthly_cap_reached).not.toMatch(/tomorrow/i);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("maps a 503 cloud_paused from the route to the pause message and never PUTs", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse({ error: { code: "cloud_paused" } }, 503));
    vi.stubGlobal("fetch", fetchMock);

    await expect(submitCloudJob(jpeg(), { pathId: "bread" })).rejects.toThrow(
      "Cloud AI is temporarily unavailable due to maintenance. Please use the Local engine in the meantime.",
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("maps a 500 internal_error from the route to an unavailable message", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse({ error: { code: "internal_error" } }, 500));
    vi.stubGlobal("fetch", fetchMock);

    await expect(submitCloudJob(jpeg(), { pathId: "bread" })).rejects.toThrow(
      "Cloud processing is temporarily unavailable. Please try again.",
    );
  });

  it("maps a 413 from the signed-URL PUT to a too-large message", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({
          jobId: "job-3",
          uploadUrl: "https://x/u/j/source.jpg?token=t",
          uploadToken: "t",
          sourcePath: "u/j/source.jpg",
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 413 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(submitCloudJob(jpeg(), { pathId: "bread" })).rejects.toThrow(
      "This photo is too large to upload (max 25 MB). Try a smaller copy.",
    );
  });

  it("maps a 403 from the signed-URL PUT to a rejected-link message", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({
          jobId: "job-4",
          uploadUrl: "https://x/u/j/source.jpg?token=t",
          uploadToken: "t",
          sourcePath: "u/j/source.jpg",
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 403 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(submitCloudJob(jpeg(), { pathId: "bread" })).rejects.toThrow(
      "The upload link was rejected. Please try again.",
    );
  });

  it("falls back to a generic message when the route error body is not JSON", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response("<html>502</html>", { status: 502 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(submitCloudJob(jpeg(), { pathId: "bread" })).rejects.toThrow(
      "Couldn't start Cloud processing. Please try again.",
    );
  });

  it("maps a network-layer fetch failure to a connection message", async () => {
    const fetchMock = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", fetchMock);

    await expect(submitCloudJob(jpeg(), { pathId: "bread" })).rejects.toThrow(
      "Couldn't reach Cloud AI — check your connection and try again.",
    );
  });
});

describe("submitCloudJob preparation (before create-job)", () => {
  it("PUTs the prepared file and derives the MIME type and extension from it", async () => {
    const fetchMock = okFetch();
    const prepared = jpegFile(new Uint8Array([9, 9, 9]), "shot.jpg");
    const prepare = vi.fn().mockResolvedValue(prepared);
    const original = png();

    await submitCloudJob(original, { pathId: "bread", prepare });

    expect(prepare).toHaveBeenCalledWith(original);
    const [, postInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(postInit.body as string)).toEqual({
      fileExtension: "jpg",
      mimeType: "image/jpeg",
      pathId: "bread",
    });
    expect((putInit(fetchMock).headers as Record<string, string>)["Content-Type"]).toBe("image/jpeg");
    expect(putInit(fetchMock).body).toBe(prepared);
  });

  it("stops before create-job with the prepare-failure copy when preparation throws", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const prepare = vi.fn().mockRejectedValue(new Error("Canvas could not encode the image."));

    await expect(submitCloudJob(jpeg(), { pathId: "bread", prepare })).rejects.toThrow(
      STRINGS.uploadErrors.prepareFailed,
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("no job was created"),
      "Canvas could not encode the image.",
    );
  });

  it("rejects a prepared file over 25 MB before create-job", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const prepare = vi.fn().mockResolvedValue(jpegFile(new Uint8Array(25_000_001)));

    await expect(submitCloudJob(jpeg(), { pathId: "bread", prepare })).rejects.toThrow(STRINGS.fileValidation.tooLarge);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("by default PUTs an orientation-1 JPEG as the identical File, without warning", async () => {
    const fetchMock = okFetch();
    const warn = vi.spyOn(console, "warn");
    const file = jpegFile(orientedJpegBytes(1));

    await submitCloudJob(file, { pathId: "bread" });

    expect(putInit(fetchMock).body).toBe(file);
    expect(redrawUprightJpeg).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it("by default PUTs a PNG as the identical File", async () => {
    const fetchMock = okFetch();
    const file = png();

    await submitCloudJob(file, { pathId: "bread" });

    expect(putInit(fetchMock).body).toBe(file);
    expect(redrawUprightJpeg).not.toHaveBeenCalled();
  });

  it("by default PUTs a JPEG with no Exif as the identical File, without warning", async () => {
    const fetchMock = okFetch();
    const warn = vi.spyOn(console, "warn");
    const file = jpegFile(jpegBytes(jfifApp0()));

    await submitCloudJob(file, { pathId: "bread" });

    expect(putInit(fetchMock).body).toBe(file);
    expect(warn).not.toHaveBeenCalled();
  });

  it("by default treats tag 0 as unoriented and PUTs the identical File", async () => {
    const fetchMock = okFetch();
    const file = jpegFile(orientedJpegBytes(0));

    await submitCloudJob(file, { pathId: "bread" });

    expect(putInit(fetchMock).body).toBe(file);
    expect(redrawUprightJpeg).not.toHaveBeenCalled();
  });

  it("by default redraws an orientation-6 JPEG and PUTs the redrawn file", async () => {
    const fetchMock = okFetch();
    const upright = jpegFile(new Uint8Array([7, 7, 7]), "phone.jpg");
    redrawUprightJpeg.mockResolvedValue(upright);
    const file = jpegFile(orientedJpegBytes(6));

    await submitCloudJob(file, { pathId: "bread" });

    expect(redrawUprightJpeg).toHaveBeenCalledWith(file);
    expect(putInit(fetchMock).body).toBe(upright);
  });

  it("by default stops before create-job when the redraw of an oriented JPEG fails", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    redrawUprightJpeg.mockRejectedValue(new Error("Canvas 2D context unavailable."));

    await expect(submitCloudJob(jpegFile(orientedJpegBytes(8)), { pathId: "bread" })).rejects.toThrow(
      STRINGS.uploadErrors.prepareFailed,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("by default uploads a JPEG with unreadable Exif as stored, warning once with the consequence", async () => {
    const fetchMock = okFetch();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const badTiff = tiff({ orientation: 6 });
    badTiff.set([0x41, 0x42], 0); // unknown byte order
    const file = jpegFile(jpegBytes(exifApp1(badTiff)));

    await submitCloudJob(file, { pathId: "bread" });

    expect(putInit(fetchMock).body).toBe(file);
    expect(redrawUprightJpeg).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("may come back rotated or mirrored"));
  });

  it.each([0, 3])(
    "preserves the original JPEG and warns once for orientation component count %i",
    async (orientationCount) => {
      const fetchMock = okFetch();
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      const file = jpegFile(jpegBytes(exifApp1(tiff({ orientation: 6, orientationCount }))));

      await submitCloudJob(file, { pathId: "bread" });

      expect(putInit(fetchMock).body).toBe(file);
      expect(redrawUprightJpeg).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("may come back rotated or mirrored"));
    },
  );
});

describe("the Sunburst path (change gpt-image-26-sunburst-delivery)", () => {
  it("sends pathId and no Bread params when none are given", async () => {
    const fetchMock = okFetch();
    await submitCloudJob(jpeg(), { pathId: "sunburst", prepare: (f) => Promise.resolve(f) });
    const [, postInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(postInit.body as string)).toEqual({
      fileExtension: "jpg",
      mimeType: "image/jpeg",
      pathId: "sunburst",
    });
  });

  it("prepareSunburstUpload redraws every photo at the 12 MP bound and quality 0.95", async () => {
    const redrawn = jpegFile(new Uint8Array([7, 7, 7]), "night.jpg");
    redrawToSrgbJpeg.mockResolvedValue(redrawn);
    const original = png();
    await expect(prepareSunburstUpload(original)).resolves.toBe(redrawn);
    expect(redrawToSrgbJpeg).toHaveBeenCalledWith(original, { maxPixels: 12_000_000, quality: 0.95 });
  });

  it("a refused photo shows the refusal's own copy, never calls create-job, and is not logged as a failure", async () => {
    const fetchMock = okFetch();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const prepare = vi.fn().mockRejectedValue(new UploadRefusedError(STRINGS.uploadErrors.sunburstRefused.aspect));

    await expect(submitCloudJob(jpeg(), { pathId: "sunburst", prepare })).rejects.toThrow(
      STRINGS.uploadErrors.sunburstRefused.aspect,
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it("any other redraw failure keeps the generic preparation copy", async () => {
    const fetchMock = okFetch();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const prepare = vi.fn().mockRejectedValue(new Error("Canvas could not encode the image."));
    await expect(submitCloudJob(jpeg(), { pathId: "sunburst", prepare })).rejects.toThrow(
      STRINGS.uploadErrors.prepareFailed,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("the MAXIM path (change maxim-cloud-path)", () => {
  it("redraws every photo, PUTs the PNG, and sends no gamma or strength", async () => {
    const fetchMock = okFetch("job-m");
    const redrawn = new File([new Uint8Array([9, 9, 9])], "night.png", { type: "image/png" });
    redrawToMaximPng.mockResolvedValue(redrawn);
    const original = jpeg();

    await expect(submitCloudJob(original, { pathId: "maxim", prepare: prepareMaximUpload })).resolves.toEqual({
      jobId: "job-m",
    });

    expect(redrawToMaximPng).toHaveBeenCalledWith(original);
    const [, postInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(postInit.body as string) as Record<string, unknown>;
    expect(body).toEqual({ fileExtension: "png", mimeType: "image/png", pathId: "maxim" });
    expect(body).not.toHaveProperty("gamma");
    expect(body).not.toHaveProperty("strength");
    expect(putInit(fetchMock).body).toBe(redrawn);
    expect((putInit(fetchMock).headers as Record<string, string>)["Content-Type"]).toBe("image/png");
  });

  it("redraws a PNG too, never sending the original bytes", async () => {
    okFetch();
    const redrawn = new File([new Uint8Array([8, 8])], "shot.png", { type: "image/png" });
    redrawToMaximPng.mockResolvedValue(redrawn);
    const original = png();
    await expect(prepareMaximUpload(original)).resolves.toBe(redrawn);
    expect(redrawToMaximPng).toHaveBeenCalledWith(original);
  });

  it("a redraw failure stops before create-job with the preparation copy, so no cap slot is spent", async () => {
    const fetchMock = okFetch();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    redrawToMaximPng.mockRejectedValue(new Error("Canvas 2D context unavailable."));
    await expect(submitCloudJob(jpeg(), { pathId: "maxim", prepare: prepareMaximUpload })).rejects.toThrow(
      STRINGS.uploadErrors.prepareFailed,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
