import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@ha/layouts/hass-tabs-subpage", () => ({}));
vi.mock("@ha/layouts/hass-tabs-subpage-data-table", () => ({}));
vi.mock("@ha/components/ha-alert", () => ({}));
vi.mock("@ha/components/ha-button", () => ({}));
vi.mock("@ha/components/ha-button-menu", () => ({}));
vi.mock("@ha/components/ha-card", () => ({}));
vi.mock("@ha/components/ha-expansion-panel", () => ({}));
vi.mock("@ha/components/ha-fab", () => ({}));
vi.mock("@ha/components/ha-icon-button", () => ({}));
vi.mock("@ha/components/ha-icon-next", () => ({}));
vi.mock("@ha/components/ha-icon-overflow-menu", () => ({}));
vi.mock("@ha/components/ha-list-item", () => ({}));
vi.mock("@ha/components/ha-md-list", () => ({}));
vi.mock("@ha/components/ha-md-list-item", () => ({}));
vi.mock("@ha/components/ha-spinner", () => ({}));
vi.mock("@ha/resources/styles", () => ({ haStyle: [] }));
vi.mock("@ha/common/navigate", () => ({ navigate: vi.fn() }));
vi.mock("@ha/util/file_download", () => ({ fileDownload: vi.fn() }));
vi.mock("@ha/dialogs/generic/show-dialog-box", () => ({
  showAlertDialog: vi.fn(),
  showConfirmationDialog: vi.fn(async (_el: unknown, params: { confirm?: () => void }) => {
    params.confirm?.();
    return true;
  }),
}));
vi.mock("../src/device/insteon-device-header", () => ({}));
vi.mock("../src/device/insteon-device-plate", () => ({}));
vi.mock("../src/device/delete-device", () => ({ confirmDeleteDevice: vi.fn() }));
vi.mock("../src/device/aldb/insteon-aldb-data-table", () => ({}));
vi.mock("../src/device/aldb/show-dialog-insteon-aldb-record", () => ({
  showInsteonALDBRecordDialog: vi.fn(),
}));
vi.mock("../src/device/properties/insteon-properties-data-table", () => ({}));
vi.mock("../src/device/properties/show-dialog-insteon-property", () => ({
  showInsteonPropertyDialog: vi.fn(),
}));
vi.mock("../src/device/show-dialog-insteon-wake-device", () => ({
  showInsteonWakeDeviceDialog: vi.fn(),
}));

import { showAlertDialog, showConfirmationDialog } from "@ha/dialogs/generic/show-dialog-box";
import "../src/config/modem-links-panel";
import "../src/device/aldb/insteon-device-aldb-page";
import "../src/device/insteon-device-overview-page";
import "../src/device/properties/insteon-device-properties-page";
import { showInsteonWakeDeviceDialog } from "../src/device/show-dialog-insteon-wake-device";
import { localize } from "../src/localize/localize";

const settle = async (el: any) => {
  for (let i = 0; i < 6; i += 1) {
    await el.updateComplete;
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }
};

const entry = (id: string, address: string, via: string | null) => ({
  id,
  identifiers: [["insteon", address]],
  model: id === "modem" ? "2413U (0x03, 0x15)" : null,
  via_device_id: via,
  name: id,
  name_by_user: null,
  config_entries: ["entry-1"],
});
const devices = {
  modem: entry("modem", "11.11.11", null),
  dev: entry("dev", "22.22.22", "modem"),
  other: entry("other", "33.33.33", "modem"),
};

const mount = async (tag: string, battery: boolean) => {
  const sent: string[] = [];
  const notify: Record<string, ((message: object) => void)[]> = {};
  const unsub = vi.fn(async () => {});
  const state = { aldb_status: "loaded" };
  const el = document.createElement(tag) as any;
  el.hass = {
    localize: (key: string) => key,
    userData: {},
    devices,
    callWS: vi.fn(async (msg: any) => {
      switch (msg.type) {
        case "insteon/device/get":
          return {
            name: msg.device_id,
            address: devices[msg.device_id].identifiers[0][1],
            is_battery: battery,
            buttons: { 1: "a" },
            ...state,
          };
        case "insteon/aldb/get":
          return [
            { mem_addr: 4095, in_use: true, dirty: true, target: "44.44.44", group: 1, data1: 0 },
          ];
        case "insteon/properties/get":
          return { properties: [{ name: "x", value: 1, modified: true }], schema: {} };
        case "insteon/scenes/get":
          return {};
        default:
          sent.push(`${msg.type} ${msg.device_address}`);
          return undefined;
      }
    }),
    connection: {
      sendMessagePromise: vi.fn(async () => Object.values(devices)),
      subscribeMessage: vi.fn(async (callback: any, msg: any) => {
        (notify[msg.device_address] ??= []).push(callback);
        return unsub;
      }),
    },
  };
  el.insteon = {
    config_entry: { entry_id: "entry-1" },
    localize: (key: string, args?: any) => localize("en", key, args),
  };
  el.deviceId = "dev";
  el.route = { prefix: "", path: "" };
  document.body.appendChild(el);
  await settle(el);
  return { el, sent, notify, unsub, state };
};

