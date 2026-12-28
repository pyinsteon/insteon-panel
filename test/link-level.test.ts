import { describe, expect, it } from "vitest";
import type { ALDBRecord } from "../src/data/device";
import type { InsteonDevice } from "../src/data/insteon";
import { linkLevel } from "../src/device/aldb/link-level";

const record = (values: Partial<ALDBRecord> = {}): ALDBRecord => ({
  mem_addr: 4095,
  in_use: true,
  is_controller: false,
  highwater: false,
  group: 1,
  target: "11.22.33",
  target_name: "Keypad C",
  data1: 191,
  data2: 28,
  data3: 1,
  dirty: false,
  ...values,
});

const device = (
  cat: number,
  subcat: number,
  buttons?: { [group: number]: string },
): InsteonDevice => ({
  name: "Device",
  address: "44.55.66",
  is_battery: false,
  aldb_status: "loaded",
  cat,
  subcat,
  buttons,
});

const dimmer = device(0x01, 0x20, { 1: "dimmable_light" });
const relay = device(0x02, 0x2a, { 1: "on_off_switch" });
const fan = device(0x01, 0x2e, { 1: "dimmable_light", 2: "dimmable_fan" });
const keypad = device(0x01, 0x41, {
  1: "dimmable_light_main",
  2: "on_off_switch_b",
  3: "on_off_switch_c",
});

describe("link level", () => {
  it("reads the level and ramp rate of a dimmer", () => {
    expect(linkLevel(record(), dimmer)).toEqual({ kind: "dimmer", percent: 75, seconds: 0.5 });
    expect(linkLevel(record({ data1: 255, data2: 31 }), dimmer)).toEqual({
      kind: "dimmer",
      percent: 100,
      seconds: 0.1,
    });
  });

  it("shows 0% only for off", () => {
    expect(linkLevel(record({ data1: 0 }), dimmer)).toMatchObject({ percent: 0 });
    expect(linkLevel(record({ data1: 1 }), dimmer)).toMatchObject({ percent: 1 });
  });

  it("reads ramp rate 0 as 9 minutes, like the scene editor", () => {
    expect(linkLevel(record({ data2: 0 }), dimmer)).toMatchObject({ seconds: 540 });
  });

  it("leaves out a ramp rate that has no known time", () => {
    expect(linkLevel(record({ data2: 200 }), dimmer)).toMatchObject({ seconds: undefined });
  });

  it("reads on or off for relays, without a ramp rate", () => {
    expect(linkLevel(record({ data1: 255 }), relay)).toEqual({ kind: "switch", on: true });
    expect(linkLevel(record({ data1: 0 }), relay)).toEqual({ kind: "switch", on: false });
  });

  it("reads each output of a device by the output number in the record", () => {
    expect(linkLevel(record({ data3: 1 }), keypad)).toMatchObject({ kind: "dimmer" });
    expect(linkLevel(record({ data3: 2 }), keypad)).toMatchObject({ kind: "switch" });
    expect(linkLevel(record({ data1: 0, data3: 2 }), fan)).toEqual({ kind: "fan", speed: "off" });
    expect(linkLevel(record({ data1: 64, data3: 2 }), fan)).toMatchObject({ speed: "low" });
    expect(linkLevel(record({ data1: 192, data3: 2 }), fan)).toMatchObject({ speed: "medium" });
    expect(linkLevel(record({ data1: 255, data3: 2 }), fan)).toMatchObject({ speed: "high" });
  });

  it("reads each outlet by the output number in the record", () => {
    const outlets = device(0x02, 0x39, { 1: "on_off_outlet_top", 2: "on_off_outlet_bottom" });
    expect(linkLevel(record({ data1: 255, data3: 1 }), outlets)).toEqual({
      kind: "switch",
      on: true,
    });
    expect(linkLevel(record({ data1: 0, data3: 2 }), outlets)).toEqual({
      kind: "switch",
      on: false,
    });
    expect(linkLevel(record({ data3: 0 }), outlets)).toBeUndefined();
    expect(linkLevel(record({ data3: 3 }), outlets)).toBeUndefined();
  });

  it("reads the level and ramp rate of a dimmable outlet", () => {
    const outlet = device(0x01, 0x21, { 1: "dimmable_outlet" });
    expect(linkLevel(record(), outlet)).toEqual({ kind: "dimmer", percent: 75, seconds: 0.5 });
  });

  it("accepts output number 0 only when the device has one output", () => {
    expect(linkLevel(record({ data3: 0 }), dimmer)).toMatchObject({ percent: 75 });
    expect(linkLevel(record({ data3: 0 }), keypad)).toBeUndefined();
    expect(linkLevel(record({ data3: 7 }), keypad)).toBeUndefined();
    expect(linkLevel(record({ data3: 7 }), dimmer)).toBeUndefined();
  });

  it("shows nothing for records that hold no level", () => {
    expect(linkLevel(record({ is_controller: true }), dimmer)).toBeUndefined();
    expect(linkLevel(record({ in_use: false }), dimmer)).toBeUndefined();
    expect(linkLevel(record({ group: 0 }), dimmer)).toBeUndefined();
  });

  it("shows nothing for devices without a known output", () => {
    expect(linkLevel(record())).toBeUndefined();
    expect(linkLevel(record(), device(0x01, 0x20))).toBeUndefined();
    expect(linkLevel(record(), device(0x03, 0x15, {}))).toBeUndefined();
    expect(linkLevel(record(), device(0x07, 0x00, { 1: "relay" }))).toBeUndefined();
    expect(linkLevel(record(), device(0x10, 0x01, { 1: "motion_sensor" }))).toBeUndefined();
  });

  it("shows nothing for the 4-button i3 keypad, whose load button can be moved", () => {
    const i3Keypad = device(0x01, 0x59, { 1: "on_off_switch_a", 2: "on_off_switch_b" });
    expect(linkLevel(record(), i3Keypad)).toBeUndefined();
  });
});
