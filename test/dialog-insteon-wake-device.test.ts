import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@ha/components/ha-alert", () => ({}));
vi.mock("@ha/components/ha-button", () => ({}));
vi.mock("@ha/components/ha-dialog-footer", () => ({}));
vi.mock("@ha/components/ha-spinner", () => ({}));
vi.mock("@ha/components/ha-wa-dialog", () => ({}));

import type { AldbNotification, ALDBRecord } from "../src/data/device";
import "../src/device/dialog-insteon-wake-device";
import type { WakeAction } from "../src/device/wake-device";
import { localize } from "../src/localize/localize";

const MODEM = "11.11.11";
const LAMP = "33.33.33";

const rec = (over: Partial<ALDBRecord>): ALDBRecord => ({
  mem_addr: 0x0fff,
  in_use: true,
  is_controller: true,
  highwater: false,
  group: 1,
  target: LAMP,
  target_name: "",
  data1: 3,
  data2: 0,
  data3: 1,
  dirty: false,
  ...over,
});

const remote = {
  name: "Remote A",
  address: "22.22.22",
  is_battery: true,
  aldb_status: "loaded",
  cat: 0x00,
  subcat: 0x1a,
  buttons: { 1: "a", 2: "b" },
};

const setup = async (action: WakeAction, device: object = remote, records: ALDBRecord[] = []) => {
  const backend = {
    device: device as Record<string, unknown>,
    records,
    log: [] as string[],
    notify: undefined as undefined | ((message: AldbNotification) => void),
  };
  const unsub = vi.fn(async () => {});
  const hass = {
    localize: (key: string) => key,
    devices: {
      modem: { id: "modem", identifiers: [["insteon", MODEM]], via_device_id: null },
      dev: { id: "dev", identifiers: [["insteon", "22.22.22"]], via_device_id: "modem" },
    },
    callWS: vi.fn(async (msg: { type: string }) => {
      backend.log.push(msg.type);
      return msg.type === "insteon/device/get" ? backend.device : backend.records;
    }),
    connection: {
      subscribeMessage: vi.fn(async (callback: (message: AldbNotification) => void) => {
        backend.log.push("subscribe");
        backend.notify = callback;
        return unsub;
      }),
    },
  };
  const start = vi.fn(async (): Promise<unknown> => {
    backend.log.push("start");
    return undefined;
  });
  const failed = vi.fn();
  const el = document.createElement("dialog-insteon-wake-device") as any;
  document.body.appendChild(el);
  const params = {
    hass,
    insteon: { localize: (key: string, args?: any) => localize("en", key, args) },
    deviceId: "dev",
    action,
    start,
    failed,
  };
  const text = async () => {
    await el.updateComplete;
    return (el.shadowRoot!.textContent as string).replace(/\s+/g, " ");
  };
  const alert = async () => {
    await el.updateComplete;
    return el.shadowRoot!.querySelector("ha-alert")?.getAttribute("alert-type");
  };
  const send = async (...messages: (boolean | "record")[]) => {
    messages.forEach((message) =>
      backend.notify!(
        message === "record"
          ? { type: "record_loaded" }
          : { type: "status_changed", is_loading: message },
      ),
    );
    await vi.advanceTimersByTimeAsync(1100);
  };
  // The real dialog reports this after its closing animation
  const closed = async () => {
    el.shadowRoot!.querySelector("ha-wa-dialog")!.dispatchEvent(new CustomEvent("closed"));
    await el.updateComplete;
  };
  return { el, closed, hass, backend, unsub, start, failed, params, text, alert, send };
};