const dialog = () => vi.mocked(showInsteonWakeDeviceDialog).mock.calls[0]?.[1];

const row = (el: any) => el._rows.find((candidate: any) => candidate.id === "dev");

const places: [string, string, (el: any) => unknown, string][] = [
  ["aldb-page", "load", (el) => el._onLoadALDBClick(), "insteon/aldb/load"],
  ["aldb-page", "write", (el) => el._onWriteALDBClick(), "insteon/aldb/write"],
  [
    "aldb-page",
    "add_default_links",
    (el) => el._onAddDefaultLinksClicked(),
    "insteon/aldb/add_default_links",
  ],
  [
    "properties-page",
    "load_properties",
    (el) => el._onLoadPropertiesClick(),
    "insteon/properties/load",
  ],
  [
    "properties-page",
    "write_properties",
    (el) => el._onWritePropertiesClick(),
    "insteon/properties/write",
  ],
  ["overview-page", "load", (el) => el._readFromDevice(), "insteon/aldb/load"],
  [
    "overview-page",
    "add_default_links",
    (el) => el._addDefaultLinks(),
    "insteon/aldb/add_default_links",
  ],
  ["modem-links-panel", "load", (el) => el._handleLoad(row(el)), "insteon/aldb/load"],
  [
    "modem-links-panel",
    "add_default_links",
    (el) => el._handleAddDefaultLinks(row(el)),
    "insteon/aldb/add_default_links",
  ],
].map(([tag, ...rest]) => [
  (tag as string).endsWith("page") ? `insteon-device-${tag}` : tag,
  ...rest,
]) as any;

