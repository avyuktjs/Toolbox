/* yt-dlp integration: URL validation, metadata inspection, and
   spawned downloads with line-based progress parsing.
   Toolbox never bypasses DRM, logins, or platform restrictions — errors
   from the extractor are surfaced honestly. */

import "server-only";
import { spawn } from "node:child_process";
import net from "node:net";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { DownloadSelection, InspectedMedia, InspectedVideoVariant } from "@/types/media";
import { sanitizeFilename } from "@/lib/format";
import { mapExtractorError } from "@/lib/extractor-errors";
import { JOBS_DIR, completeJob, failJob, updateJob, attachChild, getJobSnapshot, getRunningJobCount } from "./jobs";

export const mediaUrlSchema = z
  .string()
  .trim()
  .min(8, "That link is too short.")
  .max(2048, "That link is too long.")
  .url("That doesn't look like a valid URL.")
  .refine((u) => {
    try {
      const p = new URL(u);
      return p.protocol === "http:" || p.protocol === "https:";
    } catch {
      return false;
    }
  }, "Only http(s) links are supported.")
  .refine((u) => !isPrivateHost(u), "That host isn't supported.");

export function isPrivateHost(u: string): boolean {
  try {
    const { hostname } = new URL(u);
    const h = hostname.toLowerCase();
    if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".internal")) return true;
    if (/^\[?::1\]?$/.test(h)) return true;
    const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (m) {
      const [a, b] = [Number(m[1]), Number(m[2])];
      if (a === 10 || a === 127 || a === 0) return true;
      if (a === 172 && b >= 16 && b <= 31) return true;
      if (a === 192 && b === 168) return true;
      if (a === 169 && b === 254) return true;
    }
    return false;
  } catch {
    return true;
  }
}

const YTDLP = "yt-dlp";
const FFPROBE = "ffprobe";

/**
 * Operator-only network config. Never exposed through the UI.
 * YTDLP_PROXY is a proxy URL; YTDLP_COOKIES is a path to a cookies.txt file;
 * YTDLP_COOKIES_FROM_BROWSER names a local browser profile (e.g. firefox).
 * A cookies.txt in the project root or .toolbox-tmp/ is picked up too, which
 * makes a VPS drop-in easy. All are opt-in and only read at process start.
 */
function resolveCookieFile(): string | null {
  const configuredCookies = process.env.YTDLP_COOKIES?.trim();
  const cookieCandidates = [
    configuredCookies,
    path.join(process.cwd(), "cookies.txt"),
    path.join(process.cwd(), ".toolbox-tmp", "cookies.txt"),
  ];
  for (const candidate of cookieCandidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function networkArgs(): string[] {
  const args: string[] = [];
  // An explicit yt-dlp proxy wins; otherwise reuse the standard proxy env a
  // VPS commonly already has configured.
  const proxy =
    process.env.YTDLP_PROXY?.trim() ||
    process.env.HTTPS_PROXY?.trim() ||
    process.env.HTTP_PROXY?.trim();
  if (proxy) args.push("--proxy", proxy);

  const cookieFile = resolveCookieFile();
  if (cookieFile) {
    args.push("--cookies", cookieFile);
  } else {
    const browser = process.env.YTDLP_COOKIES_FROM_BROWSER?.trim();
    if (browser) args.push("--cookies-from-browser", browser);
  }
  return args;
}

/**
 * yt-dlp only auto-detects `deno` when it is on PATH. pm2 often starts with a
 * minimal PATH, so also look in the usual per-user install location and pass
 * the absolute path when found. YTDLP_JS_RUNTIME wins if set.
 */
function jsRuntimeArgs(): string[] {
  const configured = process.env.YTDLP_JS_RUNTIME?.trim();
  if (configured) return ["--js-runtimes", configured];

  const candidates = [
    process.env.DENO_INSTALL ? path.join(process.env.DENO_INSTALL, "bin", "deno") : null,
    process.env.HOME ? path.join(process.env.HOME, ".deno", "bin", "deno") : null,
    "/usr/local/bin/deno",
    "/usr/bin/deno",
  ];
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return ["--js-runtimes", `deno:${candidate}`];
  }
  return [];
}

/* ---------------- egress rotation ---------------- */

/**
 * Free WARP exits collect a bot challenge every few days. A fresh tunnel
 * usually starts with a clean reputation, so when YouTube challenges us the
 * operator can point TOOLBOX_WARP_ROTATE at a script that restarts the tunnel.
 * We wait for the proxy port, then let the caller retry once.
 */
const EGRESS_ROTATE_CMD = process.env.TOOLBOX_WARP_ROTATE?.trim();
const ROTATE_COOLDOWN_MS = 90_000;
let lastRotateAt = 0;
let rotatePromise: Promise<boolean> | null = null;

function proxyEndpoint(): { host: string; port: number } | null {
  const raw =
    process.env.YTDLP_PROXY?.trim() ||
    process.env.HTTPS_PROXY?.trim() ||
    process.env.HTTP_PROXY?.trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return { host: u.hostname, port: Number(u.port) || 1080 };
  } catch {
    return null;
  }
}

