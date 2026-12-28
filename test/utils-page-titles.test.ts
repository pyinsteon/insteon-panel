import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@ha/components/data-table/ha-data-table", () => ({}));
// Widgets that don't run in jsdom
vi.mock("@ha/components/ha-button", () => ({}));
vi.mock("@ha/components/ha-button-menu", () => ({}));
vi.mock("@ha/components/ha-dialog", () => ({}));
vi.mock("@ha/components/ha-fab", () => ({}));
vi.mock("@ha/components/ha-icon-overflow-menu", () => ({}));
vi.mock("@ha/components/ha-spinner", () => ({}));
vi.mock("@ha/components/search-input-outlined", () => ({}));
vi.mock("@ha/dialogs/generic/show-dialog-box", () => ({}));
vi.mock("@ha/common/navigate", () => ({ navigate: vi.fn() }));
vi.mock("@ha/data/device_registry", () => ({
  fetchDeviceRegistry: vi.fn(async () => []),
  subscribeDeviceRegistry: vi.fn(() => () => {}),
}));

import haEn from "../homeassistant-frontend/src/translations/en.json";
import "../src/config/broken-links-panel";
import "../src/config/device-overrides-panel";
import "../src/config/device-scenes-panel";
import "../src/config/modem-links-panel";
import "../src/config/unknown-devices-panel";
import en from "../src/localize/languages/en.json";
import { localize } from "../src/localize/localize";

// Like Home Assistant, which only knows its own texts and returns "" for others
const haLocalize = (key: string): string => {
  const text = key.split(".").reduce((node: any, part) => node?.[part], haEn);
  return typeof text === "string" ? text.replace(/ ?\{\w+\}/g, "") : "";
};

const pages = {
  "broken-links-panel": en.utils.broken_links.caption,
  "device-overrides-panel": en.utils.config_device_overrides.caption,
  "device-scenes-panel": en.utils.device_scenes.caption,
  "modem-links-panel": en.utils.modem_links.caption,
  "unknown-devices-panel": en.utils.unknown_devices.caption,
};

describe("utilities pages", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}

        unobserve() {}

        disconnect() {}
      },
    );
  });

  for (const [tag, title] of Object.entries(pages)) {
    it(`shows the title and the table texts of ${tag}`, async () => {
      const el = document.createElement(tag) as any;
      Object.assign(el, {
        hass: {
          localize: haLocalize,
          language: "en",
          config: { components: [] },
          userData: {},
          areas: {},
          devices: {},
          translationMetadata: { translations: {} },
          callWS: vi.fn(async () => []),
          connection: { subscribeMessage: vi.fn(async () => async () => {}) },
        },
        insteon: {
          localize: (key: string) => localize("en", key),
          config_entry: { entry_id: "entry-1" },
        },
        route: { prefix: "/insteon", path: "" },
      });
      document.body.appendChild(el);
      await el.updateComplete;
      const table = el.shadowRoot.querySelector("hass-tabs-subpage-data-table");
      await table.updateComplete;
      const page = table.shadowRoot.querySelector("hass-tabs-subpage");
      await page.updateComplete;

      expect(page.shadowRoot.querySelector(".main-title").textContent.trim()).toBe(title);
      const chips = Array.from<any>(table.shadowRoot.querySelectorAll("ha-assist-chip"));
      expect(chips.map((chip) => chip.label.trim())).toContain("Sort by");
    });
  }
});
