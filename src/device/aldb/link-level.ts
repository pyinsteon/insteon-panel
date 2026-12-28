import type { ALDBRecord } from "../../data/device";
import { RAMP_RATE_OPTIONS } from "../../data/device";
import type { InsteonDevice } from "../../data/insteon";
import { plateLayout } from "../plate-layout";

export type LinkLevel =
  | { kind: "dimmer"; percent: number; seconds?: number }
  | { kind: "fan"; speed: "off" | "low" | "medium" | "high" }
  | { kind: "switch"; on: boolean };

const RAMP_SECONDS = new Map<number, number>(
  RAMP_RATE_OPTIONS.map(([code, seconds]) => [Number(code), Number(seconds)]),
);

export const fanSpeed = (data1: number) => {
  if (data1 === 0) {
    return "off";
  }
  if (data1 < 0x80) {
    return "low";
  }
  return data1 < 0xff ? "medium" : "high";
};

// Any level above 0 lights the load, so never round it down to 0%
const toPercent = (data1: number): number =>
  data1 === 0 ? 0 : Math.max(1, Math.round((data1 * 100) / 255));

/** Dimmers, switches and fans; links of other devices never hold a level */
export const canHaveLevels = (device?: InsteonDevice): boolean =>
  device?.cat === 0x01 || device?.cat === 0x02;

const outputName = (
  record: ALDBRecord,
  buttons: { [group: number]: string },
): string | undefined => {
  const names = Object.values(buttons);
  // Devices with one output may leave the output number at 0
  if (record.data3 === 0 && names.length === 1) {
    return names[0];
  }
  return buttons[record.data3];
};

/**
 * What a link does to this device, or undefined when the record does not say.
 * Only responder records of dimmers, switches and fans hold a level. Links for
 * group 0 only tie the device to the modem and hold no level.
 */
export const linkLevel = (record: ALDBRecord, device?: InsteonDevice): LinkLevel | undefined => {
  if (!record.in_use || record.is_controller || record.group === 0 || !device?.buttons) {
    return undefined;
  }
  if (!canHaveLevels(device)) {
    return undefined;
  }
  // Any button of this keypad can be set to dim the load, and the device data does not tell which
  if (plateLayout(device.cat, device.subcat) === "keypad_i3_4") {
    return undefined;
  }
  const output = outputName(record, device.buttons);
  if (output === undefined) {
    return undefined;
  }
  if (output.startsWith("dimmable_light") || output === "dimmable_outlet") {
    return {
      kind: "dimmer",
      percent: toPercent(record.data1),
      seconds: RAMP_SECONDS.get(record.data2),
    };
  }
  if (output === "dimmable_fan") {
    return { kind: "fan", speed: fanSpeed(record.data1) };
  }
  if (output.startsWith("on_off_switch") || output.startsWith("on_off_outlet")) {
    return { kind: "switch", on: record.data1 > 0 };
  }
  return undefined;
};