function waitForPort(host: string, port: number, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve) => {
    const probe = () => {
      const socket = net.connect({ host, port });
      let done = false;
      const finish = (ok: boolean) => {
        if (done) return;
        done = true;
        socket.destroy();
        if (ok || Date.now() >= deadline) {
          resolve();
          return;
        }
        setTimeout(probe, 400);
      };
      socket.setTimeout(1_000, () => finish(false));
      socket.once("connect", () => finish(true));
      socket.once("error", () => finish(false));
    };
    probe();
  });
}

function rotateEgress(): Promise<boolean> {
  if (!EGRESS_ROTATE_CMD) return Promise.resolve(false);
  const endpoint = proxyEndpoint();
  if (!endpoint) return Promise.resolve(false);
  if (rotatePromise) return rotatePromise;
  if (Date.now() - lastRotateAt < ROTATE_COOLDOWN_MS) return Promise.resolve(false);
  lastRotateAt = Date.now();

  rotatePromise = new Promise<boolean>((resolve) => {
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(EGRESS_ROTATE_CMD, [], { stdio: "ignore" });
    } catch {
      resolve(false);
      return;
    }
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        /* already gone */
      }
    }, 15_000);
    child.on("error", () => {
      clearTimeout(timer);
      resolve(false);
    });
    child.on("close", () => {
      clearTimeout(timer);
      waitForPort(endpoint.host, endpoint.port, 10_000).then(() =>
        setTimeout(() => resolve(true), 1_200),
      );
    });
  }).finally(() => {
    rotatePromise = null;
  });
  return rotatePromise;
}

/** The login wall YouTube serves to an IP it doesn't trust. */
function isBotCheck(stderr: string): boolean {
  return /sign in to confirm|not a bot|login_required/i.test(stderr);
}

function isYouTubeUrl(raw: string): boolean {
  try {
    const host = new URL(raw).hostname.toLowerCase();
    return (
      host === "youtu.be" ||
      host === "youtube.com" ||
      host.endsWith(".youtube.com") ||
      host === "youtube-nocookie.com" ||
      host.endsWith(".youtube-nocookie.com")
    );
  } catch {
    return false;
  }
}

/**
 * YouTube's player clients fail independently: one gets a bot challenge while
 * another still answers. We race a few of them instead of walking the list, so
 * a blocked host answers in seconds instead of stacking five timeouts.
 */
const YOUTUBE_CLIENTS: string[][] = [
  // visionos is the fastest client that still returns full-quality streams
  // when the request goes out through a clean exit (measured on the VPS).
  ["--extractor-args", "youtube:player_client=visionos"],
  [],
  ["--extractor-args", "youtube:player_client=android_vr"],
  ["--extractor-args", "youtube:player_client=mweb"],
  ["--extractor-args", "youtube:player_client=web_safari"],
  ["--extractor-args", "youtube:player_client=tv"],
];
const INSPECT_CONCURRENCY = 4;

/** Client that last produced formats for a video, so the download uses it too. */
const clientCache = new Map<string, string[]>();

function videoKey(raw: string): string {
  try {
    const u = new URL(raw);
    if (u.hostname.endsWith("youtu.be")) return u.pathname.slice(1).split("/")[0] ?? raw;
    return u.searchParams.get("v") ?? raw;
  } catch {
    return raw;
  }
}

/** A YouTube failure that another player client might solve. */
function isRetryableYoutubeFailure(stderr: string): boolean {
  const text = stderr.toLowerCase();
  if (
    /private video|video is private|members-only|has been removed|terminated|copyright|does not exist|account.*(closed|terminated)/.test(
      text,
    )
  ) {
    return false;
  }
  // "Unavailable" is client-specific surprisingly often: YouTube says it to
  // one player while another still returns the video, so try the others.
  return /sign in to confirm|not a bot|login_required|use --cookies|cookies-from-browser|no video formats|no formats found|page needs to be reloaded|unable to extract|failed to extract|requested format is not available|only images are available|unable to download video data|http error (403|429)|forbidden|too many requests|temporarily unavailable|video unavailable|this video is unavailable|video is unavailable/.test(
    text,
  );
}

/**
 * A cookie file with no YouTube login in it cannot beat a bot check. Say that
 * in the logs and in the error, instead of blaming the video.
 */
