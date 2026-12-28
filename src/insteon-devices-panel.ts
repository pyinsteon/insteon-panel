import { mdiPlus } from "@mdi/js";
import type { UnsubscribeFunc } from "home-assistant-js-websocket";
import type { TemplateResult } from "lit";
import { html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators";
import memoizeOne from "memoize-one";
import type {
  DataTableColumnContainer,
  DataTableRowData,
  RowClickedEvent,
} from "@ha/components/data-table/ha-data-table";
import "@ha/components/ha-fab";
import "@ha/components/ha-card";
import "@ha/components/ha-button-menu";
import "@ha/layouts/hass-tabs-subpage-data-table";
import type { HomeAssistant, Route } from "@ha/types";
import type { DeviceRegistryEntry } from "@ha/data/device_registry";
import { subscribeDeviceRegistry } from "@ha/data/device_registry";
import type { Insteon } from "./data/insteon";
import { fetchInsteonDevice, subscribeAllAldbStatus } from "./data/device";
import "./device/link-status-chip";
import { navigate } from "@ha/common/navigate";
import type { HASSDomEvent } from "@ha/common/dom/fire_event";
import { throttle } from "@ha/common/util/throttle";
import type { AreaRegistryEntry } from "@ha/data/area_registry";
import { subscribeAreaRegistry } from "@ha/data/area_registry";
import { showInsteonAddDeviceDialog } from "./device/show-dialog-insteon-add-device";
import { showInsteonAddingDeviceDialog } from "./device/show-dialog-adding-device";
import { showDeviceAddX10Dialog } from "./device/show-dialog-device-add-x10";
import { insteonMainTabs } from "./insteon-router";
import { showAlertDialog } from "@ha/dialogs/generic/show-dialog-box";

interface DeviceRowData extends DataTableRowData {
  id: string;
  name: string;
  address: string;
  description: string;
  model: string;
  area: string;
  aldb_status?: string;
  link_status?: string;
  link_status_order?: number;
}

const LINK_STATUS_REFRESH_MS = 5000;

// Sorting ascending lists the devices that need attention first.
const LINK_STATUS_ORDER = ["failed", "empty", "partial", "unknown", "loading", "loaded"];

@customElement("insteon-devices-panel")
export class InsteonDevicesPanel extends LitElement {
  @property({ attribute: false }) public hass!: HomeAssistant;

  @property({ type: Object }) public insteon!: Insteon;

  @property({ type: Object }) public route!: Route;

  @property({ type: Boolean }) public narrow = false;

  @property({ type: Array }) private _devices: DeviceRegistryEntry[] = [];

  @state() private _linkStatus: Record<string, string> = {};

  private _areas: AreaRegistryEntry[] = [];

  private _unsubs?: UnsubscribeFunc[];

  private _linkStatusSubscription?: Promise<UnsubscribeFunc | undefined>;

  public firstUpdated(changedProperties) {
    super.firstUpdated(changedProperties);

    if (!this.hass || !this.insteon) {
      return;
    }
    if (!this._unsubs) {
      this._getDevices();
    }
  }

  public updated(changedProperties) {
    super.updated(changedProperties);

    if (!this.hass || !this.insteon) {
      return;
    }
    if (!this._unsubs) {
      this._getDevices();
    }
  }

  public disconnectedCallback() {
    super.disconnectedCallback();
    if (this._unsubs) {
      while (this._unsubs.length) {
        this._unsubs.pop()!();
      }
      this._unsubs = undefined;
    }
    this._refreshLinkStatus.cancel();
  }

  private _getDevices() {
    if (!this.insteon || !this.hass) {
      return;
    }

    this._unsubs = [
      () => this._unsubscribeLinkStatus(),
      subscribeAreaRegistry(this.hass.connection, (areas) => {
        this._areas = areas;
      }),
      subscribeDeviceRegistry(this.hass.connection, (entries) => {
        const known = new Set(this._devices.map((device) => device.id));
        this._devices = entries.filter(
          (device) =>
            device.config_entries &&
            device.config_entries.includes(this.insteon.config_entry.entry_id),
        );
        if (
          !this._linkStatusSubscription ||
          this._devices.some((device) => !known.has(device.id))
        ) {
          this._subscribeLinkStatus();
        }
      }),
    ];
  }

  // The backend only watches the devices it knows when subscribing, so this is called
  // again for a new device. It always sends one status message, which starts the first read.
  private _subscribeLinkStatus() {
    this._unsubscribeLinkStatus();
    this._linkStatusSubscription = subscribeAllAldbStatus(this.hass, (message) => {
      if (message.type === "status") {
        this._refreshLinkStatus();
      }
    }).catch(() => {
      this._refreshLinkStatus();
      return undefined;
    });
  }

  private _unsubscribeLinkStatus() {
    this._linkStatusSubscription?.then((unsub) => unsub?.()).catch(() => undefined);
    this._linkStatusSubscription = undefined;
  }

  // The status message does not say which device changed, so all are read again,
  // at most once per interval. The backend answers from memory.
  private _refreshLinkStatus = throttle(async () => {
    const statuses = await Promise.all(
      this._devices.map(async ({ id }): Promise<[string, string]> => {
        try {
          return [id, (await fetchInsteonDevice(this.hass, id)).aldb_status];
        } catch (_err) {
          return [id, "unknown"];
        }
      }),
    );
    if (this.isConnected) {
      this._linkStatus = Object.fromEntries(statuses);
    }
  }, LINK_STATUS_REFRESH_MS);

  private _columns = memoizeOne(
    (): DataTableColumnContainer => ({
      name: {
        title: this.insteon.localize("devices.fields.name"),
        sortable: true,
        filterable: true,
        direction: "asc",
        showNarrow: true,
      },
      address: {
        title: this.insteon.localize("devices.fields.address"),
        minWidth: "90px",
        sortable: true,
        filterable: true,
        direction: "asc",
        showNarrow: true,
      },
      description: {
        title: this.insteon.localize("devices.fields.description"),
        sortable: true,
        filterable: true,
        direction: "asc",
        showNarrow: false,
      },
      model: {
        title: this.insteon.localize("devices.fields.model"),
        sortable: true,
        filterable: true,
        direction: "asc",
        showNarrow: false,
      },
      area: {
        title: this.insteon.localize("devices.fields.area"),
        sortable: true,
        filterable: true,
        groupable: true,
        direction: "asc",
        showNarrow: false,
      },
      link_status: {
        title: this.insteon.localize("devices.fields.link_status"),
        template: (device: DeviceRowData) =>
          device.link_status
            ? html`<insteon-link-status-chip
                .status=${device.aldb_status}
                .label=${device.link_status}
              ></insteon-link-status-chip>`
            : nothing,
        valueColumn: "link_status_order",
        minWidth: "160px",
        sortable: true,
        filterable: true,
        groupable: true,
        direction: "asc",
        showNarrow: true,
      },
    }),
  );

  private _insteonDevices = memoizeOne(
    (devices: DeviceRegistryEntry[], linkStatus: Record<string, string>) => {
      const areaLookup: { [areaId: string]: AreaRegistryEntry } = {};
      for (const area of this._areas) {
        areaLookup[area.area_id] = area;
      }

      const insteonDevices: DeviceRowData[] = devices.map((device) => {
        const identifier = device.identifiers.find((ident) => ident[0] === "insteon");
        const address = identifier ? identifier[1] : "";
        const name = device.name || "";
        const description = name.endsWith(address)
          ? name.substring(0, name.length - address.length).trim()
          : name;
        // X10 devices have no link database, but the backend calls it loaded.
        const aldbStatus = address.startsWith("X10") ? undefined : linkStatus[device.id];
        const deviceRowdata: DeviceRowData = {
          id: device.id,
          name: device.name_by_user || device.name || "No device name",
          address,
          description,
          model: device.model || "",
          area: device.area_id ? areaLookup[device.area_id].name : "",
          aldb_status: aldbStatus,
          link_status: aldbStatus && this.insteon.localize("aldb.status." + aldbStatus),
          link_status_order: aldbStatus ? LINK_STATUS_ORDER.indexOf(aldbStatus) : undefined,
        };
        return deviceRowdata;
      });
      return insteonDevices;
    },
  );

  protected render(): TemplateResult | void {
    return html`
      <hass-tabs-subpage-data-table
        .hass=${this.hass}
        .narrow=${this.narrow}
        .tabs=${insteonMainTabs}
        .route=${this.route}
        .data=${this._insteonDevices(this._devices, this._linkStatus)}
        .columns=${this._columns()}
        @row-click=${this._handleRowClicked}
        clickable
        .localizeFunc=${this.hass.localize}
        .mainPage=${true}
        .hasFab=${true}
      >
        <ha-fab
          slot="fab"
          .label=${this.insteon.localize("devices.add_device")}
          extended
          @click=${this._addDevice}
        >
          <ha-svg-icon slot="icon" .path=${mdiPlus}></ha-svg-icon>
        </ha-fab>
      </hass-tabs-subpage-data-table>
    `;
  }

  private async _addDevice(): Promise<void> {
    showInsteonAddDeviceDialog(this, {
      hass: this.hass,
      insteon: this.insteon,
      title: this.insteon.localize("device.actions.add"),
      callback: async (address, multiple, add_x10) =>
        this._handleDeviceAdd(address!, multiple, add_x10),
    });
  }

  private async _handleDeviceAdd(address: string, multiple: boolean, add_x10: boolean) {
    if (add_x10) {
      showDeviceAddX10Dialog(this, {
        hass: this.hass,
        insteon: this.insteon,
        title: this.insteon.localize("device.add_x10.caption"),
        callback: async () => this._handleX10DeviceAdd(),
      });
      return;
    }
    showInsteonAddingDeviceDialog(this, {
      hass: this.hass,
      insteon: this.insteon,
      multiple: multiple,
      address: address,
      title: this.insteon.localize("devices.adding_device"),
    });
  }

  private async _handleX10DeviceAdd() {
    showAlertDialog(this, {
      title: this.insteon.localize("device.add_x10.caption"),
      text: this.insteon.localize("device.add_x10.success"),
    });
  }

  private async _handleRowClicked(ev: HASSDomEvent<RowClickedEvent>): Promise<void> {
    // console.info("Row clicked received");
    const id = ev.detail.id;
    navigate("/insteon/device/overview/" + id);
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "insteon-devices-panel": InsteonDevicesPanel;
  }
}
