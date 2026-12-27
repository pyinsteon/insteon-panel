import { fireEvent } from "@ha/common/dom/fire_event";
import { showAlertDialog } from "@ha/dialogs/generic/show-dialog-box";
import type { HomeAssistant } from "@ha/types";
import type { Insteon } from "../data/insteon";
import type { WakeAction } from "./wake-device";

export interface InsteonWakeDeviceDialogParams {
  hass: HomeAssistant;
  insteon: Insteon;
  deviceId: string;
  action: WakeAction;
  /** Sends the request. The dialog calls it once it can follow the progress. */
  start: () => Promise<unknown>;
  failed?: () => void;
}

export const loadInsteonWakeDeviceDialog = () =>
  import(/* webpackChunkName: "dialog-insteon-wake-device" */ "./dialog-insteon-wake-device");

/** Resolves to false when the request had to be sent without the dialog. */
export const showInsteonWakeDeviceDialog = async (
  element: HTMLElement,
  params: InsteonWakeDeviceDialogParams,
): Promise<boolean> => {
  // Home Assistant never retries a dialog that failed to load, so load it here first
  const loaded = await loadInsteonWakeDeviceDialog().then(
    () => true,
    () => false,
  );
  // The dialog can't open from a page that was left in the meantime
  if (loaded && element.isConnected) {
    fireEvent(element, "show-dialog", {
      dialogTag: "dialog-insteon-wake-device",
      dialogImport: loadInsteonWakeDeviceDialog,
      dialogParams: params,
    });
    return true;
  }
  const localize = params.insteon.localize;
  let text = localize("device.wake.how.other");
  try {
    await params.start();
  } catch (_err) {
    params.failed?.();
    text = localize("device.wake.error");
  }
  showAlertDialog(element, {
    title: localize("device.wake.title_loading"),
    text,
    confirmText: localize("common.close"),
  });
  return false;
};