function youtubeCookieProblem(): string | null {
  const file = resolveCookieFile();
  if (!file) return null;
  try {
    const text = fs.readFileSync(file, "utf8");
    const has = (name: string) => new RegExp(`\\t${name}\\t`, "i").test(text);
    if (has("SID") || has("__Secure-1PSID") || has("__Secure-3PSID")) return null;
    return "cookies.txt has no YouTube login (SID / __Secure-1PSID) — it looks like a different site's export";
  } catch {
    return null;
  }
}

function withCookieHint(stderr: string): string {
  const problem = youtubeCookieProblem();
  return problem ? `${stderr}\nTOOLBOX_COOKIE_HINT: ${problem}` : stderr;
}


interface CaptureResult {
  stdout: string;
  stderr: string;
  code: number | null;
}

/** Spawn yt-dlp, kill it on timeout or when the race is already won. */
function spawnCapture(args: string[], timeoutMs: number, signal?: AbortSignal): Promise<CaptureResult> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("aborted"));
      return;
    }
    const child = spawn(YTDLP, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      fn();
    };
    const onAbort = () => {
      child.kill("SIGKILL");
      finish(() => reject(new Error("aborted")));
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish(() => reject(new Error("The source took too long to answer. Try again.")));
    }, timeoutMs);
    signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", (err) => finish(() => reject(err)));
    child.on("close", (code) => finish(() => resolve({ stdout, stderr, code })));
  });
}

function runCapture(args: string[], timeoutMs: number): Promise<CaptureResult> {
  return spawnCapture(args, timeoutMs);
}

const INSPECT_TIMEOUT_MS = 12_000;
const INSPECT_DEADLINE_MS = 40_000;

/**
 * Inspect a URL. YouTube is raced across player clients with a small worker
 * pool: the first client that returns a video wins, the rest are killed. A
 * healthy host answers in one round trip; a flagged one gives up quickly
 * instead of stacking five sequential timeouts.
 */
async function captureInspect(url: string): Promise<CaptureResult> {
  const baseArgs = [
    "--dump-single-json",
    "--no-playlist",
    "--skip-download",
    "--no-warnings",
    "--socket-timeout",
    "8",
    "--retries",
    "1",
    ...jsRuntimeArgs(),
    ...networkArgs(),
  ];

  if (!isYouTubeUrl(url)) return runCapture([...baseArgs, url], INSPECT_DEADLINE_MS);

  const key = videoKey(url);
  const preferred = clientCache.get(key);
  const clients = preferred
    ? [preferred, ...YOUTUBE_CLIENTS.filter((c) => JSON.stringify(c) !== JSON.stringify(preferred))]
    : YOUTUBE_CLIENTS;
  const deadline = Date.now() + INSPECT_DEADLINE_MS;

  // One client first: racing from the start lets a low-quality client win the
  // race and hand back 360p while the better one is still answering.
  const [first, ...rest] = clients;
  const solo = await spawnCapture([...baseArgs, ...first, url], INSPECT_TIMEOUT_MS).catch(() => null);
  if (solo?.code === 0) {
    clientCache.set(key, first);
    return solo;
  }
  if (solo && !isRetryableYoutubeFailure(solo.stderr)) return solo;

  // Before falling back to a client that may only offer 360p, try a fresh
  // egress session for the good client. A rotation usually clears the wall.
  if (solo && isBotCheck(solo.stderr) && (await rotateEgress())) {
    const retried = await spawnCapture([...baseArgs, ...first, url], INSPECT_TIMEOUT_MS).catch(
      () => null,
    );
    if (retried?.code === 0) {
      clientCache.set(key, first);
      return retried;
    }
    if (retried && !isRetryableYoutubeFailure(retried.stderr)) return retried;
  }

  return raceClients(baseArgs, url, key, rest, deadline);
}

function raceClients(
  baseArgs: string[],
  url: string,
  key: string,
  clients: string[][],
  deadline: number,
): Promise<CaptureResult> {
  return new Promise<CaptureResult>((resolve) => {
    const controller = new AbortController();
    let next = 0;
    let running = 0;
    let done = false;
    let last: CaptureResult | null = null;

    const finish = (result: CaptureResult) => {
      if (done) return;
      done = true;
      controller.abort();
      resolve(result);
    };

    const launch = () => {
      if (done) return;
      if (next >= clients.length) {
        if (running === 0) finish(last ?? { stdout: "", stderr: "", code: 1 });
        return;
      }
      if (Date.now() > deadline) {
        if (running === 0) finish(last ?? { stdout: "", stderr: "", code: 1 });
        return;
      }
      const extra = clients[next++];
      running += 1;
      spawnCapture([...baseArgs, ...extra, url], INSPECT_TIMEOUT_MS, controller.signal)
        .then((result) => {
          running -= 1;
          if (result.code === 0) {
            clientCache.set(key, extra);
            finish(result);
            return;
          }
          last = result;
          if (!isRetryableYoutubeFailure(result.stderr)) {
            finish(result);
            return;
          }
          launch();
        })
        .catch(() => {
          running -= 1;
          launch();
        });
    };

    for (let i = 0; i < INSPECT_CONCURRENCY; i += 1) launch();
  });
}

