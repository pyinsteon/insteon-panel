import type { ALDBRecord } from "../data/device";
import type { InsteonDevice } from "../data/insteon";

export type WakeAction =
  | "load"
  | "write"
  | "add_default_links"
  | "load_properties"
  | "write_properties";

export type WakeKind = "mini_remote" | "leak_sensor" | "other";

// cat/subcat pairs from pyinsteon/device_types/ipdb.py
export const wakeKind = ({ cat, subcat }: Pick<InsteonDevice, "cat" | "subcat">): WakeKind => {
  if (cat === 0x00 && subcat && subcat >= 0x10 && subcat <= 0x1c) {
    return "mini_remote";
  }
  if (cat === 0x10 && subcat === 0x08) {
    return "leak_sensor";
  }
  return "other";
};

const sameLink = (a: ALDBRecord, b: ALDBRecord): boolean =>
  a.is_controller === b.is_controller && a.group === b.group && a.target === b.target;

const isWritten = (change: ALDBRecord, records: ALDBRecord[]): boolean =>
  change.in_use
    ? records.some(
        (record) =>
          record.in_use &&
          !record.dirty &&
          // Only a new link has no address yet
          (change.mem_addr <= 0 || record.mem_addr === change.mem_addr) &&
          sameLink(record, change) &&
          record.data1 === change.data1 &&
          record.data2 === change.data2 &&
          record.data3 === change.data3,
      )
    : !records.some(
        (record) =>
          record.mem_addr === change.mem_addr &&
          (record.dirty || (record.in_use && sameLink(record, change))),
      );

// A reload also clears changes that failed, so "nothing pending" does not prove that they were written.
export const allWritten = (changes: ALDBRecord[], records: ALDBRecord[]): boolean =>
  changes.every((change) => isWritten(change, records));
