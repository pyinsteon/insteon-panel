import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@ha/layouts/hass-tabs-subpage-data-table", () => ({}));
vi.mock("@ha/components/ha-button", () => ({}));
vi.mock("@ha/components/ha-fab", () => ({}));
vi.mock("@ha/components/ha-card", () => ({}));
vi.mock("@ha/components/ha-button-menu", () => ({}));
vi.mock("@ha/components/ha-icon-button", () => ({}));
vi.mock("@ha/components/ha-icon-overflow-menu", () => ({}));
vi.mock("@ha/components/ha-alert", () => ({}));
vi.mock("@ha/components/ha-dialog", () => ({}));
vi.mock("@ha/components/ha-spinner", () => ({}));
vi.mock("@ha/resources/styles", () => ({ haStyleDialog: [] }));
vi.mock("@ha/common/navigate", () => ({ navigate: vi.fn() }));
vi.mock("@ha/dialogs/generic/show-dialog-box", () => ({ showConfirmationDialog: vi.fn() }));

import type { ALDBRecord } from "../src/data/device";
import type { BrokenLink } from "../src/data/config";
import { localize } from "../src/localize/localize";
import { changeDevice, missingRecord, planChanges } from "../src/config/broken-link-batch";
import "../src/config/broken-links-panel";
import "../src/config/dialog-broken-links";

const A = "1A.00.01";
const B = "1A.00.02";
const C = "1A.00.03";
const REMOTE = "1A.00.04";
const MODEM = "1A.00.05";
const NAMES: Record<string, string> = {
  [A]: "Lamp A",
  [B]: "Lamp B",
  [C]: "Lamp C",
  [REMOTE]: "Remote",
  [MODEM]: "Modem",
};

const rec = (over: Partial<ALDBRecord>): ALDBRecord => ({
  mem_addr: 0x0fff,
  in_use: true,
  is_controller: true,
  highwater: false,
  group: 1,
  target: B,
  target_name: "",
  data1: 3,
  data2: 28,
  data3: 1,
  dirty: false,
  ...over,
});

const link = (
  address: string,
  target: string,
  over: Partial<BrokenLink> = {},
  status: BrokenLink["status"] = "missing_responder",
): BrokenLink =>
  ({
    ...rec({ target }),
    address,
    device_name: NAMES[address],
    target_name: NAMES[target],
    status,
    ...over,
  }) as BrokenLink;

interface FakeDevice {
  battery?: boolean;
  status: string;
  records: ALDBRecord[];
  pending: ALDBRecord[];
  // How many records the device accepts before it stops answering
  accepts?: number;
  // Like the modem, keeps the changes it could not write
  keepsFailed?: boolean;
  neverReloads?: boolean;
  // Like the modem after a reconnect, is not read back after a write
  notReadBack?: boolean;
}

// Behaves like the backend: pending changes per device, a write that reports
// success whatever happened, and a reload that starts right after it.
class FakeBackend {
  public devices: Record<string, FakeDevice> = {};

  public calls: string[] = [];

  public fail?: (type: string, address: string) => boolean;

  public add(address: string, records: ALDBRecord[], over: Partial<FakeDevice> = {}) {
    this.devices[address] = { status: "loaded", records, pending: [], ...over };
  }

  public get writes() {
    return this.calls.filter((call) => /create|change|write|reset/.test(call));
  }

  public hass() {
    return {
      devices: Object.fromEntries(
        Object.keys(this.devices).map((address) => [
          "id-" + address,
          {
            id: "id-" + address,
            identifiers: [["insteon", address]],
            model: address === MODEM ? "2413U (0x03, 0x15)" : "2477D (0x01, 0x20)",
          },
        ]),
      ),
      connection: { subscribeMessage: vi.fn(async () => async () => {}) },
      localize: (key: string) => key,
      callWS: async (msg: any) => {
        const address = msg.device_address ?? msg.device_id?.substring(3);
        const type = msg.type.replace("insteon/", "");
        this.calls.push(`${type} ${address}`);
        if (this.fail?.(type, address)) {
          throw new Error("failed");
        }
        if (!this.devices[address]) {
          throw { code: "not_found", message: "Device not found" };
        }
        return this._handle(type, this.devices[address], msg);
      },
    } as any;
  }

