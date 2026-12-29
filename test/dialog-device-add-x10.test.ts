import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@ha/components/ha-dialog", () => ({
  createCloseHeading: (_hass: unknown, title: string) => title,
}));
vi.mock("@ha/components/ha-form/ha-form", () => ({}));
vi.mock("@ha/components/ha-button", () => ({}));
vi.mock("@ha/components/ha-alert", () => ({}));
vi.mock("@ha/resources/styles", () => ({ haStyleDialog: [] }));

import { X10DeviceSchema } from "../src/data/config";
import { localize } from "../src/localize/localize";
import "../src/device/dialog-device-add-x10";

const settle = async (el: any) => {
  for (let i = 0; i < 4; i += 1) {
    await el.updateComplete;
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }
};

const open = async (callWS: (msg: any) => Promise<unknown>) => {
  const el = document.createElement("dialog-device-add-x10") as any;
  document.body.appendChild(el);
  const callback = vi.fn(async () => {});
  await el.showDialog({
    hass: { localize: (key: string) => key, callWS },
    insteon: {
      localize: (key: string, replace?: Record<string, unknown>) => localize("en", key, replace),
    },
    title: "Add X10 device",
    callback,
  });
  await settle(el);
  return { el, callback };
};

const submitWith = async (el: any, value: Record<string, unknown>) => {
  el.shadowRoot!.querySelector("ha-form")!.dispatchEvent(
    new CustomEvent("value-changed", { detail: { value } }),
  );
  await settle(el);
  const buttons = el.shadowRoot!.querySelectorAll("ha-button");
  buttons[buttons.length - 1].dispatchEvent(new MouseEvent("click", { bubbles: true }));
  await settle(el);
};

const errorText = (el: any) =>
  el.shadowRoot!.querySelector('ha-alert[alert-type="error"]')?.textContent;

// The values as ha-form returns them: every select gives text.
const lamp = { housecode: "c", unitcode: "5", platform: "light" };

describe("dialog-device-add-x10", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it.each([
    ["light", 22],
    ["switch", 0],
    ["binary_sensor", 0],
  ])("sends the unit code of a %s as a number", async (platform, dim_steps) => {
    const callWS = vi.fn(async () => undefined);
    const { el, callback } = await open(callWS);
    await submitWith(el, { ...lamp, platform });
    expect(callWS).toHaveBeenCalledExactlyOnceWith({
      type: "insteon/device/add_x10",
      x10_device: { housecode: "c", unitcode: 5, platform, dim_steps },
    });
    expect(callback).toHaveBeenCalledOnce();
    expect(el.shadowRoot!.querySelector("ha-dialog")).toBeNull();
  });

  it("names a duplicate only when Home Assistant reports one", async () => {
    const callWS = vi
      .fn()
      .mockRejectedValueOnce({ code: "invalid_format", message: "value must be one of [1, 2]" })
      .mockRejectedValueOnce({ code: "duplicate", message: "Duplicate X10 device" });
    const { el, callback } = await open(callWS);
    await submitWith(el, lamp);
    expect(errorText(el)).toBe(
      "The X10 device could not be added. Please check your entries and try again.",
    );
    await submitWith(el, lamp);
    expect(errorText(el)).toBe(
      "Duplicate device: A device exists with the same Housecode and Unitcode",
    );
    expect(callback).not.toHaveBeenCalled();
    expect(el.shadowRoot!.querySelector("ha-dialog")).not.toBeNull();
  });

  it("forgets the error of a second click on OK when it opens again", async () => {
    const callWS = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce({ code: "duplicate", message: "Duplicate X10 device" });
    const { el } = await open(callWS);
    el._formData = lamp;
    const buttons = el.shadowRoot!.querySelectorAll("ha-button");
    buttons[buttons.length - 1].click();
    buttons[buttons.length - 1].click();
    await settle(el);
    expect(callWS).toHaveBeenCalledTimes(2);
    await el.showDialog({ hass: el.hass, insteon: el.insteon, title: "", callback: vi.fn() });
    await settle(el);
    expect(el.shadowRoot!.querySelector("ha-dialog")).not.toBeNull();
    expect(errorText(el)).toBeUndefined();
  });

  it.each([
    [1.5, 1],
    [22.9, 22],
    [0.5, 22],
    [undefined, 22],
    [255, 255],
  ])("sends %s dimmer steps as the whole number %i", async (typed, dim_steps) => {
    const callWS = vi.fn(async () => undefined);
    const { el } = await open(callWS);
    await submitWith(el, { ...lamp, dim_steps: typed });
    expect(callWS).toHaveBeenCalledExactlyOnceWith({
      type: "insteon/device/add_x10",
      x10_device: { housecode: "c", unitcode: 5, platform: "light", dim_steps },
    });
  });

  it("offers only the dimmer steps that a light can have", () => {
    const steps = X10DeviceSchema("light").find((field) => field.name === "dim_steps");
    expect(steps).toMatchObject({
      selector: { number: { min: 1, max: 255 } },
      default: 22,
    });
  });
});
