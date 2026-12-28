import { expect, it, vi } from "vitest";

vi.mock("@ha/layouts/hass-tabs-subpage", () => ({}));
vi.mock("@ha/components/ha-alert", () => ({}));
vi.mock("@ha/components/ha-button", () => ({}));
vi.mock("@ha/components/ha-button-menu", () => ({}));
vi.mock("@ha/components/ha-card", () => ({}));
vi.mock("@ha/components/ha-expansion-panel", () => ({}));
vi.mock("@ha/components/ha-fab", () => ({}));
vi.mock("@ha/components/ha-icon-button", () => ({}));
vi.mock("@ha/components/ha-icon-next", () => ({}));
vi.mock("@ha/components/ha-list-item", () => ({}));
vi.mock("@ha/components/ha-md-list", () => ({}));
vi.mock("@ha/components/ha-md-list-item", () => ({}));
vi.mock("@ha/components/ha-spinner", () => ({}));
vi.mock("@ha/resources/styles", () => ({ haStyle: [] }));
vi.mock("@ha/common/navigate", () => ({ navigate: vi.fn() }));
vi.mock("@ha/util/file_download", () => ({ fileDownload: vi.fn() }));
vi.mock("@ha/dialogs/generic/show-dialog-box", () => ({ showAlertDialog: vi.fn() }));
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

import { navigate } from "@ha/common/navigate";
import { showAlertDialog } from "@ha/dialogs/generic/show-dialog-box";
import "../src/device/aldb/insteon-device-aldb-page";
import "../src/device/insteon-device-overview-page";
import "../src/device/properties/insteon-device-properties-page";

const settle = async (el: any) => {
  for (let i = 0; i < 6; i += 1) {
    await el.updateComplete;
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }
};

it.each(["overview", "properties", "aldb"])(
  "the %s page of an unknown device goes back once, after the message is closed",
  async (page) => {
    vi.clearAllMocks();
    let close!: () => void;
    vi.mocked(showAlertDialog).mockReturnValueOnce(
      new Promise<void>((resolve) => {
        close = resolve;
      }),
    );
    const callWS = vi.fn().mockRejectedValue(new Error("not found"));
    const el = document.createElement(`insteon-device-${page}-page`) as any;
    el.hass = { localize: (key: string) => key, devices: {}, callWS };
    el.insteon = { localize: (key: string) => key };
    el.route = { prefix: "", path: "" };
    el.deviceId = "unknown";
    document.body.appendChild(el);
    await settle(el);
    expect(showAlertDialog).toHaveBeenCalledOnce();
    expect(navigate).not.toHaveBeenCalled();
    close();
    await settle(el);
    expect(navigate).toHaveBeenCalledExactlyOnceWith("/insteon/devices");
    expect(callWS).toHaveBeenCalledOnce();
  },
);
