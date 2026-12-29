import { describe, expect, it, vi } from "vitest";

vi.mock("@ha/components/ha-dialog", () => ({
  createCloseHeading: (_hass: unknown, title: string) => title,
}));
vi.mock("@ha/components/ha-form/ha-form", () => ({}));
vi.mock("@ha/components/ha-button", () => ({}));
vi.mock("@ha/components/ha-alert", () => ({}));
vi.mock("@ha/components/ha-spinner", () => ({}));
vi.mock("@ha/resources/styles", () => ({ haStyleDialog: [] }));

import "../src/config/dialog-add-device-override";
import "../src/config/dialog-config-modem";
import { localize } from "../src/localize/localize";

describe("config dialogs", () => {
  it.each(["dialog-add-device-override", "dialog-config-modem"])(
    "%s shows a failed request as an error",
    async (tag) => {
      const el = document.createElement(tag) as any;
      document.body.appendChild(el);
      await el.showDialog({
        hass: { localize: (key: string) => key, callWS: vi.fn().mockRejectedValue(new Error()) },
        insteon: { localize: (key: string) => localize("en", key) },
        title: "Title",
        schema: [],
        data: {},
      });
      el._formData = { address: "11.11.11", cat: "0x01", subcat: "0x20" };
      await el._submit();
      await el.updateComplete;
      const alert = el.shadowRoot!.querySelector("ha-alert")!;
      expect(alert.textContent).toBe(localize("en", "common.error.connect_error"));
      expect(alert.getAttribute("alert-type")).toBe("error");
    },
  );
});
