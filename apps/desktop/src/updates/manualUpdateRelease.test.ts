import { assert, describe, it } from "@effect/vitest";

import {
  safeManualUpdateAssetUrl,
  selectManualUpdateRelease,
  type ManualUpdateGithubRelease,
} from "./manualUpdateRelease.ts";

function release(input: {
  readonly tag: string;
  readonly draft?: boolean;
  readonly prerelease?: boolean;
  readonly assets?: ReadonlyArray<{ name: string; url?: string; size?: number }>;
}): ManualUpdateGithubRelease {
  return {
    tag_name: input.tag,
    body: `### Fixed\n- Changes in ${input.tag}`,
    draft: input.draft ?? false,
    prerelease: input.prerelease ?? input.tag.includes("-"),
    assets: (input.assets ?? [{ name: "Erebus-1.2.4-arm64.dmg" }]).map((asset) => ({
      name: asset.name,
      browser_download_url:
        asset.url ??
        `https://github.com/Vyntra-Research/Erebus/releases/download/${input.tag}/${asset.name}`,
      size: asset.size ?? 1024,
    })),
  };
}

describe("selectManualUpdateRelease", () => {
  it("selects the newest release allowed on the beta channel", () => {
    const selected = selectManualUpdateRelease({
      releases: [
        release({ tag: "v1.2.3", assets: [{ name: "Erebus-1.2.3-arm64.dmg" }] }),
        release({ tag: "v1.2.4", assets: [{ name: "Erebus-1.2.4-arm64.dmg" }] }),
        release({ tag: "v1.2.4-nightly.20261212.1" }),
      ],
      channel: "beta",
      currentVersion: "1.2.3",
      arch: "arm64",
    });
    assert.equal(selected?.version, "1.2.4");
    assert.equal(selected?.assetName, "Erebus-1.2.4-arm64.dmg");
  });

  it("ignores drafts, older releases, and the running version", () => {
    const selected = selectManualUpdateRelease({
      releases: [
        release({ tag: "v1.2.5", draft: true }),
        release({ tag: "v1.2.3" }),
        release({ tag: "v1.2.4" }),
      ],
      channel: "latest",
      currentVersion: "1.2.4",
      arch: "arm64",
    });
    assert.isNull(selected);
  });

  it("ignores prereleases on the stable channel", () => {
    const selected = selectManualUpdateRelease({
      releases: [release({ tag: "v1.2.4-beta.1" }), release({ tag: "v1.2.3-beta.2" })],
      channel: "latest",
      currentVersion: "1.2.3",
      arch: "arm64",
    });
    assert.isNull(selected);
  });

  it("prefers the disk image and the matching architecture", () => {
    const selected = selectManualUpdateRelease({
      releases: [
        release({
          tag: "v1.2.4",
          assets: [
            { name: "Erebus-1.2.4-arm64.zip" },
            { name: "Erebus-1.2.4-x64.dmg" },
            { name: "Erebus-1.2.4-arm64.dmg" },
          ],
        }),
      ],
      channel: "beta",
      currentVersion: "1.2.3",
      arch: "arm64",
    });
    assert.equal(selected?.assetName, "Erebus-1.2.4-arm64.dmg");
  });

  it("falls back to a usable asset when the architecture suffix does not match", () => {
    const selected = selectManualUpdateRelease({
      releases: [
        release({
          tag: "v1.2.4",
          assets: [{ name: "Erebus-1.2.4-universal.dmg" }],
        }),
      ],
      channel: "beta",
      currentVersion: "1.2.3",
      arch: "arm64",
    });
    assert.equal(selected?.assetName, "Erebus-1.2.4-universal.dmg");
  });

  it("rejects asset URLs outside GitHub HTTPS", () => {
    assert.isNull(safeManualUpdateAssetUrl("http://github.com/a.dmg"));
    assert.isNull(safeManualUpdateAssetUrl("https://evil.example/a.dmg"));
    assert.equal(
      safeManualUpdateAssetUrl("https://github.com/o/r/releases/download/v1/a.dmg"),
      "https://github.com/o/r/releases/download/v1/a.dmg",
    );

    const selected = selectManualUpdateRelease({
      releases: [
        release({
          tag: "v1.2.4",
          assets: [{ name: "Erebus-1.2.4-arm64.dmg", url: "https://evil.example/a.dmg" }],
        }),
      ],
      channel: "beta",
      currentVersion: "1.2.3",
      arch: "arm64",
    });
    assert.isNull(selected);
  });
});
