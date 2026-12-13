import type { DesktopRuntimeArch, DesktopUpdateChannel } from "@t3tools/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/unstable/http";

import {
  compareDesktopVersions,
  isDesktopVersionAllowedOnChannel,
  stripReleaseTagPrefix,
} from "./updateChannels.ts";

const GITHUB_API_BASE = "https://api.github.com";
const GITHUB_REQUEST_TIMEOUT_MS = 10_000;

export interface ManualUpdateGithubAsset {
  readonly name: string;
  readonly browser_download_url: string;
  readonly size: number;
}

const GithubReleaseSchema = Schema.Struct({
  tag_name: Schema.String,
  body: Schema.NullOr(Schema.String),
  draft: Schema.Boolean,
  prerelease: Schema.Boolean,
  assets: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      browser_download_url: Schema.String,
      size: Schema.Number,
    }),
  ),
});
export type ManualUpdateGithubRelease = typeof GithubReleaseSchema.Type;
const GithubReleasesSchema = Schema.Array(GithubReleaseSchema);
const decodeGithubReleases = Schema.decodeUnknownEffect(GithubReleasesSchema);

export interface ManualUpdateRelease {
  readonly version: string;
  readonly tag: string;
  readonly notes: string | null;
  readonly assetName: string;
  readonly assetUrl: string;
  readonly assetSize: number | null;
}

export class ManualUpdateReleaseError extends Schema.TaggedErrorClass<ManualUpdateReleaseError>()(
  "ManualUpdateReleaseError",
  {
    owner: Schema.String,
    repo: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to read the GitHub releases for ${this.owner}/${this.repo}.`;
  }
}

/** Only HTTPS GitHub asset URLs are accepted; the request never follows another origin. */
export function safeManualUpdateAssetUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" &&
      (url.hostname === "github.com" || url.hostname.endsWith(".githubusercontent.com"))
      ? url.href
      : null;
  } catch {
    return null;
  }
}

function selectInstallerAsset(
  assets: ReadonlyArray<ManualUpdateGithubAsset>,
  arch: DesktopRuntimeArch,
): ManualUpdateGithubAsset | null {
  const usable = assets.filter(
    (asset) =>
      safeManualUpdateAssetUrl(asset.browser_download_url) !== null &&
      (asset.name.endsWith(".dmg") || asset.name.endsWith(".zip")),
  );
  const forArch =
    arch === "other" ? usable : usable.filter((asset) => asset.name.includes(`-${arch}.`));
  const pool = forArch.length > 0 ? forArch : usable;
  // The disk image is the friendliest manual install: mount it and drag the app.
  return pool.find((asset) => asset.name.endsWith(".dmg")) ?? pool.at(0) ?? null;
}

/**
 * Picks the newest non-draft release the channel can install that is strictly
 * newer than the running build. The caller keeps the asset URL for the manual
 * download and the release body for notes.
 */
export function selectManualUpdateRelease(input: {
  readonly releases: ReadonlyArray<ManualUpdateGithubRelease>;
  readonly channel: DesktopUpdateChannel;
  readonly currentVersion: string;
  readonly arch: DesktopRuntimeArch;
}): ManualUpdateRelease | null {
  let newest: { readonly release: ManualUpdateGithubRelease; readonly version: string } | null =
    null;
  for (const release of input.releases) {
    if (release.draft) continue;
    const version = stripReleaseTagPrefix(release.tag_name).trim();
    if (version.length === 0) continue;
    if (!isDesktopVersionAllowedOnChannel(input.channel, version)) continue;
    if (compareDesktopVersions(version, input.currentVersion) <= 0) continue;
    if (newest === null || compareDesktopVersions(version, newest.version) > 0) {
      newest = { release, version };
    }
  }
  if (newest === null) return null;

  const asset = selectInstallerAsset(newest.release.assets, input.arch);
  if (asset === null) return null;
  const assetUrl = safeManualUpdateAssetUrl(asset.browser_download_url);
  if (assetUrl === null) return null;

  return {
    version: newest.version,
    tag: newest.release.tag_name,
    notes: newest.release.body,
    assetName: asset.name,
    assetUrl,
    assetSize: Number.isFinite(asset.size) && asset.size > 0 ? asset.size : null,
  };
}

/**
 * Reads the public GitHub releases without authentication. Manual mode polls
 * this less often than the updater feed so the unauthenticated rate limit is
 * never a factor.
 */
export const fetchManualUpdateRelease = Effect.fn("desktop.updates.fetchManualUpdateRelease")(
  function* (input: {
    readonly owner: string;
    readonly repo: string;
    readonly channel: DesktopUpdateChannel;
    readonly currentVersion: string;
    readonly arch: DesktopRuntimeArch;
  }) {
    const httpClient = yield* HttpClient.HttpClient;
    const makeError = (cause: unknown) =>
      new ManualUpdateReleaseError({ owner: input.owner, repo: input.repo, cause });
    const request = HttpClientRequest.get(
      `${GITHUB_API_BASE}/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/releases?per_page=30`,
    ).pipe(
      HttpClientRequest.acceptJson,
      HttpClientRequest.setHeader("accept", "application/vnd.github+json"),
      HttpClientRequest.setHeader("x-github-api-version", "2022-11-28"),
      HttpClientRequest.setHeader("user-agent", "Erebus-Desktop"),
    );

    const response = yield* httpClient
      .execute(request)
      .pipe(
        Effect.flatMap(HttpClientResponse.filterStatusOk),
        Effect.mapError(makeError),
        Effect.timeoutOption(Duration.millis(GITHUB_REQUEST_TIMEOUT_MS)),
      );
    const body = yield* Option.match(response, {
      onNone: () =>
        Effect.fail(
          makeError(
            new Error(`GitHub releases request timed out after ${GITHUB_REQUEST_TIMEOUT_MS}ms.`),
          ),
        ),
      onSome: (value) => value.json.pipe(Effect.mapError(makeError)),
    });
    const releases = yield* decodeGithubReleases(body).pipe(Effect.mapError(makeError));

    return selectManualUpdateRelease({
      releases,
      channel: input.channel,
      currentVersion: input.currentVersion,
      arch: input.arch,
    });
  },
);
