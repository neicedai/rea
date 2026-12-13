import { inspectAllowedPage } from "../../support/browser/pageCapture.js";
import { expect, it } from "vitest";

import { CdpBrowserProvider } from "../../../src/browser/CdpBrowserProvider.js";

import { startFakeCdpBrowser } from "../../fixtures/fakeCdpBrowser.js";
import { trackBrowser } from "./cdpBrowserProvider.support.js";

it("reports malformed child frame entries through the CDP boundary", async () => {
  const browser = await startFakeCdpBrowser({
    commandResult: (command, origin) =>
      command.method === "Page.getFrameTree"
        ? {
            frameTree: {
              frame: { id: "main", url: `${origin}/` },
              childFrames: [
                null,
                { frame: { id: "child", url: `${origin}/child` } },
              ],
            },
          }
        : undefined,
  });
  trackBrowser(browser);

  const result = await inspectAllowedPage(new CdpBrowserProvider(), browser);

  if (!result.ok) throw result.error;
  expect(result.value.frames.map(({ frame_id }) => frame_id)).toEqual([
    "main",
    "child",
  ]);
  expect(result.value.completeness.unavailable_sections).toContain("frames");
});

it("marks a missing resource frame tree incomplete through CDP", async () => {
  const browser = await startFakeCdpBrowser({
    commandResult: (command) =>
      command.method === "Page.getResourceTree" ? {} : undefined,
  });
  trackBrowser(browser);

  const result = await inspectAllowedPage(new CdpBrowserProvider(), browser);

  if (!result.ok) throw result.error;
  expect(result.value.resources).toEqual([]);
  expect(result.value.completeness.unavailable_sections).toContain("resources");
});
