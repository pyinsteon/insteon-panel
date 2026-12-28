import type { HomeAssistant } from "@ha/types";
import type { BrokenLink } from "../data/config";
import type { ALDBRecord } from "../data/device";
import {
  changeALDBRecord,
  createALDBRecord,
  fetchInsteonALDB,
  fetchInsteonDevice,
  resetALDB,
  writeALDB,
} from "../data/device";
import { insteonDeviceByAddress, modemAddress, normalizeAddress } from "../device/registry-lookup";

export type BrokenLinkAction = "create" | "delete";

export interface DeviceChanges {
  address: string;
  name: string;
  records: ALDBRecord[];
}

export type SkipReason =
  | "battery"
  | "not_loaded"
  | "pending"
  | "changed"
  | "unreadable"
  | "modem_link";

export type DeviceResult =
  | { outcome: "written" | "failed" | "failed_pending"; written: number }
  | { outcome: "unconfirmed" | "still_loading" }
  | { outcome: SkipReason };

type LinkIdentity = Pick<ALDBRecord, "target" | "group" | "is_controller">;

const POLL_MS = 2000;
// Reading a long database can take up to 20 minutes.
const RELOAD_TIMEOUT_MS = 1200000;

export const canRepair = (status: BrokenLink["status"]): boolean =>
  status === "missing_controller" || status === "missing_responder";

// The new record is the complement of the surviving half, with the
// same data defaults pyinsteon uses for its own default links.
export const missingRecord = (link: BrokenLink): ALDBRecord => {
  const creating_controller = !link.is_controller;
  return {
    mem_addr: 0,
    in_use: true,
    is_controller: creating_controller,
    highwater: false,
    group: link.group,
    target: link.address,
    target_name: "",
    data1: 255,
    data2: 28,
    data3: creating_controller ? link.group : 1,
    dirty: true,
  };
};

export const deletedRecord = (link: BrokenLink): ALDBRecord => ({
  mem_addr: link.mem_addr,
  in_use: false,
  is_controller: link.is_controller,
  highwater: link.highwater,
  group: link.group,
  target: link.target,
  target_name: link.target_name,
  data1: link.data1,
  data2: link.data2,
  data3: link.data3,
  dirty: true,
});

// Newer devices ignore a modem that they hold no responder link to. Without that
// link they have to be linked again by hand.
export const isModemAccess = (hass: HomeAssistant, link: BrokenLink): boolean => {
  const modem = modemAddress(hass.devices, insteonDeviceByAddress(hass.devices, link.address));
  return (
    !link.is_controller &&
    modem !== undefined &&
    normalizeAddress(link.target) === normalizeAddress(modem)
  );
};

const linkKey = (link: LinkIdentity): string =>
  `${normalizeAddress(link.target)}/${link.group}/${link.is_controller}`;

// A missing record is created on the target; a leftover one is deleted from the
// device that holds it.
export const planChanges = (links: BrokenLink[], action: BrokenLinkAction): DeviceChanges[] => {
  const devices = new Map<string, DeviceChanges>();
  links
    .filter((link) => canRepair(link.status))
    .forEach((link) => {
      const create = action === "create";
      const address = create ? link.target : link.address;
      const name = create ? link.target_name : link.device_name;
      const record = create ? missingRecord(link) : deletedRecord(link);
      const device = devices.get(address) ?? { address, name, records: [] };
      devices.set(address, device);
      // Duplicate records on one device miss the same record on the other.
      if (!create || !device.records.some((other) => linkKey(other) === linkKey(record))) {
        device.records.push(record);
      }
    });
  return [...devices.values()];
};

// Pending changes are listed in place of the stored record: a pending deletion is
// still on the device, a pending new record is not.
const countStored = (records: ALDBRecord[], key: string): number =>
  records.filter((record) => record.in_use !== record.dirty && linkKey(record) === key).length;

const stillApplies = (change: ALDBRecord, records: ALDBRecord[]): boolean =>
  change.in_use
    ? countStored(records, linkKey(change)) === 0
    : records.some(
        (record) =>
          record.mem_addr === change.mem_addr &&
          record.in_use &&
          linkKey(record) === linkKey(change),
      );