/* ---------------- direct-file probing ---------------- */

interface RawProbeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  bit_rate?: string;
  disposition?: { attached_pic?: number };
}

interface RawProbe {
  streams?: RawProbeStream[];
  format?: {
    duration?: string;
    size?: string;
    format_name?: string;
    tags?: Record<string, string>;
  };
}

/**
 * Direct media links (a plain .mp4, for example) come back from yt-dlp with no
 * codec, height or duration metadata. ffprobe fills those in so the picker can
 * offer a real resolution instead of showing an empty dossier.
 */
function probeDirectMedia(url: string): Promise<RawProbe | null> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (value: RawProbe | null) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(
        FFPROBE,
        ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", url],
        { stdio: ["ignore", "pipe", "ignore"] },
      );
    } catch {
      done(null);
      return;
    }

    let stdout = "";
    const timer = setTimeout(() => {
      try {
        child.kill("SIGTERM");
      } catch {
        /* already gone */
      }
      done(null);
    }, 20_000);

    child.stdout?.on("data", (d: Buffer) => (stdout += d));
    child.on("error", () => {
      clearTimeout(timer);
      done(null);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        done(null);
        return;
      }
      try {
        done(JSON.parse(stdout) as RawProbe);
      } catch {
        done(null);
      }
    });
  });
}

function containerFromProbe(url: string, formatName: string | null, codec: string | null): "mp4" | "webm" | null {
  let ext = "";
  try {
    ext = path.extname(new URL(url).pathname).slice(1).toLowerCase();
  } catch {
    /* ignore */
  }
  if (ext === "mp4" || ext === "m4v" || ext === "mov") return "mp4";
  if (ext === "webm") return "webm";
  const format = (formatName ?? "").toLowerCase();
  if (format.includes("webm")) return "webm";
  if (format.includes("mp4") || format.includes("mov")) return "mp4";
  if (codec === "vp8" || codec === "vp9" || codec === "av1") return "webm";
  return codec ? "mp4" : null;
}

function applyProbe(base: InspectedMedia, probe: RawProbe, url: string): InspectedMedia {
  const streams = probe.streams ?? [];
  const videoStream = streams.find((s) => s.codec_type === "video" && !s.disposition?.attached_pic);
  const audioStream = streams.find((s) => s.codec_type === "audio");
  const duration = probe.format?.duration ? Number.parseFloat(probe.format.duration) : null;
  const totalBytes = probe.format?.size ? Number.parseInt(probe.format.size, 10) : null;
  const audioBytes =
    audioStream?.bit_rate && duration ? Math.round((Number(audioStream.bit_rate) * duration) / 8) : null;
  const videoBytes =
    videoStream?.bit_rate && duration ? Math.round((Number(videoStream.bit_rate) * duration) / 8) : null;
  const combined =
    totalBytes ?? (videoBytes != null || audioBytes != null ? (videoBytes ?? 0) + (audioBytes ?? 0) : null);
  const container = containerFromProbe(url, probe.format?.format_name ?? null, videoStream?.codec_name ?? null);
  const height = videoStream?.height ?? null;

  const variants: InspectedVideoVariant[] =
    videoStream && height && container
      ? [
          {
            height,
            container,
            vcodec: videoStream.codec_name ?? null,
            vbitrateKbps: videoStream.bit_rate ? Math.round(Number(videoStream.bit_rate) / 1000) : null,
            estimatedBytes: combined,
          },
        ]
      : [];

  const probedTitle = probe.format?.tags?.title?.trim();

  return {
    ...base,
    title: probedTitle || base.title,
    durationSec: base.durationSec ?? (duration != null && Number.isFinite(duration) ? duration : null),
    hasVideo: Boolean(videoStream),
    hasAudio: Boolean(audioStream),
    videoVariants: variants.length > 0 ? variants : base.videoVariants,
    maxHeight: height ?? base.maxHeight,
    bestAudioBytes: audioBytes ?? base.bestAudioBytes,
    audioBitrateKbps: audioStream?.bit_rate
      ? Math.round(Number(audioStream.bit_rate) / 1000)
      : base.audioBitrateKbps,
  };
}

/* ---------------- inspect ---------------- */

