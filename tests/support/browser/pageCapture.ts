import type { CdpBrowserProvider } from "../../../src/browser/CdpBrowserProvider.js";
import {
  inspectWebPageInputSchema,
  type InspectWebPageInput,
} from "../../../src/domain/browserObservation.js";
import type { FakeCdpBrowser } from "../../fixtures/fakeCdpBrowser.js";

type PageSelection = Pick<
  InspectWebPageInput,
  "cdp_endpoint" | "allowed_origins" | "target_id" | "observation_ms"
>;

/** Select the fake's approved page; capture permissions stay explicit at each caller. */
export const allowedPageSelection = (
  browser: FakeCdpBrowser,
): PageSelection => ({
  cdp_endpoint: browser.endpoint,
  allowed_origins: [browser.allowedOrigin],
  target_id: "allowed-page",
  observation_ms: 0,
});

export const inspectAllowedPage = (
  provider: CdpBrowserProvider,
  browser: FakeCdpBrowser,
  selection: Partial<Omit<InspectWebPageInput, keyof PageSelection>> = {},
) =>
  provider.inspectPage(
    inspectWebPageInputSchema.parse({
      ...allowedPageSelection(browser),
      ...selection,
    }),
  );