  private _handle(type: string, device: FakeDevice, msg: any): unknown {
    switch (type) {
      case "device/get":
        return { aldb_status: device.status, is_battery: Boolean(device.battery) };
      case "aldb/get": {
        const changed = device.pending.map((record) => record.mem_addr);
        return [
          ...device.records.filter((record) => !changed.includes(record.mem_addr)),
          ...device.pending.map((record) => ({ ...record, dirty: true })),
        ];
      }
      case "aldb/create":
      case "aldb/change":
        device.pending.push(msg.record);
        return undefined;
      case "aldb/reset":
        device.pending = [];
        return undefined;
      case "aldb/write":
        this._write(device);
        return undefined;
      default:
        throw new Error("unexpected " + type);
    }
  }

  private _write(device: FakeDevice) {
    const accepted = device.pending.splice(0, device.accepts ?? device.pending.length);
    accepted.forEach((change) => {
      const mem_addr = change.mem_addr || 0x0f00 - device.records.length * 8;
      device.records = [
        ...device.records.filter((record) => record.mem_addr !== mem_addr),
        { ...change, mem_addr, dirty: false },
      ];
    });
    if (!device.keepsFailed) {
      device.pending = [];
    }
    if (device.notReadBack) {
      return;
    }
    device.status = "loading";
    if (!device.neverReloads) {
      setTimeout(() => {
        device.status = "loaded";
      }, 5000);
    }
  }
}

const insteon = {
  localize: (key: string, replace?: Record<string, unknown>) => localize("en", key, replace),
} as any;

let backend: FakeBackend;

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = "";
  backend = new FakeBackend();
});

afterEach(() => {
  vi.useRealTimers();
});

const run = async (device: any) => {
  const result = changeDevice(backend.hass(), device);
  await vi.advanceTimersByTimeAsync(1300000);
  return result;
};

describe("planning broken link changes", () => {
  it("creates on the device that misses the record and deletes from the one that has it", () => {
    const links = [link(A, B)];
    expect(planChanges(links, "create").map((device) => device.address)).toEqual([B]);
    expect(planChanges(links, "delete").map((device) => device.address)).toEqual([A]);
  });

  it("uses the defaults of the single row action", () => {
    const [device] = planChanges([link(A, B, { group: 4, is_controller: false })], "create");
    expect(device.records[0]).toEqual({
      mem_addr: 0,
      in_use: true,
      is_controller: true,
      highwater: false,
      group: 4,
      target: A,
      target_name: "",
      data1: 255,
      data2: 28,
      data3: 4,
      dirty: true,
    });
    expect(missingRecord(link(A, B, { group: 4 })).data3).toBe(1);
  });

  it("never changes a link that could not be verified", () => {
    const links = [link(A, B, {}, "target_db_not_loaded")];
    expect(planChanges(links, "create")).toEqual([]);
    expect(planChanges(links, "delete")).toEqual([]);
  });

  it("groups by device and creates a record missed twice only once", () => {
    const links = [link(A, B), link(A, B, { mem_addr: 0x0ff7 }), link(C, B)];
    const created = planChanges(links, "create");
    expect(created.length).toBe(1);
    expect(created[0].records.length).toBe(2);
    expect(planChanges(links, "delete").map((device) => device.records.length)).toEqual([2, 1]);
  });
});