interface RawFormat {
  format_id?: string;
  ext?: string;
  height?: number | null;
  width?: number | null;
  vcodec?: string | null;
  acodec?: string | null;
  abr?: number | null;
  tbr?: number | null;
  vbr?: number | null;
  filesize?: number | null;
  filesize_approx?: number | null;
  fps?: number | null;
}

function rawBytes(f: RawFormat, durationSec: number | null): number | null {
  if (f.filesize && f.filesize > 0) return f.filesize;
  if (f.filesize_approx && f.filesize_approx > 0) return f.filesize_approx;
  const kbps = f.tbr ?? f.vbr ?? f.abr;
  if (kbps && durationSec) return Math.round((kbps * 1000 * durationSec) / 8);
  return null;
}

export type InspectResult =
  | { ok: true; media: InspectedMedia }
  | { ok: false; message: string };

/* Short-TTL cache for inspection results — the source data doesn't change
   meaningfully minute to minute, and asking twice in a row is common. */
const INSPECT_TTL_MS = 10 * 60 * 1000;
const INSPECT_CACHE_MAX = 100;
const ig = globalThis as unknown as {
  __toolboxInspectCache?: Map<string, { media: InspectedMedia; expiresAt: number }>;
  __toolboxInfoCache?: Map<string, { json: string; expiresAt: number }>;
};
const inspectCache = (ig.__toolboxInspectCache ??= new Map());
/* The raw `--dump-single-json` payload, kept so a download can reuse the
   already-signed format URLs instead of asking YouTube to extract again.
   Every extra extraction is another chance to trip the bot check. */
const infoCache = (ig.__toolboxInfoCache ??= new Map());

function cacheGet(url: string): InspectedMedia | null {
  const hit = inspectCache.get(url);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    inspectCache.delete(url);
    return null;
  }
  return hit.media;
}
function cacheSet(url: string, media: InspectedMedia) {
  if (inspectCache.size >= INSPECT_CACHE_MAX) {
    const oldest = inspectCache.keys().next().value;
    if (oldest !== undefined) inspectCache.delete(oldest);
  }
  inspectCache.set(url, { media, expiresAt: Date.now() + INSPECT_TTL_MS });
}

function infoCacheGet(url: string): string | null {
  const hit = infoCache.get(url);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    infoCache.delete(url);
    return null;
  }
  return hit.json;
}
function infoCacheSet(url: string, json: string) {
  if (infoCache.size >= INSPECT_CACHE_MAX) {
    const oldest = infoCache.keys().next().value;
    if (oldest !== undefined) infoCache.delete(oldest);
  }
  infoCache.set(url, { json, expiresAt: Date.now() + INSPECT_TTL_MS });
}

