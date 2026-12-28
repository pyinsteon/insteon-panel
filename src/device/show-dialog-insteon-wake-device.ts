import { fireEvent } from "@ha/common/dom/fire_event";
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

export const showInsteonWakeDeviceDialog = (
  element: HTMLElement,
  params: InsteonWakeDeviceDialogParams,
): void => {
  fireEvent(element, "show-dialog", {
    dialogTag: "dialog-insteon-wake-device",
    dialogImport: loadInsteonWakeDeviceDialog,
    dialogParams: params,
  });
};
