import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "lit";

const worker = vi.hoisted(() => ({ api: undefined as any }));
// Search and sort run in a web worker; take the functions from it to use the real ones
vi.mock("comlink", () => ({
  expose: (api: unknown) => {
    worker.api = api;
  },
}));
vi.mock("@ha/layouts/hass-tabs-subpage-data-table", () => ({}));
vi.mock("@ha/components/ha-fab", () => ({}));
vi.mock("@ha/components/ha-card", () => ({}));
vi.mock("@ha/components/ha-button-menu", () => ({}));
vi.mock("@ha/common/navigate", () => ({ navigate: vi.fn() }));
vi.mock("@ha/dialogs/generic/show-dialog-box", () => ({ showAlertDialog: vi.fn() }));
vi.mock("../src/insteon-router", () => ({ insteonMainTabs: [] }));

const registry = vi.hoisted(() => ({ update: (_entries: any[]) => {} }));
vi.mock("@ha/data/area_registry", () => ({ subscribeAreaRegistry: vi.fn(() => () => {}) }));
vi.mock("@ha/data/device_registry", () => ({
  subscribeDeviceRegistry: vi.fn((_connection: unknown, callback: (entries: any[]) => void) => {
    registry.update = callback;
    return () => {};
  }),
}));

import "@ha/components/data-table/sort-filter-worker";
import { HaDataTable } from "@ha/components/data-table/ha-data-table";
import { localize } from "../src/localize/localize";
import "../src/insteon-devices-panel";

const entry = (id: string, address: string, name: string, over: object = {}) => ({
  id,
  identifiers: [["insteon", address]],
  model: "2477D (0x01, 0x20)",
  name,
  name_by_user: null,
  area_id: null,
  config_entries: ["entry-1"],
  ...over,
});

const entries = [
  entry("dev-1", "1A.00.01", "Lamp 1"),
  entry("dev-2", "1A.00.02", "Lamp 2"),
  entry("dev-3", "1A.00.03", "Lamp 3"),
];

let statuses: Record<string, string>;
// Like the backend, a subscription only watches the devices known when it starts
let watched: string[];
let mounted: any;

const flush = async (el: any) => {
  await vi.advanceTimersByTimeAsync(0);
  await el.updateComplete;
};

const mount = async (callWS?: (msg: any) => Promise<unknown>) => {
  const el = document.createElement("insteon-devices-panel") as any;
  const unsub = vi.fn(async () => {});
  el.hass = {
    localize: (key: string) => key,
    connection: {
      subscribeMessage: vi.fn(async (callback: (message: any) => void) => {
        el.notify = callback;
        watched = Object.keys(statuses);
        callback({ type: "status", is_loading: false });
        return unsub;
      }),
    },
    callWS: vi.fn(
      callWS ??
        (async (msg: any) => {
          if (!statuses[msg.device_id]) {
            throw new Error("not found");
          }
          return { aldb_status: statuses[msg.device_id] };
        }),
    ),
  };
  el.unsub = unsub;
  el.insteon = {
    config_entry: { entry_id: "entry-1" },
    localize: (key: string, replace?: Record<string, unknown>) => localize("en", key, replace),
  };
  document.body.appendChild(el);
  mounted = el;
  await el.updateComplete;
  registry.update(entries);
  return el;
};

const setStatus = (el: any, id: string, status: string) => {
  statuses[id] = status;
  if (watched.includes(id)) {
    el.notify({ type: "status", is_loading: status === "loading" });
  }
};

const table = (el: any) => el.shadowRoot.querySelector("hass-tabs-subpage-data-table");
const shown = (el: any) =>
  Object.fromEntries(table(el).data.map((row: any) => [row.address, row.link_status]));