describe("changing the links of a device", () => {
  it("writes once after all changes and confirms them from the records read back", async () => {
    backend.add(B, []);
    const [device] = planChanges([link(A, B), link(C, B)], "create");
    expect(await run(device)).toEqual({ outcome: "written", written: 2 });
    expect(backend.writes).toEqual([`aldb/create ${B}`, `aldb/create ${B}`, `aldb/write ${B}`]);
  });

  it("deletes records", async () => {
    backend.add(A, [rec({}), rec({ mem_addr: 0x0ff7, group: 2 })]);
    const [device] = planChanges([link(A, B)], "delete");
    expect(await run(device)).toEqual({ outcome: "written", written: 1 });
    expect(backend.devices[A].records.filter((record) => record.in_use).length).toBe(1);
  });

  it("reports a write the device did not accept, although the command succeeded", async () => {
    backend.add(B, [], { accepts: 1 });
    const [device] = planChanges([link(A, B), link(C, B)], "create");
    expect(await run(device)).toEqual({ outcome: "failed", written: 1 });
  });

  it("leaves no pending change behind when the backend keeps what it could not write", async () => {
    backend.add(A, [rec({})], { accepts: 0, keepsFailed: true });
    const [device] = planChanges([link(A, B)], "delete");
    expect(await run(device)).toEqual({ outcome: "failed", written: 0 });
    expect(backend.devices[A].pending).toEqual([]);
  });

  it("does not touch a device with pending changes from elsewhere", async () => {
    const theirs = rec({ mem_addr: 0x0ff7, group: 9 });
    backend.add(A, [rec({})], { pending: [theirs] });
    const [device] = planChanges([link(A, B)], "delete");
    expect(await run(device)).toEqual({ outcome: "pending" });
    expect(backend.writes).toEqual([]);
    expect(backend.devices[A].pending).toEqual([theirs]);
  });

  it("keeps changes somebody else adds while its own change fails", async () => {
    const theirs = rec({ mem_addr: 0x0ff7, group: 9 });
    backend.add(A, [rec({})]);
    backend.fail = (type) => {
      if (type === "aldb/change") {
        backend.devices[A].pending.push(theirs);
        return true;
      }
      return false;
    };
    const [device] = planChanges([link(A, B)], "delete");
    expect(await run(device)).toEqual({ outcome: "failed_pending", written: 0 });
    expect(backend.devices[A].pending).toEqual([theirs]);
    expect(backend.writes).not.toContain(`aldb/reset ${A}`);
  });

  it("takes back the changes made before one is refused, without writing", async () => {
    backend.add(B, []);
    backend.fail = (type) => type === "aldb/create" && backend.devices[B].pending.length === 1;
    const [device] = planChanges([link(A, B), link(C, B)], "create");
    expect(await run(device)).toEqual({ outcome: "failed", written: 0 });
    expect(backend.devices[B].pending).toEqual([]);
    expect(backend.writes).not.toContain(`aldb/write ${B}`);
  });

  it.each([
    ["battery", { battery: true }],
    ["not_loaded", { status: "partial" }],
  ])("skips a device: %s", async (outcome, over) => {
    backend.add(A, [rec({})], over);
    const [device] = planChanges([link(A, B)], "delete");
    expect(await run(device)).toEqual({ outcome });
    expect(backend.writes).toEqual([]);
  });

  it("does not overwrite a memory address that now holds another link", async () => {
    backend.add(A, [rec({ target: C })]);
    const [device] = planChanges([link(A, B)], "delete");
    expect(await run(device)).toEqual({ outcome: "changed" });
    expect(backend.writes).toEqual([]);
  });

  it("does not create a record that exists by now", async () => {
    backend.add(B, [rec({ target: A, is_controller: false, data1: 100 })]);
    const [device] = planChanges([link(A, B)], "create");
    expect(await run(device)).toEqual({ outcome: "changed" });
  });

  it("gives up waiting for a device that never finishes loading", async () => {
    backend.add(A, [rec({})], { neverReloads: true });
    const [device] = planChanges([link(A, B)], "delete");
    expect(await run(device)).toEqual({ outcome: "still_loading" });
  });

  it("keeps waiting while the connection is lost for a while", async () => {
    backend.add(A, [rec({})]);
    const lost = Date.now() + 2000;
    backend.fail = () => Date.now() >= lost && Date.now() < lost + 360000;
    const [device] = planChanges([link(A, B)], "delete");
    expect(await run(device)).toEqual({ outcome: "written", written: 1 });
  });

  it("does not trust a rejected write command and leaves nothing pending", async () => {
    backend.add(A, [rec({})]);
    backend.fail = (type) => type === "aldb/write";
    const [device] = planChanges([link(A, B)], "delete");
    expect(await run(device)).toEqual({ outcome: "unconfirmed" });
    expect(backend.devices[A].pending).toEqual([]);
    expect(backend.devices[A].records).toEqual([rec({})]);
  });

  it("does not wait for a device that was removed meanwhile", async () => {
    backend.add(A, [rec({})], { neverReloads: true });
    const [device] = planChanges([link(A, B)], "delete");
    const finished = vi.fn();
    changeDevice(backend.hass(), device).then(finished);
    await vi.advanceTimersByTimeAsync(10000);
    delete backend.devices[A];
    await vi.advanceTimersByTimeAsync(5000);
    expect(finished).toHaveBeenCalledWith({ outcome: "unconfirmed" });
  });

  it("does not report a device as finished when its status can't be read any more", async () => {
    backend.add(A, [rec({})], { neverReloads: true });
    backend.fail = (type) => type === "device/get" && backend.devices[A].status === "loading";
    const [device] = planChanges([link(A, B)], "delete");
    expect(await run(device)).toEqual({ outcome: "still_loading" });
  });

  it.each([
    ["written", undefined, 1],
    ["failed", 0, 0],
  ])(
    "reports what a modem that is not read back accepted: %s",
    async (outcome, accepts, written) => {
      backend.add(A, [rec({})], { notReadBack: true, keepsFailed: true, accepts });
      const [device] = planChanges([link(A, B)], "delete");
      expect(await run(device)).toEqual({ outcome, written });
      expect(backend.devices[A].pending).toEqual([]);
    },
  );
});

