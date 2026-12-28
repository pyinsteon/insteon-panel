import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@ha/layouts/hass-tabs-subpage", () => ({}));
vi.mock("@ha/components/ha-button", () => ({}));
vi.mock("@ha/components/ha-fab", () => ({}));
vi.mock("@ha/components/ha-svg-icon", () => ({}));
vi.mock("@ha/resources/styles", () => ({ haStyle: [] }));
vi.mock("@ha/dialogs/generic/show-dialog-box", () => ({ showAlertDialog: vi.fn() }));
vi.mock("../src/insteon-router", () => ({ insteonMainTabs: [] }));
vi.mock("../src/insteon-utils-card", () => ({}));
vi.mock("../src/config/show-dialog-config-modem", () => ({ showConfigModemDialog: vi.fn() }));

import "../src/insteon-utils-panel";
import en from "../src/localize/languages/en.json";

const allTexts = (node: object, path = ""): [string, string][] =>
  Object.entries(node).flatMap(([key, value]) =>
    typeof value === "string"
      ? [[path + key, value] as [string, string]]
      : allTexts(value, `${path}${key}.`),
  );

describe("panel texts", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("names each utilities card after the page that it opens", async () => {
    const el = document.createElement("insteon-utils-panel") as any;
    el.hass = {
      localize: (key: string) => key,
      callWS: vi.fn(async () => ({ modem_config: {}, override_config: [] })),
      connection: { subscribeMessage: vi.fn(async () => async () => {}) },
    };
    el.insteon = { localize: (key: string) => key };
    document.body.appendChild(el);
    await el.updateComplete;
    const titles = Object.fromEntries(
      Array.from<any>(el.shadowRoot.querySelectorAll("insteon-utils-card"))
        .filter((card) => card.action_url)
        .map((card) => [card.action_url, card.title]),
    );
    expect(titles).toEqual({
      "/insteon/device_overrides": "utils.config_device_overrides.caption",
      "/insteon/unknown_devices": "utils.unknown_devices.caption",
      "/insteon/broken_links": "utils.broken_links.caption",
      "/insteon/modem_links": "utils.modem_links.caption",
      "/insteon/device_scenes": "utils.device_scenes.caption",
    });
  });

  it("closes every bracket in the property descriptions", () => {
    const unbalanced = allTexts(en.properties.descriptions).filter(
      ([, text]) => text.split("(").length !== text.split(")").length,
    );
    expect(unbalanced).toEqual([]);
  });
});