describe("insteon-devices-panel link status", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    statuses = { "dev-1": "loaded", "dev-2": "empty", "dev-3": "failed" };
  });

  afterEach(() => {
    mounted?.remove();
    vi.useRealTimers();
  });

  it("shows the status of each device in the words of the device page", async () => {
    const el = await mount();
    await flush(el);
    expect(shown(el)).toEqual({
      "1A.00.01": "Loaded",
      "1A.00.02": "Not loaded",
      "1A.00.03": "Failed to load",
    });
  });

  it("lists the devices before any status has arrived", async () => {
    const el = await mount(() => new Promise(() => {}));
    await flush(el);
    expect(shown(el)).toEqual({
      "1A.00.01": undefined,
      "1A.00.02": undefined,
      "1A.00.03": undefined,
    });
  });

  it("marks a device it cannot read as unknown and keeps the others", async () => {
    delete statuses["dev-2"];
    const el = await mount();
    await flush(el);
    expect(shown(el)).toEqual({
      "1A.00.01": "Loaded",
      "1A.00.02": "Unknown",
      "1A.00.03": "Failed to load",
    });
  });

  it("shows nothing for an X10 device, which has no link database", async () => {
    statuses["dev-x10"] = "loaded";
    const el = await mount();
    registry.update([...entries, entry("dev-x10", "X10.A.01", "Lamp 4")]);
    await vi.advanceTimersByTimeAsync(5000);
    await el.updateComplete;
    expect(shown(el)["X10.A.01"]).toBeUndefined();
    expect(shown(el)["1A.00.01"]).toBe("Loaded");
  });

  it("sorts problems first and searches the shown words", async () => {
    const el = await mount();
    await flush(el);
    const { columns, data } = table(el);
    expect(columns.link_status.sortable).toBe(true);
    const sort = (direction: string) =>
      worker.api
        .sortData([...data], columns.link_status, direction, "link_status", "en")
        .map((row: any) => row.aldb_status);
    expect(sort("asc")).toEqual(["failed", "empty", "loaded"]);
    expect(sort("desc")).toEqual(["loaded", "empty", "failed"]);
    expect(worker.api.filterData(data, columns, "failed").map((row: any) => row.address)).toEqual([
      "1A.00.03",
    ]);
  });

  it("groups by the shown words", async () => {
    const el = await mount();
    await flush(el);
    const { columns, data } = table(el);
    expect(columns.link_status.groupable).toBe(true);
    const dataTable = new HaDataTable() as any;
    dataTable.hass = { localize: (key: string) => key, locale: { language: "en" } };
    const items = dataTable._groupData(
      data,
      dataTable.hass.localize,
      undefined,
      false,
      "link_status",
      undefined,
      [],
      undefined,
      null,
    );
    const lines = items.map((item: any) => {
      if (!item.content) {
        return item.address;
      }
      const header = document.createElement("div");
      render(item.content, header);
      return header.textContent!.trim();
    });
    expect(lines).toEqual([
      "Failed to load",
      "1A.00.03",
      "Loaded",
      "1A.00.01",
      "Not loaded",
      "1A.00.02",
    ]);
  });

  it("colours the chip like the device page", async () => {
    const el = await mount();
    await flush(el);
    const cell = document.createElement("div");
    document.body.appendChild(cell);
    const { template } = table(el).columns.link_status;
    const kinds: string[] = [];
    for (const aldb_status of ["loaded", "loading", "partial", "empty", "failed", "unknown"]) {
      render(template({ aldb_status, link_status: "x" }), cell);
      const chip = cell.querySelector("insteon-link-status-chip") as any;
      // eslint-disable-next-line no-await-in-loop
      await chip.updateComplete;
      kinds.push(chip.shadowRoot.querySelector(".chip").className.trim());
    }
    expect(kinds).toEqual(["chip ok", "chip warn", "chip warn", "chip bad", "chip bad", "chip"]);
  });

  it("reads all devices at most once per interval while databases load", async () => {
    const el = await mount();
    await flush(el);
    expect(el.hass.callWS).toHaveBeenCalledTimes(3);
    statuses["dev-2"] = "loaded";
    for (let i = 0; i < 20; i += 1) {
      el.notify({ type: "status", is_loading: true });
    }
    await vi.advanceTimersByTimeAsync(5000);
    await el.updateComplete;
    expect(el.hass.callWS).toHaveBeenCalledTimes(6);
    expect(shown(el)["1A.00.02"]).toBe("Loaded");
  });

  it("reads nothing again when the registry changes without a new device", async () => {
    const el = await mount();
    await flush(el);
    registry.update([...entries]);
    registry.update(entries.slice(1));
    await vi.advanceTimersByTimeAsync(20000);
    expect(el.hass.callWS).toHaveBeenCalledTimes(3);
    expect(el.hass.connection.subscribeMessage).toHaveBeenCalledTimes(1);
  });

  it("follows a device that is added later until its database is loaded", async () => {
    const el = await mount();
    await flush(el);
    statuses["dev-4"] = "empty";
    registry.update([...entries, entry("dev-4", "1A.00.04", "Lamp 4")]);
    await vi.advanceTimersByTimeAsync(5000);
    await el.updateComplete;
    expect(shown(el)["1A.00.04"]).toBe("Not loaded");
    setStatus(el, "dev-4", "loading");
    await vi.advanceTimersByTimeAsync(5000);
    await el.updateComplete;
    expect(shown(el)["1A.00.04"]).toBe("Loading");
    const calls = el.hass.callWS.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60000);
    expect(el.hass.callWS).toHaveBeenCalledTimes(calls);
    setStatus(el, "dev-4", "loaded");
    await vi.advanceTimersByTimeAsync(5000);
    await el.updateComplete;
    expect(shown(el)["1A.00.04"]).toBe("Loaded");
    expect(el.unsub).toHaveBeenCalledTimes(1);
  });

  it("still lists devices and statuses when the notification is refused", async () => {
    const el = document.createElement("insteon-devices-panel") as any;
    el.hass = {
      localize: (key: string) => key,
      connection: { subscribeMessage: vi.fn(async () => Promise.reject(new Error("unknown"))) },
      callWS: vi.fn(async () => ({ aldb_status: "loaded" })),
    };
    el.insteon = {
      config_entry: { entry_id: "entry-1" },
      localize: (key: string) => localize("en", key),
    };
    document.body.appendChild(el);
    mounted = el;
    await el.updateComplete;
    registry.update(entries);
    await flush(el);
    expect(shown(el)["1A.00.01"]).toBe("Loaded");
  });

  it("stops listening and reading when the page is left", async () => {
    const el = await mount();
    await flush(el);
    el.notify({ type: "status", is_loading: true });
    el.remove();
    el.notify({ type: "unsubscribed" });
    await vi.advanceTimersByTimeAsync(20000);
    expect(el.unsub).toHaveBeenCalledTimes(1);
    expect(el.hass.callWS).toHaveBeenCalledTimes(3);
    expect(el.hass.connection.subscribeMessage).toHaveBeenCalledTimes(1);
  });
});
