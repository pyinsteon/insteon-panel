import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "lit";

const worker = vi.hoisted(() => ({ api: undefined as any }));
// Search and sort run in a web worker; take the functions from it to use the real ones
vi.mock("comlink", () => ({
  expose: (api: unknown) => {
    worker.api = api;
  },
}));
vi.mock("@ha/components/ha-spinner", () => ({}));
vi.mock("@ha/components/search-input", () => ({}));
vi.mock("@ha/components/data-table/ha-data-table", () => ({}));

import "@ha/components/data-table/sort-filter-worker";
import type { ALDBRecord } from "../src/data/device";
import type { InsteonDevice } from "../src/data/insteon";
import "../src/device/aldb/insteon-aldb-data-table";
import en from "../src/localize/languages/en.json";

const localize = (key: string, replace: Record<string, unknown> = {}): string => {
  const text = key.split(".").reduce((node: any, part) => node?.[part], en) as string;
  return text.replace(/\{(\w+)\}/g, (_match, name) => String(replace[name]));
};

const record = (mem_addr: number, values: Partial<ALDBRecord> = {}): ALDBRecord => ({
  mem_addr,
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

const dimmer: InsteonDevice = {
  name: "Dimmer",
  address: "44.55.66",
  is_battery: false,
  aldb_status: "loaded",
  cat: 0x01,
  subcat: 0x20,
  buttons: { 1: "dimmable_light" },
};

const records = [
  record(4095, { is_controller: true, group: 5, target: "77.88.99", target_name: "Modem" }),
  record(4087),
  record(4079, { target: "AA.BB.CC", target_name: "Lamp 4", data1: 255, data2: 31 }),
  record(4071, { target: "DD.EE.FF", target_name: "", group: 23, data1: 0, data2: 12 }),
];

const hass = {
  localize: (key: string) => key,
  language: "en",
  translationMetadata: { translations: {} },
};

const mount = async (props: Record<string, unknown> = {}) => {
  const el = document.createElement("insteon-aldb-data-table") as any;
  Object.assign(el, { hass, insteon: { localize }, device: dimmer, records }, props);
  document.body.appendChild(el);
  await el.updateComplete;
  return el.shadowRoot.querySelector("ha-data-table") as any;
};

const cell = (table: any, column: string, mem_addr: number): string => {
  const row = table.data.find((item: any) => item.mem_addr === mem_addr);
  const definition = table.columns[column];
  const target = document.createElement("div");
  render(definition.template ? definition.template(row) : row[column], target);
  return target.textContent!.replace(/\s+/g, " ").trim();
};

const search = async (table: any, text: string): Promise<number[]> => {
  table
    .querySelector("search-input")
    .dispatchEvent(new CustomEvent("value-changed", { detail: { value: text } }));
  await table.getRootNode().host.updateComplete;
  return worker.api
    .filterData(table.data, table.columns, table.filter)
    .map((row: any) => row.mem_addr);
};

const sort = (table: any, column: string, direction: "asc" | "desc"): number[] =>
  worker.api
    .sortData([...table.data], table.columns[column], direction, column, "en")
    .map((row: any) => row.mem_addr);

describe("ALDB table", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  for (const narrow of [false, true]) {
    describe(narrow ? "narrow" : "wide", () => {
      it("searches the name, address, group and mode", async () => {
        const table = await mount({ narrow });
        expect(await search(table, "lamp")).toEqual([4079]);
        expect(await search(table, "aa.bb.cc")).toEqual([4079]);
        expect(await search(table, "23")).toEqual([4071]);
        expect(await search(table, "controller")).toEqual([4095]);
        expect(await search(table, "responder keypad")).toEqual([4087]);
        expect(await search(table, "thermostat")).toEqual([]);
      });

      it("finds an address that is typed without dots", async () => {
        const table = await mount({ narrow });
        expect(await search(table, "aabbcc")).toEqual([4079]);
        expect(await search(table, "AABBCC responder")).toEqual([4079]);
        expect(await search(table, "aabbcc controller")).toEqual([]);
        expect(await search(table, "")).toHaveLength(records.length);
      });

      it("shows the level column only for devices that can have a level", async () => {
        const modem = { ...dimmer, cat: 0x03, subcat: 0x15, buttons: {} };
        expect((await mount({ narrow })).columns).toHaveProperty("level");
        expect((await mount({ narrow, device: modem })).columns).not.toHaveProperty("level");
      });

      it("sorts by level with links without a level last", async () => {
        const table = await mount({ narrow });
        expect(sort(table, "level", "asc")).toEqual([4071, 4087, 4079, 4095]);
        expect(sort(table, "level", "desc")).toEqual([4079, 4087, 4071, 4095]);
      });

      it("keeps the record address as the row id", async () => {
        const table = await mount({ narrow });
        expect(table.id).toBe("mem_addr");
        expect(table.data.map((row: any) => row.mem_addr)).toEqual([4095, 4087, 4079, 4071]);
      });
    });
  }

  it("does not find more for text that only looks like an address without dots", async () => {
    const table = await mount({
      records: [
        record(4095, { target: "11.22.33", target_name: "Facade" }),
        record(4087, { target: "FA.CA.DD", target_name: "Lamp 4" }),
      ],
    });
    // "12" and "23" are in 112233, but not in 11.22.33
    expect(await search(table, "12")).toEqual([]);
    expect(await search(table, "23")).toEqual([]);
    expect(await search(table, "facade")).toEqual([4095]);
  });

  it("names the ramp rate for screen readers", async () => {
    const table = await mount();
    const target = document.createElement("div");
    render(table.columns.level.template(table.data[1]), target);
    expect(target.querySelector("[aria-label]")!.getAttribute("aria-label")).toBe(
      "Ramp rate: 0.5 s",
    );
  });

  it("shows the level and ramp rate of responder links", async () => {
    const table = await mount();
    expect(cell(table, "level", 4087)).toBe("75% 0.5 s");
    expect(cell(table, "level", 4095)).toBe("");
  });

  it("shows on and off for a relay", async () => {
    const relay = { ...dimmer, cat: 0x02, subcat: 0x2a, buttons: { 1: "on_off_switch" } };
    const table = await mount({ device: relay });
    expect(cell(table, "level", 4087)).toBe("On");
    expect(cell(table, "level", 4071)).toBe("Off");
  });

  it("fills in the levels when the device arrives after the records", async () => {
    const table = await mount({ device: undefined });
    expect(table.columns).not.toHaveProperty("level");
    const el = document.querySelector("insteon-aldb-data-table") as any;
    el.device = dimmer;
    await el.updateComplete;
    expect(cell(table, "level", 4087)).toBe("75% 0.5 s");
  });

  it("puts the address and the pending state under the name when narrow", async () => {
    const table = await mount({
      narrow: true,
      records: [
        ...records,
        record(-1, { dirty: true }),
        record(4063, { in_use: false, target: "00.00.00", target_name: "" }),
      ],
    });
    expect(cell(table, "name", 4087)).toBe("Keypad C 11.22.33");
    expect(cell(table, "name", 4071)).toBe("DD.EE.FF");
    expect(cell(table, "name", -1)).toBe("Keypad C 11.22.33 · Modified");
    expect(cell(table, "name", 4063)).toBe("00.00.00 Not in use");
    expect(cell(table, "level", 4087)).toBe("75% 0.5 s");
  });

  it("says that the database is not loaded only when there are no records", async () => {
    expect((await mount({ records: [] })).noDataText).toBe(localize("aldb.no_data"));
    expect((await mount({ records: undefined })).noDataText).toBe(localize("aldb.no_data"));
    expect((await mount({ records: [], isLoading: true })).noDataText).toBe("");
    // The table falls back to its own "No data" when a search finds nothing
    expect((await mount()).noDataText).toBe("");
  });
});