describe("places that wake a battery device", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    vi.clearAllMocks();
  });

  it.each(places)("%s: %s hands the request to the dialog", async (...place) => {
    const [tag, action, run, request] = place;
    const { el, sent } = await mount(tag, true);
    await run(el);
    await settle(el);
    expect(showInsteonWakeDeviceDialog).toHaveBeenCalledOnce();
    expect(dialog()).toMatchObject({ deviceId: "dev", action });
    expect(sent).toEqual([]);
    // The page may show another device by the time the request is sent
    el.deviceId = "other";
    await settle(el);
    await dialog().start();
    expect(sent).toEqual([`${request} 22.22.22`]);
    expect(showAlertDialog).not.toHaveBeenCalled();
  });

  it.each(places)("%s: %s is sent at once to a powered device", async (...place) => {
    const [tag, , run, request] = place;
    const { el, sent } = await mount(tag, false);
    await run(el);
    await settle(el);
    expect(showInsteonWakeDeviceDialog).not.toHaveBeenCalled();
    expect(sent).toEqual([`${request} 22.22.22`]);
  });

  it("keeps the queued changes when the link database page is left", async () => {
    const { el, sent } = await mount("insteon-device-aldb-page", true);
    await el._onWriteALDBClick();
    await dialog().start();
    await settle(el);
    await el._handleBackTapped();
    expect(sent).toEqual(["insteon/aldb/write 22.22.22"]);
  });

  it("keeps a queued write when the links are shown again and the page is left", async () => {
    const { el, sent } = await mount("insteon-device-aldb-page", true);
    await el._onWriteALDBClick();
    await dialog().start();
    await el._onShowHideUnusedClicked();
    expect(el._records).toHaveLength(1);
    await el._handleBackTapped();
    expect(sent).toEqual(["insteon/aldb/write 22.22.22"]);
  });

  it.each(["_handleRecordChange", "_handleRecordCreate"])(
    "asks before leaving the link database page after a later %s, unless it was refused",
    async (change) => {
      const { el } = await mount("insteon-device-aldb-page", true);
      await el._onWriteALDBClick();
      await dialog().start();
      vi.mocked(showConfirmationDialog).mockClear();
      el.hass.callWS.mockRejectedValueOnce(new Error("refused"));
      await expect(el[change]({})).rejects.toThrow("refused");
      await settle(el);
      expect(el._records).toHaveLength(1);
      await el._handleBackTapped();
      expect(showConfirmationDialog).not.toHaveBeenCalled();
      await el[change]({});
      await settle(el);
      await el._handleBackTapped();
      expect(showConfirmationDialog).toHaveBeenCalledOnce();
    },
  );

  it("asks before leaving the link database page when a powered device has unsaved changes", async () => {
    const { el } = await mount("insteon-device-aldb-page", false);
    await el._onWriteALDBClick();
    await el._onShowHideUnusedClicked();
    vi.mocked(showConfirmationDialog).mockClear();
    await el._handleBackTapped();
    expect(showConfirmationDialog).toHaveBeenCalledOnce();
  });

  it("keeps a queued write when the properties page is left, but asks after a later change", async () => {
    const { el, sent } = await mount("insteon-device-properties-page", true);
    await el._onWritePropertiesClick();
    await dialog().start();
    await settle(el);
    await el._handleBackTapped();
    expect(sent).toEqual(["insteon/properties/write 22.22.22"]);
    vi.mocked(showConfirmationDialog).mockClear();
    await el._handlePropertyChange("x", 2);
    await settle(el);
    await el._handleBackTapped();
    expect(showConfirmationDialog).toHaveBeenCalledOnce();
  });

  it("keeps a queued write when a later change was refused", async () => {
    const { el, sent } = await mount("insteon-device-properties-page", true);
    await el._onWritePropertiesClick();
    await dialog().start();
    el.hass.callWS.mockRejectedValueOnce(new Error("refused"));
    await expect(el._handlePropertyChange("x", 2)).rejects.toThrow("refused");
    await el._handleBackTapped();
    expect(sent).toEqual(["insteon/properties/write 22.22.22"]);
  });

  it("asks before leaving the properties page when the write was refused", async () => {
    const { el } = await mount("insteon-device-properties-page", true);
    await el._onWritePropertiesClick();
    el.hass.callWS.mockRejectedValueOnce(new Error("refused"));
    await expect(dialog().start()).rejects.toThrow("refused");
    vi.mocked(showConfirmationDialog).mockClear();
    await el._handleBackTapped();
    expect(showConfirmationDialog).toHaveBeenCalledOnce();
  });

  it("shows the links again when the request failed", async () => {
    const { el, unsub } = await mount("insteon-device-aldb-page", true);
    await el._onWriteALDBClick();
    expect(el._records).toEqual([]);
    dialog().failed!();
    await settle(el);
    expect(el._isLoading).toBe(false);
    expect(el._records).toHaveLength(1);
    expect(unsub).toHaveBeenCalledOnce();
  });

  it("stops watching on the modem links page when the request failed", async () => {
    const { el, unsub } = await mount("modem-links-panel", true);
    await el._handleLoad(row(el));
    dialog().failed!();
    await settle(el);
    expect(unsub).toHaveBeenCalledOnce();
  });

  it("follows a device only once on the link database page", async () => {
    const { el, notify, unsub } = await mount("insteon-device-aldb-page", true);
    await el._onLoadALDBClick();
    await el._onWriteALDBClick();
    await settle(el);
    expect(notify["22.22.22"]).toHaveLength(2);
    expect(unsub).toHaveBeenCalledOnce();
  });

  it.each([
    ["insteon-device-overview-page", (el: any) => el._readFromDevice()],
    ["modem-links-panel", (el: any) => el._handleLoad(row(el))],
  ])("%s refreshes when the device wakes up later", async (tag, run) => {
    const { el, notify, unsub } = await mount(tag, true);
    await run(el);
    await dialog().start();
    await settle(el);
    expect(unsub).not.toHaveBeenCalled();
    el.hass.callWS.mockClear();
    notify["22.22.22"].forEach((callback) =>
      callback({ type: "status_changed", is_loading: false }),
    );
    await settle(el);
    expect(el.hass.callWS.mock.calls.map((call: any[]) => call[0].type)).toEqual([
      "insteon/device/get",
      "insteon/aldb/get",
    ]);
  });
});