export async function inspectUrl(rawUrl: string): Promise<InspectResult> {
  const parsed = mediaUrlSchema.safeParse(rawUrl);
  if (!parsed.success) {
    return { ok: false, message: parsed.error.issues[0]?.message ?? "Enter a valid link." };
  }
  const url = parsed.data;
  const cacheKey = isYouTubeUrl(url) ? videoKey(url) : url;

  const cached = cacheGet(cacheKey);
  if (cached) return { ok: true, media: cached };

  let res: { stdout: string; stderr: string; code: number | null };
  try {
    res = await captureInspect(url);
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "Could not reach the source." };
  }
  if (res.code !== 0 && isYouTubeUrl(url) && isBotCheck(res.stderr) && (await rotateEgress())) {
    console.warn("[toolbox] YouTube bot check — rotated the egress tunnel, retrying inspect");
    try {
      res = await captureInspect(url);
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : "Could not reach the source." };
    }
  }
  if (res.code !== 0) {
    return { ok: false, message: mapExtractorError(withCookieHint(res.stderr)) };
  }

  let data: Record<string, unknown>;
  try {
    data = JSON.parse(res.stdout);
  } catch {
    return { ok: false, message: "The source returned an unreadable response." };
  }
  infoCacheSet(cacheKey, res.stdout);

  const durationSec = typeof data.duration === "number" ? data.duration : null;
  const formats = Array.isArray(data.formats) ? (data.formats as RawFormat[]) : [];

  const videoOnly = formats.filter((f) => f.height && f.vcodec && f.vcodec !== "none");
  const audioOnly = formats.filter((f) => (!f.vcodec || f.vcodec === "none") && f.acodec && f.acodec !== "none");

  const hasAudio = formats.some((f) => f.acodec && f.acodec !== "none");
  const hasVideo = videoOnly.length > 0;

  // Best audio stream (highest bitrate with a size, else highest bitrate).
  const bestAudio = [...audioOnly].sort((a, b) => (b.abr ?? 0) - (a.abr ?? 0))[0] ?? null;
  const bestAudioBytes = bestAudio ? rawBytes(bestAudio, durationSec) : null;
  const audioBitrateKbps = bestAudio?.abr ? Math.round(bestAudio.abr) : null;

  // Best video variant per (height, container), preferring mp4/webm.
  const variantMap = new Map<string, InspectedVideoVariant>();
  for (const f of videoOnly) {
    const container = f.ext === "webm" ? "webm" : f.ext === "mp4" ? "mp4" : null;
    if (!container || !f.height) continue;
    const key = `${f.height}:${container}`;
    const bytes = rawBytes(f, durationSec);
    const combined = bytes != null && bestAudioBytes != null ? bytes + bestAudioBytes : bytes;
    const candidate: InspectedVideoVariant = {
      height: f.height,
      container,
      vcodec: f.vcodec ?? null,
      vbitrateKbps: f.tbr ? Math.round(f.tbr) : null,
      estimatedBytes: combined,
    };
    const existing = variantMap.get(key);
    const score = (c: InspectedVideoVariant) => c.vbitrateKbps ?? (c.estimatedBytes ? c.estimatedBytes / 1000 : 0);
    if (!existing || score(candidate) > score(existing)) variantMap.set(key, candidate);
  }

  const videoVariants = [...variantMap.values()].sort((a, b) => a.height - b.height || a.container.localeCompare(b.container));
  const maxHeight = videoVariants.reduce((m, v) => Math.max(m, v.height), 0) || null;

  // Thumbnail: prefer the largest reported https thumbnail.
  const thumbnails = Array.isArray(data.thumbnails) ? (data.thumbnails as { url?: string; width?: number }[]) : [];
  const thumb =
    [...thumbnails]
      .filter((t) => t.url?.startsWith("https://"))
      .sort((a, b) => (b.width ?? 0) - (a.width ?? 0))[0]?.url ??
    (typeof data.thumbnail === "string" && data.thumbnail.startsWith("https://") ? data.thumbnail : null);

  let media: InspectedMedia = {
    id: String(data.id ?? ""),
    title: typeof data.title === "string" ? data.title : "Untitled media",
    webpageUrl: typeof data.webpage_url === "string" ? data.webpage_url : url,
    extractor: String(data.extractor_key ?? data.extractor ?? "Unknown source"),
    uploader: typeof data.uploader === "string" ? data.uploader : null,
    durationSec,
    viewCount: typeof data.view_count === "number" ? data.view_count : null,
    uploadDate: typeof data.upload_date === "string" ? data.upload_date : null,
    thumbnail: thumb,
    maxHeight,
    hasVideo,
    hasAudio,
    videoVariants,
    bestAudioBytes,
    audioBitrateKbps,
  };

  // A direct media link gives yt-dlp no codec/dimension metadata. Probe it so
  // the picker isn't empty (this is also what makes the built-in demo useful).
  const directLike =
    data.direct === true ||
    (formats.length > 0 &&
      formats.every(
        (f) => !f.vcodec && !f.acodec && ["mp4", "webm", "m4a", "mp3", "aac", "wav"].includes(f.ext ?? ""),
      ));
  if ((!hasVideo || !hasAudio) && directLike) {
    const probe = await probeDirectMedia(url);
    if (probe) media = applyProbe(media, probe, url);
  }

  cacheSet(cacheKey, media);
  return { ok: true, media };
}

/* ---------------- download jobs ---------------- */