const text = (el: any) => el.shadowRoot.textContent.replace(/\s+/g, " ").trim();
const button = (el: any, label: string) =>
  [...el.shadowRoot.querySelectorAll("ha-button")].find(
    (candidate: any) => candidate.textContent.trim() === label,
  ) as HTMLElement | undefined;

describe("dialog-broken-links", () => {
  const open = async (links: BrokenLink[], action: "create" | "delete", finished = vi.fn()) => {
    const el = document.createElement("dialog-broken-links") as any;
    el.hass = backend.hass();
    document.body.appendChild(el);
    await el.showDialog({ insteon, action, links, finished });
    await el.updateComplete;
    return el;
  };

  it("names the number of links and devices, and changes nothing on cancel", async () => {
    backend.add(A, [rec({}), rec({ mem_addr: 0x0ff7, group: 2 })]);
    backend.add(C, [rec({ target: B })]);
    const el = await open(
      [link(A, B), link(A, B, { mem_addr: 0x0ff7, group: 2 }), link(C, B)],
      "delete",
    );
    expect(text(el)).toContain("Delete 3 links from 2 devices?");
    button(el, "Cancel")!.click();
    await vi.advanceTimersByTimeAsync(10000);
    expect(backend.writes).toEqual([]);
    expect(el._params).toBeUndefined();
  });

  it("counts only what will be written and names the devices left out", async () => {
    backend.add(A, [rec({})]);
    backend.add(REMOTE, [rec({})], { battery: true });
    const el = await open([link(A, B), link(REMOTE, B)], "delete");
    expect(text(el)).toContain("Delete 1 link from 1 device?");
    expect(el.shadowRoot.querySelector("ha-alert").title).toBe("Remote");
    expect(text(el)).toContain("possibly asleep");
  });

  it("keeps the links that let the modem control a device, and says why", async () => {
    const access = { target: MODEM, group: 0, is_controller: false };
    const report = { target: MODEM, mem_addr: 0x0ff7 };
    backend.add(MODEM, []);
    backend.add(A, [rec(access), rec(report)]);
    const links = [
      link(A, MODEM, access, "missing_controller"),
      link(A, MODEM, { mem_addr: 0x0ff7 }),
    ];
    const el = await open(links, "delete");
    expect(text(el)).toContain("Delete 1 link from 1 device?");
    expect(text(el)).toContain("1 link is kept");
    button(el, "Delete")!.click();
    await vi.advanceTimersByTimeAsync(30000);
    await el.updateComplete;
    const left = backend.devices[A].records.filter((record) => record.in_use);
    expect(left).toEqual([rec(access)]);
    expect(text(el)).toContain("1 link deleted");
    expect(text(el)).toContain("1 link is kept");
  });

  it("creates the modem's half of a link that it needs to control a device", async () => {
    const access = { target: MODEM, group: 0, is_controller: false };
    backend.add(MODEM, []);
    backend.add(A, [rec(access)]);
    const el = await open([link(A, MODEM, access, "missing_controller")], "create");
    expect(text(el)).toContain("Create 1 link on 1 device?");
  });

  it("offers nothing to confirm when no device can be written", async () => {
    backend.add(REMOTE, [rec({})], { battery: true });
    const el = await open([link(REMOTE, B)], "delete");
    expect(text(el)).toContain("None of the selected links");
    expect(button(el, "Delete")).toBeUndefined();
  });

  it("handles one device after another and carries on after a failure", async () => {
    backend.add(A, [rec({})], { accepts: 0 });
    backend.add(C, [rec({})]);
    const finished = vi.fn();
    const el = await open([link(A, B), link(C, B)], "delete", finished);
    button(el, "Delete")!.click();
    await vi.advanceTimersByTimeAsync(1000);
    expect(backend.writes).toEqual([`aldb/change ${A}`, `aldb/write ${A}`]);
    expect(text(el)).toContain("Working on Lamp A (1 of 2)");
    expect(el.closeDialog()).toBe(false);
    await vi.advanceTimersByTimeAsync(30000);
    await el.updateComplete;
    expect(backend.writes.slice(-2)).toEqual([`aldb/change ${C}`, `aldb/write ${C}`]);
    expect(text(el)).toContain("0 of 1 links written");
    expect(text(el)).toContain("1 link deleted");
    expect(finished).toHaveBeenCalledTimes(1);
    expect(el.closeDialog()).toBe(true);
  });

  it("does not start another device after stop", async () => {
    backend.add(A, [rec({})]);
    backend.add(C, [rec({})]);
    const el = await open([link(A, B), link(C, B)], "delete");
    button(el, "Delete")!.click();
    await vi.advanceTimersByTimeAsync(1000);
    button(el, "Stop")!.click();
    await vi.advanceTimersByTimeAsync(30000);
    await el.updateComplete;
    expect(backend.writes.some((call) => call.endsWith(C))).toBe(false);
    expect(text(el)).toContain("1 link deleted");
    expect(text(el)).toContain("Stopped before this device");
  });

  it("ends the run when a device is still being read back at the deadline", async () => {
    backend.add(A, [rec({})], { neverReloads: true });
    backend.add(C, [rec({})]);
    const el = await open([link(A, B), link(C, B)], "delete");
    button(el, "Delete")!.click();
    await vi.advanceTimersByTimeAsync(1300000);
    await el.updateComplete;
    expect(backend.writes.some((call) => call.endsWith(C))).toBe(false);
    expect(text(el)).toContain("still being read");
    expect(text(el)).toContain("Stopped before this device");
    expect(el.closeDialog()).toBe(true);
  });

  it("finishes the current device and closes when the page is left", async () => {
    backend.add(A, [rec({})]);
    backend.add(C, [rec({})]);
    const finished = vi.fn();
    const el = await open([link(A, B), link(C, B)], "delete", finished);
    button(el, "Delete")!.click();
    await vi.advanceTimersByTimeAsync(1000);
    el.remove();
    await vi.advanceTimersByTimeAsync(30000);
    expect(backend.writes).toEqual([`aldb/change ${A}`, `aldb/write ${A}`]);
    expect(backend.devices[A].pending).toEqual([]);
    expect(el._params).toBeUndefined();
    const calls = backend.calls.length;
    await vi.advanceTimersByTimeAsync(1300000);
    expect(backend.calls.length).toBe(calls);
  });
});