describe("dialog-insteon-wake-device", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = "";
  });

  it.each([
    ["a Mini Remote", { cat: 0x00, subcat: 0x1a }, "Hold the Set button until the light blinks"],
    ["a leak sensor", { cat: 0x10, subcat: 0x08 }, "for about three seconds"],
    ["a motion sensor", { cat: 0x10, subcat: 0x01 }, "Check its manual"],
    ["a door sensor", { cat: 0x10, subcat: 0x11 }, "Check its manual"],
    ["an older RemoteLinc", { cat: 0x00, subcat: 0x05 }, "Check its manual"],
    ["an unknown device", { cat: null, subcat: null }, "Check its manual"],
  ])("says how to wake %s", async (_kind, product, expected) => {
    const { el, params, text } = await setup("load", { ...remote, ...product });
    await el.showDialog(params);
    expect(await text()).toContain(expected);
    expect(await text()).toContain("Waiting for the device to wake up");
  });

  it("follows the device before it sends the request", async () => {
    const { el, params, backend } = await setup("write");
    await el.showDialog(params);
    expect(backend.log).toEqual(["insteon/device/get", "subscribe", "insteon/aldb/get", "start"]);
  });

  it("shows working and done while the links are read", async () => {
    const { el, params, text, alert, send } = await setup("load");
    await el.showDialog(params);
    await send(true, "record");
    expect(await text()).toContain("The device is awake");
    expect(await alert()).toBeUndefined();
    await send("record", false);
    expect(await alert()).toBe("success");
    expect(await text()).toContain("Links were read from the device");
  });

  it("does not report success when the links were only partly read", async () => {
    const { el, params, backend, alert, send } = await setup("load");
    await el.showDialog(params);
    backend.device = { ...remote, aldb_status: "partial" };
    await send(true, "record", false);
    expect(await alert()).toBe("warning");
    backend.device = remote;
    await send(true, "record", false);
    expect(await alert()).toBe("success");
  });

  it("does not report success when the old links were restored", async () => {
    const { el, params, alert, send } = await setup("load");
    await el.showDialog(params);
    await send(true, "record", false, "record", false);
    expect(await alert()).toBe("warning");
  });

  it("does not report a result when it can't be checked", async () => {
    const { el, params, hass, alert, send } = await setup("load");
    await el.showDialog(params);
    hass.callWS.mockRejectedValue(new Error("lost"));
    await send(true, false);
    expect(await alert()).toBe("warning");
  });

  const added = rec({ mem_addr: -1, group: 2, dirty: true });
  const removed = rec({ in_use: false, dirty: true });
  const changed = rec({ data1: 1, dirty: true });

  it.each([
    ["new link", added, [], [rec({ mem_addr: 0x0ff7, group: 2 })]],
    ["removed link", removed, [rec({})], [rec({ in_use: false })]],
    ["reused record", removed, [rec({})], [rec({ target: "44.44.44" })]],
    ["changed link", changed, [rec({})], [rec({ data1: 1 })]],
  ])("reports a written %s only when it is on the device", async (_name, change, old, written) => {
    const { el, params, backend, alert, send } = await setup("write", remote, [change]);
    await el.showDialog(params);
    // The reload cleared the pending change, but it was never written
    backend.records = old;
    await send(true, "record", false);
    expect(await alert()).toBe("warning");
    backend.records = [change];
    await send(true, "record", false);
    expect(await alert()).toBe("warning");
    backend.records = written;
    await send("record", true, "record", false);
    expect(await alert()).toBe("success");
  });

  it("reports the default links only when the device has them", async () => {
    const { el, params, backend, alert, send } = await setup("add_default_links");
    await el.showDialog(params);
    const links = [
      rec({ is_controller: false, group: 0, target: MODEM }),
      rec({ group: 1, target: MODEM }),
    ];
    backend.records = links;
    await send(true, "record", false);
    expect(await alert()).toBe("warning");
    backend.records = [...links, rec({ group: 2, target: MODEM })];
    await send(true, "record", false);
    expect(await alert()).toBe("success");
  });

  // What pyinsteon reports in the simulated cases S1 to S10. "send" is the moment of the request.
  const links = [
    rec({ is_controller: false, group: 0, target: MODEM }),
    rec({ group: 1, target: MODEM }),
    rec({ group: 2, target: MODEM }),
  ];
  const T = true;
  const F = false;
  const NEW = rec({ mem_addr: 0x0ff7, group: 2 });
  const L = "loaded";
  const E = "empty";
  it.each<
    [string, WakeAction, string, ["send" | boolean, string, ALDBRecord[], (string | undefined)?][]]
  >([
    [
      "S1",
      "load",
      L,
      [
        ["send", L, []],
        [T, "loading", []],
        [F, L, [], "success"],
      ],
    ],
    [
      "S3",
      "load",
      E,
      [
        ["send", E, []],
        [T, "loading", []],
        [F, E, [], "warning"],
      ],
    ],
    [
      "S4",
      "write",
      L,
      [
        ["send", L, []],
        [T, "loading", []],
        [F, L, [NEW], "success"],
      ],
    ],
    [
      "S5",
      "write",
      L,
      [
        ["send", L, []],
        [T, "loading", []],
        [F, E, []],
        [F, L, [], "warning"],
      ],
    ],
    [
      "S6",
      "add_default_links",
      E,
      [
        ["send", E, []],
        [T, "loading", []],
        [F, L, [links[1]]],
        [T, "loading", links],
        [F, L, links, "success"],
      ],
    ],
    [
      "S7",
      "add_default_links",
      L,
      [
        ["send", L, []],
        [T, "loading", links],
        [F, L, links, "success"],
      ],
    ],
    [
      "S8",
      "add_default_links",
      E,
      [
        ["send", E, []],
        [T, "loading", []],
        [F, E, []],
        [T, "loading", []],
        [F, E, [], "warning"],
      ],
    ],
    [
      "S9",
      "write",
      "loading",
      [
        ["send", "loading", []],
        [F, L, []],
        [T, "loading", []],
        [F, L, [NEW], "success"],
      ],
    ],
    [
      "S9 with the end of the load before the request",
      "write",
      "loading",
      [
        [F, L, []],
        ["send", L, []],
        [T, "loading", []],
        [F, L, [NEW], "success"],
      ],
    ],
    [
      "S9 with the start of the load before the request",
      "write",
      "loading",
      [
        [T, "loading", []],
        ["send", "loading", []],
        [F, L, []],
        [T, "loading", []],
        [F, L, [NEW], "success"],
      ],
    ],
    [
      "S10",
      "load",
      "loading",
      [
        ["send", "loading", []],
        [F, L, []],
        [T, "loading", []],
        [F, L, [], "success"],
      ],
    ],
    [
      "default links that fail after an earlier load",
      "add_default_links",
      "loading",
      [
        ["send", "loading", []],
        [F, L, []],
        [T, "loading", []],
        [F, L, [], "warning"],
      ],
    ],
  ])("decides only at the end of its own request: %s", async (_name, action, status, steps) => {
    const { el, params, backend, hass, alert, send } = await setup(
      action,
      { ...remote, aldb_status: status },
      action === "write" ? [added] : [],
    );
    // Holds the last answer back, so that messages can arrive before the request is sent
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const answer = hass.callWS.getMockImplementation()!;
    let first = true;
    hass.callWS.mockImplementation(async (msg) => {
      if (msg.type === "insteon/aldb/get" && first) {
        first = false;
        const records = backend.records;
        await held;
        return records;
      }
      return answer(msg);
    });
    const shown = el.showDialog(params);
    await vi.advanceTimersByTimeAsync(0);
    for (const [step, newStatus, records, expected] of steps) {
      backend.device = { ...remote, aldb_status: newStatus };
      backend.records = records;
      if (step === "send") {
        release();
        await shown;
      } else if (action === "write" && newStatus === E) {
        // The failed read and the restored links are reported at the same moment
        backend.notify!({ type: "status_changed", is_loading: step });
      } else {
        await send(step);
      }
      expect(await alert()).toBe(expected);
    }
  });

  it("claims no result for default links when the modem is not known", async () => {
    const { el, params, hass, start, alert, text } = await setup("add_default_links");
    hass.devices = { dev: { ...hass.devices.dev, via_device_id: null } } as any;
    await el.showDialog(params);
    expect(start).toHaveBeenCalledOnce();
    expect(hass.connection.subscribeMessage).not.toHaveBeenCalled();
    expect(await alert()).toBe("info");
    expect(await text()).toContain("can't check whether that worked");
  });

  it("checks a changed link at its own address", async () => {
    const twin = rec({ mem_addr: 0x0ff7, data1: 1 });
    const { el, params, backend, alert, send } = await setup("write", remote, [changed, twin]);
    await el.showDialog(params);
    backend.records = [rec({}), twin];
    await send(true, false);
    expect(await alert()).toBe("warning");
    backend.records = [rec({ data1: 1 }), twin];
    await send(true, false);
    expect(await alert()).toBe("success");
  });

  it("puts the focus on the instructions, which stay focused when the status changes", async () => {
    const { el, params, send } = await setup("load");
    await el.showDialog(params);
    await el.updateComplete;
    el.shadowRoot!.querySelector("ha-wa-dialog")!.dispatchEvent(new CustomEvent("after-show"));
    const focused = el.shadowRoot!.activeElement;
    const name = el.shadowRoot!.getElementById(focused.getAttribute("aria-labelledby"));
    expect(name.textContent).toContain("Hold the Set button");
    await send(true);
    expect(el.shadowRoot!.activeElement).toBe(focused);
  });

  it.each(["load_properties", "write_properties"] as const)(
    "claims no result for %s",
    async (action) => {
      const { el, params, hass, start, alert, text } = await setup(action);
      await el.showDialog(params);
      expect(start).toHaveBeenCalledOnce();
      expect(hass.connection.subscribeMessage).not.toHaveBeenCalled();
      expect(await alert()).toBe("info");
      expect(await text()).toContain("doesn't report when this finishes");
    },
  );

  it.each(["write", "write_properties"] as const)(
    "warns not to discard the changes while %s waits",
    async (action) => {
      const { el, params, text } = await setup(action);
      await el.showDialog(params);
      expect(await text()).toContain("Don't discard them");
    },
  );

  it("still sends the request when it is closed right away", async () => {
    const { el, closed, params, hass, start, unsub } = await setup("write");
    const reported = vi.fn();
    el.addEventListener("dialog-closed", reported);
    const shown = el.showDialog(params);
    await el.updateComplete;
    el.closeDialog();
    await closed();
    await shown;
    expect(start).toHaveBeenCalledOnce();
    expect(unsub).toHaveBeenCalledTimes(hass.connection.subscribeMessage.mock.calls.length);
    expect(reported).toHaveBeenCalledOnce();
    expect(el.shadowRoot!.querySelector("ha-wa-dialog")).toBeNull();
  });

  it("stops following when it is closed", async () => {
    const { el, closed, params, hass, unsub, send } = await setup("load");
    await el.showDialog(params);
    await send(true);
    await closed();
    await send(false);
    expect(unsub).toHaveBeenCalledOnce();
    expect(hass.callWS).toHaveBeenCalledTimes(2);
    expect(el.shadowRoot!.querySelector("ha-wa-dialog")).toBeNull();
  });

  it("stops following when it is done, so a later read can't change the result", async () => {
    const { el, params, unsub, alert, send } = await setup("load");
    await el.showDialog(params);
    await send(true, false);
    expect(await alert()).toBe("success");
    expect(unsub).toHaveBeenCalledOnce();
    await send(true, false, false);
    expect(await alert()).toBe("success");
  });

  it("shows nothing of an earlier device", async () => {
    const first = await setup("load");
    await first.el.showDialog(first.params);
    const second = await setup("load", { ...remote, name: "Remote B" });
    await first.el.showDialog(second.params);
    await first.send(true, false);
    expect(await first.alert()).toBeUndefined();
    expect(await first.text()).toContain("Waiting for the device to wake up");
    expect(first.unsub).toHaveBeenCalledOnce();
  });

  it("explains how to wake the device again only when that helps", async () => {
    const load = await setup("load", { ...remote, aldb_status: "partial" });
    await load.el.showDialog(load.params);
    await load.send(true);
    expect(await load.text()).not.toContain("Hold the Set button");
    await load.send(false);
    expect(await load.text()).toContain("Hold the Set button");
    const write = await setup("write", remote, [added]);
    await write.el.showDialog(write.params);
    write.backend.records = [];
    await write.send(true, false);
    expect(await write.text()).not.toContain("Hold the Set button");
    expect(await write.text()).not.toContain("Don't discard them");
  });

  it("tells when the request was refused", async () => {
    const { el, params, start, failed, unsub, alert, text } = await setup("write");
    start.mockRejectedValue(new Error("refused"));
    await el.showDialog(params);
    expect(await alert()).toBe("error");
    expect(await text()).not.toContain("keeps running in the background");
    expect(failed).toHaveBeenCalledOnce();
    expect(unsub).toHaveBeenCalledOnce();
  });
});