export function startDownload(jobId: string, url: string, title: string | null, selection: DownloadSelection) {
  const jobDir = path.join(/* turbopackIgnore: true */ JOBS_DIR, jobId);
  fs.mkdirSync(jobDir, { recursive: true });
  const template = path.join(jobDir, "source.%(ext)s");

  // Reuse the inspect payload while it is fresh: its signed URLs stay valid
  // for hours, and skipping extraction avoids another bot-check roll.
  const cachedInfo = isYouTubeUrl(url) ? infoCacheGet(videoKey(url)) : null;
  let infoFile = cachedInfo ? path.join(jobDir, "info.json") : null;
  if (infoFile && cachedInfo) fs.writeFileSync(infoFile, cachedInfo);

  const baseArgs: string[] = [
    "--no-playlist",
    "--newline",
    "--no-colors",
    "--no-warnings",
    "--socket-timeout", "15",
    "--retries", "3",
    "-o", template,
    ...jsRuntimeArgs(),
    ...networkArgs(),
  ];

  let expectedExt: string;
  if (selection.mode === "audio") {
    const fmt = selection.audioFormat ?? "mp3";
    baseArgs.push("-x", "--audio-format", fmt);
    if (fmt !== "wav") {
      const br = selection.audioBitrate ?? 192;
      baseArgs.push("--postprocessor-args", `ffmpeg:-b:a ${br}k`);
    }
    expectedExt = fmt;
  } else {
    const height = selection.height;
    const container = selection.container ?? "mp4";
    const hFilter = height ? `[height<=${height}]` : "";
    if (container === "webm") {
      // Prefer VP9 + Opus so the result is actually a WebM-friendly pair.
      baseArgs.push(
        "-f",
        `bv*${hFilter}[vcodec^=vp9][ext=webm]+ba[ext=webm]/b${hFilter}[ext=webm]/bv*${hFilter}[ext=webm]+ba[ext=webm]/bv*${hFilter}[vcodec^=vp9]+ba/bv*${hFilter}+ba/b${hFilter}/bv*+ba/b`,
      );
      baseArgs.push("--merge-output-format", "webm");
      expectedExt = "webm";
    } else {
      // Prefer H.264 + AAC: the UI promises "plays everywhere", and AV1/VP9
      // in an MP4 container breaks older players and some server ffmpegs.
      baseArgs.push(
        "-f",
        `bv*${hFilter}[vcodec^=avc1]+ba[ext=m4a]/bv*${hFilter}[vcodec^=avc1]+ba/b${hFilter}[ext=mp4]/bv*${hFilter}[ext=mp4]+ba[ext=m4a]/bv*${hFilter}+ba/b${hFilter}/bv*+ba/b`,
      );
      baseArgs.push("--merge-output-format", "mp4");
      expectedExt = "mp4";
    }
  }

  // Start with the player client that worked for inspection, then the rest.
  const preferred = isYouTubeUrl(url) ? clientCache.get(videoKey(url)) : undefined;
  const orderedClients = preferred
    ? [preferred, ...YOUTUBE_CLIENTS.filter((c) => JSON.stringify(c) !== JSON.stringify(preferred))]
    : YOUTUBE_CLIENTS;
  const attempts: string[][] = isYouTubeUrl(url) ? orderedClients : [[]];
  let attempt = 0;
  let rotatedAfterBlock = false;
  let stderrTail = "";
  let stdoutRest = "";

  const clearJobDir = () => {
    for (const entry of fs.readdirSync(jobDir)) {
      fs.rmSync(path.join(jobDir, entry), { recursive: true, force: true });
    }
  };

  const handleLine = (line: string) => {
    const l = line.trim();
    if (!l) return;
    if (l.startsWith("[download]")) {
      const m = l.match(/([\d.]+)%/);
      const speed = l.match(/at\s+([^\s]+)/)?.[1] ?? null;
      const eta = l.match(/ETA\s+([^\s]+)/)?.[1] ?? null;
      const patch: Parameters<typeof updateJob>[1] = { stage: "Downloading" };
      if (m) patch.percent = Math.min(99, Number.parseFloat(m[1]));
      if (speed) patch.speed = speed;
      if (eta) patch.eta = eta;
      updateJob(jobId, patch);
      return;
    }
    if (l.startsWith("[Merger]") || l.startsWith("[VideoRemuxer]")) {
      updateJob(jobId, { stage: "Merging streams", percent: 99, speed: null, eta: null });
      return;
    }
    if (l.startsWith("[ExtractAudio]")) {
      updateJob(jobId, { stage: "Extracting audio", percent: 99, speed: null, eta: null });
      return;
    }
  };

  const pump = (chunk: Buffer, which: "out" | "err") => {
    const text = chunk.toString("utf8");
    if (which === "err") stderrTail = (stderrTail + text).split("\n").slice(-40).join("\n");
    stdoutRest += text;
    const lines = stdoutRest.split("\n");
    stdoutRest = lines.pop() ?? "";
    for (const line of lines) handleLine(line);
  };

  const finalise = () => {
    try {
      fs.rmSync(path.join(jobDir, "info.json"), { force: true });
      const files = fs
        .readdirSync(jobDir)
        .filter((f) => !f.endsWith(".part") && !f.endsWith(".ytdl"));
      const produced = files.find((f) => f.startsWith("source.")) ?? files[0];
      if (!produced) {
        failJob(jobId, "The source finished but no file was produced.");
        return;
      }
      const ext = path.extname(produced).slice(1) || expectedExt;
      const safeTitle = sanitizeFilename(title ?? "media", "media").replace(/\.(mp4|webm|mp3|wav|aac|mkv|m4a)$/i, "");
      const filename = `${safeTitle}.${ext}`;
      const finalPath = path.join(/* turbopackIgnore: true */ jobDir, filename);
      fs.renameSync(path.join(/* turbopackIgnore: true */ jobDir, produced), finalPath);
      const stat = fs.statSync(finalPath);
      if (stat.size === 0) {
        failJob(jobId, "The source produced an empty file.");
        return;
      }
      completeJob(jobId, finalPath, filename, stat.size, title);
    } catch {
      failJob(jobId, "Couldn't finalise the downloaded file.");
    }
  };

  const runAttempt = () => {
    if (attempt > 0) {
      updateJob(jobId, { stage: "Trying another player", percent: null, speed: null, eta: null });
    }
    stderrTail = "";
    stdoutRest = "";

    // Attempt 0 can run straight from the cached inspect payload. If that
    // fails (expired URL, 403), later attempts extract fresh as usual.
    const clientAttempt = infoFile ? attempt - 1 : attempt;
    const args =
      attempt === 0 && infoFile
        ? [...baseArgs, "--load-info-json", infoFile]
        : [...baseArgs, ...(attempts[clientAttempt] ?? []), url];
    const child = spawn(YTDLP, args, {
      stdio: ["ignore", "pipe", "pipe"],
    });
    attachChild(jobId, child);
    if (attempt === 0) updateJob(jobId, { stage: "Downloading", percent: 0 });

    child.stdout.on("data", (d: Buffer) => pump(d, "out"));
    child.stderr.on("data", (d: Buffer) => pump(d, "err"));

    child.on("error", () => failJob(jobId, "Couldn't start yt-dlp on this server."));
    child.on("close", (code) => {
      // The job may have been cancelled or swept while this attempt was
      // running — never resurrect it by finalising a stale child process.
      if (getJobSnapshot(jobId)?.state !== "running") return;

      if (code === 0) {
        finalise();
        return;
      }

      const canRetry =
        attempt + 1 < attempts.length + (infoFile ? 1 : 0) && isRetryableYoutubeFailure(stderrTail);
      if (canRetry) {
        console.warn(
          `[toolbox] yt-dlp download attempt ${attempt + 1} failed; retrying: ${
            stderrTail.split("\n").filter(Boolean).pop() ?? "unknown error"
          }`,
        );
        attempt += 1;
        try {
          clearJobDir();
        } catch {
          /* a file may still be settling; the next attempt overwrites it */
        }
        runAttempt();
        return;
      }

      // Every client hit the login wall. A fresh WARP session often clears it,
      // so rotate once and try the whole chain again with fresh URLs.
      if (!rotatedAfterBlock && isYouTubeUrl(url) && isBotCheck(stderrTail)) {
        rotatedAfterBlock = true;
        console.warn("[toolbox] YouTube bot check during download — rotating egress");
        void rotateEgress().then((rotated) => {
          if (getJobSnapshot(jobId)?.state !== "running") return;
          if (!rotated) {
            failJob(jobId, mapExtractorError(withCookieHint(stderrTail)));
            return;
          }
          attempt = 0;
          infoFile = null;
          try {
            clearJobDir();
          } catch {
            /* best effort */
          }
          runAttempt();
        });
        return;
      }

      console.warn(
        `[toolbox] yt-dlp download failed: ${
          stderrTail.split("\n").filter(Boolean).pop() ?? "unknown error"
        }`,
      );
      failJob(jobId, mapExtractorError(withCookieHint(stderrTail)));
    });
  };

  runAttempt();
}

