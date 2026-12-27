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
const chunk = vi.hoisted(() => ({ broken: true }));
vi.mock("../src/device/dialog-insteon-wake-device", () => {
  if (chunk.broken) {
    throw new TypeError("Failed to fetch dynamically imported module");
  }
  return {};
});

import { showAlertDialog } from "@ha/dialogs/generic/show-dialog-box";
import "../src/device/aldb/insteon-device-aldb-page";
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

const mount = async (tag: string) => {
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
            is_battery: true,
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

// The alert comes last; loading the dialog can take a while on a busy computer
const alerts = async (el: any, count: number) => {
  await vi.waitFor(() => expect(showAlertDialog).toHaveBeenCalledTimes(count), { timeout: 4000 });
  await settle(el);
};

describe("without the wake dialog", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    vi.clearAllMocks();
    vi.resetModules();
    chunk.broken = true;
  });

  it("still sends each request once and shows the links when the dialog can't load", async () => {
    const { el, sent, unsub } = await mount("insteon-device-aldb-page");
    const opened = vi.fn();
    el.addEventListener("show-dialog", opened);
    await el._onWriteALDBClick();
    await alerts(el, 1);
    expect(sent).toEqual(["insteon/aldb/write 22.22.22"]);
    expect(el._isLoading).toBe(false);
    expect(el._records).toHaveLength(1);
    expect(unsub).not.toHaveBeenCalled();
    expect(opened).not.toHaveBeenCalled();
    expect(vi.mocked(showAlertDialog).mock.calls[0][1].text).toContain("sleeps to save battery");
    await el._onLoadALDBClick();
    await alerts(el, 2);
    expect(sent).toEqual(["insteon/aldb/write 22.22.22", "insteon/aldb/load 22.22.22"]);
    expect(el._isLoading).toBe(false);
  });

  it("tells when that request was refused", async () => {
    const { el, unsub } = await mount("insteon-device-aldb-page");
    const answer = el.hass.callWS.getMockImplementation();
    el.hass.callWS.mockImplementation(async (msg: any) => {
      if (msg.type === "insteon/aldb/write") {
        throw new Error("refused");
      }
      return answer(msg);
    });
    await el._onWriteALDBClick();
    await alerts(el, 1);
    expect(vi.mocked(showAlertDialog).mock.calls[0][1].text).toContain("couldn't start this");
    expect(el._isLoading).toBe(false);
    expect(unsub).toHaveBeenCalledOnce();
  });

  it("still sends the request when the page is left while the dialog loads", async () => {
    chunk.broken = false;
    const { el, sent } = await mount("insteon-device-aldb-page");
    const done = el._onWriteALDBClick();
    el.remove();
    await done;
    await alerts(el, 1);
    expect(sent).toEqual(["insteon/aldb/write 22.22.22"]);
  });
});
