import { afterEach, expect, it, vi } from "vitest";

vi.hoisted(() => {
  (globalThis as any).__DEV__ = false;
});
vi.mock("@ha/components/ha-alert", () => ({}));
vi.mock("@ha/components/ha-button", () => ({}));
vi.mock("@ha/components/ha-dialog-footer", () => ({}));
vi.mock("@ha/components/ha-spinner", () => ({}));
vi.mock("@ha/components/ha-wa-dialog", () => ({}));

import { fireEvent } from "@ha/common/dom/fire_event";
import { makeDialogManager } from "@ha/dialogs/make-dialog-manager";
import { showInsteonWakeDeviceDialog } from "../src/device/show-dialog-insteon-wake-device";
import type { WakeAction } from "../src/device/wake-device";
import { localize } from "../src/localize/localize";

// Confirms first and reports that it closed a little later, like Home Assistant's own dialog
class TestConfirmDialog extends HTMLElement {
  public showDialog({ confirm }: { confirm: () => void }) {
    confirm();
    setTimeout(() => fireEvent(this, "dialog-closed", { dialog: this.localName }), 5);
  }
}
customElements.define("test-confirm-dialog", TestConfirmDialog);

const wakeDialog = () => document.querySelector("dialog-insteon-wake-device") as any;

const setup = (action: WakeAction) => {
  const root = document.createElement("div") as any;
  root.provideHass = () => {};
  document.body.appendChild(root);
  makeDialogManager(root, root);
  const page = root.appendChild(document.createElement("div"));
  const start = vi.fn(async () => {});
  const hass = {
    devices: {},
    callWS: vi.fn(async (msg: { type: string }) =>
      msg.type === "insteon/device/get" ? { name: "Remote A", address: "11.11.11" } : [],
    ),
    connection: { subscribeMessage: vi.fn(async () => async () => {}) },
  } as any;
  const insteon = { localize: (key: string, args?: any) => localize("en", key, args) } as any;
  const open = () =>
    showInsteonWakeDeviceDialog(page, { hass, insteon, deviceId: "dev", action, start });
  const confirm = (callback: () => void) =>
    fireEvent(page, "show-dialog", {
      dialogTag: "test-confirm-dialog" as any,
      dialogImport: async () => undefined,
      dialogParams: { confirm: callback },
    });
  return { page, start, open, confirm };
};

const sentOnce = async (start: () => Promise<void>) => {
  // Loading the dialog can take a while on a busy computer
  await vi.waitFor(() => expect(start).toHaveBeenCalled(), { timeout: 4000 });
  await new Promise((resolve) => {
    setTimeout(resolve, 20);
  });
  expect(start).toHaveBeenCalledOnce();
};

afterEach(async () => {
  wakeDialog()?._dialogClosed();
  await vi.waitFor(() => expect(history.state?.dialog).toBeUndefined());
  document.body.innerHTML = "";
});

it.each<[WakeAction, string]>([
  ["load", "Waiting for the device to wake up"],
  ["write", "Changes may still show as unsaved"],
  ["add_default_links", "Home Assistant will add the default links"],
  ["load_properties", "Home Assistant will read the properties"],
  ["write_properties", "Home Assistant will write the properties"],
])("opens the dialog for %s and sends the request once", async (action, text) => {
  const { start, open } = setup(action);
  open();
  await sentOnce(start);
  expect(wakeDialog()._params.action).toBe(action);
  expect(wakeDialog().shadowRoot.textContent).toContain(text);
});

it("sends the request once when it opens from a confirmation", async () => {
  const { start, open, confirm } = setup("write");
  confirm(open);
  await sentOnce(start);
  expect(wakeDialog()._open).toBe(true);
});

it("sends the request once when the page is left at once", async () => {
  const { page, start, open } = setup("write");
  open();
  page.remove();
  await sentOnce(start);
});

it("sends the request once when the dialog is closed at once", async () => {
  const { start, open } = setup("write");
  open();
  await vi.waitFor(() => expect(wakeDialog()?._params).toBeDefined(), { timeout: 4000 });
  wakeDialog().closeDialog();
  await sentOnce(start);
  expect(wakeDialog()._open).toBe(false);
});