describe("broken-links-panel selection", () => {
  const mount = async () => {
    const el = document.createElement("broken-links-panel") as any;
    el.hass = backend.hass();
    el.insteon = insteon;
    el._broken_links = [link(A, B), link(C, B, {}, "target_db_not_loaded")];
    document.body.appendChild(el);
    await el.updateComplete;
    return el;
  };

  it("lets only verified links be selected", async () => {
    const el = await mount();
    const table = el.shadowRoot.querySelector("hass-tabs-subpage-data-table");
    expect(table.hasAttribute("selectable")).toBe(true);
    expect(table.data.map((row: any) => row.selectable)).toEqual([true, false]);
    expect(new Set(table.data.map((row: any) => row.id)).size).toBe(2);
  });

  it("opens the dialog with the selected links", async () => {
    const el = await mount();
    const shown = vi.fn();
    el.addEventListener("show-dialog", (ev: any) => shown(ev.detail.dialogParams));
    const table = el.shadowRoot.querySelector("hass-tabs-subpage-data-table");
    expect(button(el, "Delete links")).toBeUndefined();
    table.dispatchEvent(
      new CustomEvent("selection-changed", { detail: { value: [table.data[0].id] } }),
    );
    await el.updateComplete;
    button(el, "Delete links")!.click();
    expect(shown.mock.calls[0][0].action).toBe("delete");
    expect(shown.mock.calls[0][0].links.map((row: any) => row.address)).toEqual([A]);
  });
});