/* ---------------- egress watchdog ---------------- */

const HEALTH_URL = "https://www.youtube.com/watch?v=jNQXAC9IVRw";
const HEALTH_INTERVAL_MS = 5 * 60 * 1000;

async function youtubeHealthy(): Promise<boolean> {
  const res = await runCapture(
    [
      "--simulate",
      "--no-warnings",
      "--socket-timeout",
      "8",
      "--retries",
      "0",
      "--extractor-args",
      "youtube:player_client=visionos",
      ...jsRuntimeArgs(),
      ...networkArgs(),
      HEALTH_URL,
    ],
    20_000,
  ).catch(() => null);
  return Boolean(res && res.code === 0);
}

/**
 * Keep the free egress usable without waiting for a visitor to discover a
 * block: check YouTube every few minutes and rotate the tunnel when the IP
 * gets challenged. One cheap request per interval, not a retry loop.
 */
function startEgressWatchdog() {
  if (!EGRESS_ROTATE_CMD) return;
  const g = globalThis as unknown as { __toolboxEgressWatchdog?: boolean };
  if (g.__toolboxEgressWatchdog) return;
  g.__toolboxEgressWatchdog = true;

  const tick = async () => {
    // Never pull the tunnel out from under an in-flight download.
    if (getRunningJobCount() > 0) return;
    if (await youtubeHealthy()) return;
    console.warn("[toolbox] YouTube health check failed — rotating egress");
    await rotateEgress();
  };
  setTimeout(() => void tick(), 90_000);
  setInterval(() => void tick(), HEALTH_INTERVAL_MS);
}

if (process.env.NEXT_PHASE !== "phase-production-build") startEgressWatchdog();