// Writing sends every pending change of a device and resetting drops them all, so
// a device that already has some is left alone.
const readForChange = async (
  hass: HomeAssistant,
  device: DeviceChanges,
): Promise<ALDBRecord[] | SkipReason> => {
  const entry = insteonDeviceByAddress(hass.devices, device.address);
  if (!entry) {
    return "unreadable";
  }
  try {
    const info = await fetchInsteonDevice(hass, entry.id);
    if (info.is_battery) {
      return "battery";
    }
    if (info.aldb_status !== "loaded") {
      return "not_loaded";
    }
    const records = await fetchInsteonALDB(hass, device.address);
    if (records.some((record) => record.dirty)) {
      return "pending";
    }
    return device.records.every((change) => stillApplies(change, records)) ? records : "changed";
  } catch (_err) {
    return "unreadable";
  }
};

export const checkDevice = async (
  hass: HomeAssistant,
  device: DeviceChanges,
): Promise<SkipReason | undefined> => {
  const result = await readForChange(hass, device);
  return typeof result === "string" ? result : undefined;
};

// Drops the changes left behind by a failed write, unless somebody else has added
// changes in the meantime.
const dropOwnChanges = async (hass: HomeAssistant, device: DeviceChanges): Promise<boolean> => {
  try {
    const pending = (await fetchInsteonALDB(hass, device.address)).filter((record) => record.dirty);
    const isOwn = (record: ALDBRecord) =>
      device.records.some(
        (change) => change.in_use === record.in_use && linkKey(change) === linkKey(record),
      );
    if (!pending.every(isOwn)) {
      return false;
    }
    if (pending.length) {
      await resetALDB(hass, device.address);
    }
    return true;
  } catch (_err) {
    return false;
  }
};

const sleep = (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

// Home Assistant closes the connection of a hidden tab after a while and opens it
// again later. So a failed request says nothing about the device, unless it is gone.
const fetchStatus = async (hass: HomeAssistant, address: string): Promise<string> => {
  try {
    const { id } = insteonDeviceByAddress(hass.devices, address)!;
    return (await fetchInsteonDevice(hass, id)).aldb_status;
  } catch (err: any) {
    return err?.code === "not_found" ? "unknown" : "loading";
  }
};

// The backend reads the database back after a write. Waiting for that keeps the
// devices strictly one after another.
const waitForReload = async (hass: HomeAssistant, address: string): Promise<string> => {
  const deadline = Date.now() + RELOAD_TIMEOUT_MS;
  let status = await fetchStatus(hass, address);
  while (status === "loading" && Date.now() < deadline) {
    // eslint-disable-next-line no-await-in-loop
    await sleep(POLL_MS);
    // eslint-disable-next-line no-await-in-loop
    status = await fetchStatus(hass, address);
  }
  return status;
};

export const changeDevice = async (
  hass: HomeAssistant,
  device: DeviceChanges,
): Promise<DeviceResult> => {
  const before = await readForChange(hass, device);
  if (typeof before === "string") {
    return { outcome: before };
  }
  try {
    for (const record of device.records) {
      const change = record.in_use ? createALDBRecord : changeALDBRecord;
      // eslint-disable-next-line no-await-in-loop
      await change(hass, device.address, record);
    }
  } catch (_err) {
    const clean = await dropOwnChanges(hass, device);
    return { outcome: clean ? "failed" : "failed_pending", written: 0 };
  }

  // The write command also succeeds when the device never answered, so only the
  // records read back tell whether it worked.
  try {
    await writeALDB(hass, device.address);
    const status = await waitForReload(hass, device.address);
    if (status !== "loaded") {
      await dropOwnChanges(hass, device);
      return { outcome: status === "loading" ? "still_loading" : "unconfirmed" };
    }
    const after = await fetchInsteonALDB(hass, device.address);
    const keys = new Set(device.records.map(linkKey));
    const written = [...keys].reduce(
      (sum, key) => sum + Math.abs(countStored(after, key) - countStored(before, key)),
      0,
    );
    if (written >= device.records.length) {
      return { outcome: "written", written };
    }
    const clean = await dropOwnChanges(hass, device);
    return { outcome: clean ? "failed" : "failed_pending", written };
  } catch (_err) {
    await dropOwnChanges(hass, device);
    // Without an answer the device may still be busy, so don't call it finished.
    const status = await fetchStatus(hass, device.address);
    return { outcome: status === "loading" ? "still_loading" : "unconfirmed" };
  }
};
