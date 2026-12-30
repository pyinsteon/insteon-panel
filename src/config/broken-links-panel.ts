import { mdiDatabaseRefreshOutline, mdiDeleteOutline, mdiLinkPlus } from "@mdi/js";
import type { TemplateResult } from "lit";
import { LitElement, html, nothing } from "lit";
import { customElement, property, query, state } from "lit/decorators";
import memoizeOne from "memoize-one";
import type {
  DataTableRowData,
  DataTableColumnContainer,
  SelectionChangedEvent,
} from "@ha/components/data-table/ha-data-table";
import "@ha/layouts/hass-tabs-subpage-data-table";
import type { HaTabsSubpageDataTable } from "@ha/layouts/hass-tabs-subpage-data-table";
import "@ha/components/ha-button";
import "@ha/components/ha-fab";
import "@ha/components/ha-card";
import "@ha/components/ha-button-menu";
import type { HASSDomEvent } from "@ha/common/dom/fire_event";
import type { HomeAssistant } from "@ha/types";
import type { Insteon } from "../data/insteon";
import type { BrokenLink } from "../data/config";
import { fetchBrokenLinks } from "../data/config";
import { navigate } from "@ha/common/navigate";
import { showConfirmationDialog } from "@ha/dialogs/generic/show-dialog-box";
import "@ha/components/ha-icon-button";
import "@ha/components/ha-icon-overflow-menu";
import type { ALDBRecord } from "../data/device";
import {
  writeALDB,
  changeALDBRecord,
  loadALDB,
  resetALDB,
  aldbNewRecordSchema,
  createALDBRecord,
} from "../data/device";
import { showInsteonALDBRecordDialog } from "../device/aldb/show-dialog-insteon-aldb-record";
import type { BrokenLinkAction } from "./broken-link-batch";
import { canRepair, deletedRecord, missingRecord } from "./broken-link-batch";
import { showBrokenLinksDialog } from "./show-dialog-broken-links";

interface BrokenLinkRowData extends DataTableRowData {
  id: string;
  address: string;
  device_name: string;
  mem_addr: number;
  in_use: boolean;
  group: number;
  is_controller: boolean;
  highwater: boolean;
  target: string;
  target_name: string;
  data1: number;
  data2: number;
  data3: number;
  status: BrokenLink["status"];
}

@customElement("broken-links-panel")
export class BrokenLinksPanel extends LitElement {
  @property({ attribute: false }) public hass!: HomeAssistant;

  @property({ type: Object }) public insteon!: Insteon;

  @property({ type: Boolean }) public narrow = false;

  @state() private _broken_links: BrokenLink[] = [];

  @state() private _any_aldb_status_loading: boolean = false;

  @state() private _selected: string[] = [];

  @query("hass-tabs-subpage-data-table", true) private _table!: HaTabsSubpageDataTable;

  private _refreshDevicesTimeoutHandle?: number;

  private _subscribed?: Promise<() => Promise<void>>;

  private _selected_device: string = "";

  public firstUpdated(changedProperties) {
    super.firstUpdated(changedProperties);

    if (!this.hass || !this.insteon) {
      navigate("/insteon");
    }
    this._subscribe();
  }

  private async _getBrokenLinks() {
    await fetchBrokenLinks(this.hass).then((broken_links) => {
      this._broken_links = broken_links;
    });
  }

  private _columns = memoizeOne(() => {
    const columns: DataTableColumnContainer = {
      device_name: {
        title: this.insteon.localize("utils.broken_links.fields.device"),
        sortable: true,
        filterable: true,
        direction: "asc",
      },
      group: {
        title: this.insteon.localize("utils.broken_links.fields.group"),
        sortable: true,
        filterable: true,
        direction: "asc",
      },
      controller: {
        title: this.insteon.localize("aldb.fields.mode"),
        template: (record: BrokenLink) => {
          if (record.is_controller) {
            return html`${this.insteon.localize("aldb.mode.controller")}`;
          }
          return html`${this.insteon.localize("aldb.mode.responder")}`;
        },
        sortable: true,
        filterable: true,
        direction: "asc",
      },
      target_name: {
        title: this.insteon.localize("utils.broken_links.fields.target"),
        sortable: true,
        filterable: true,
        groupable: true,
        direction: "asc",
      },
      status: {
        title: this.insteon.localize("utils.broken_links.fields.status"),
        template: (record: BrokenLink) => {
          return html`${this.insteon.localize("utils.broken_links.status." + record.status)}`;
        },
        sortable: true,
        filterable: true,
        direction: "asc",
      },
      recommendation: {
        title: this.insteon.localize("utils.broken_links.fields.recommendation"),
        template: (record: BrokenLink) => {
          return html`${this.insteon.localize("utils.broken_links.actions." + record.status)}`;
        },
        sortable: true,
        filterable: true,
        direction: "asc",
      },
      actions: {
        title: "",
        type: "overflow-menu",
        template: (record: BrokenLinkRowData) => html`
          <ha-icon-overflow-menu .hass=${this.hass} narrow .items=${this._rowActions(record)}>
          </ha-icon-overflow-menu>
        `,
      },
    };
    return columns;
  });

  private _insteonBrokenLinks = memoizeOne((broken_links: BrokenLink[]) => {
    if (!broken_links || this._any_aldb_status_loading) {
      return [];
    }
    const broken_link_list: BrokenLinkRowData[] = broken_links.map((broken_link) => {
      const linkRowData: BrokenLinkRowData = {
        id: `${broken_link.address}-${broken_link.mem_addr}`,
        // A link that could not be verified must not be created or deleted
        selectable: canRepair(broken_link.status),
        address: broken_link.address,
        device_name: broken_link.device_name,
        mem_addr: broken_link.mem_addr,
        in_use: broken_link.in_use,
        is_controller: broken_link.is_controller,
        highwater: broken_link.highwater,
        group: broken_link.group,
        target: broken_link.target,
        target_name: broken_link.target_name,
        data1: broken_link.data1,
        data2: broken_link.data2,
        data3: broken_link.data3,
        status: broken_link.status,
      };
      return linkRowData;
    });
    return broken_link_list;
  });

  private _rowActions(record: BrokenLinkRowData) {
    const status = record.status;
    if (status === "target_db_not_loaded") {
      return [
        {
          path: mdiDatabaseRefreshOutline,
          label: this.insteon.localize("utils.broken_links.actions.target_db_not_loaded"),
          action: () => this._handleReloadAldb(record),
        },
      ];
    }
    if (canRepair(status)) {
      return [
        {
          path: mdiLinkPlus,
          label: this.insteon.localize("utils.broken_links.actions.create_missing"),
          action: () => this._handleCreateRecord(record),
        },
        {
          path: mdiDeleteOutline,
          label: this.insteon.localize("utils.broken_links.actions.delete_record"),
          action: () => this._handleDeleteRecord(record),
        },
      ];
    }
    return [];
  }

  private async _handleReloadAldb(record: BrokenLinkRowData) {
    showConfirmationDialog(this, {
      title: "Reload All-Link Database",
      text:
        this.insteon.localize("utils.broken_links.load_aldb") +
        record.device_name +
        this.insteon.localize("utils.broken_links.load_aldb_1"),
      confirm: async () => await loadALDB(this.hass, record.target),
    });
  }

  private async _handleDeleteRecord(record: BrokenLinkRowData) {
    await changeALDBRecord(this.hass, record.address, deletedRecord(record));
    showConfirmationDialog(this, {
      title: "Delete record",
      text: this.insteon.localize("utils.broken_links.remove_record") + record.device_name,
      confirm: async () => await writeALDB(this.hass, record.address),
      cancel: async () => await resetALDB(this.hass, record.address),
    });
  }

  private async _handleCreateRecord(record: BrokenLinkRowData) {
    this._selected_device = record.target;
    showInsteonALDBRecordDialog(this, {
      hass: this.hass,
      insteon: this.insteon,
      schema: aldbNewRecordSchema(this.insteon),
      record: missingRecord(record),
      title: this.insteon.localize("aldb.actions.new"),
      require_change: false,
      callback: async (aldb_rec) => this._handleRecordCreate(aldb_rec),
    });
  }

  private async _handleRecordCreate(rec: ALDBRecord) {
    await createALDBRecord(this.hass, this._selected_device, rec);
    await writeALDB(this.hass, this._selected_device);
    this._selected_device = "";
  }

  private _handleSelectionChanged(ev: HASSDomEvent<SelectionChangedEvent>) {
    this._selected = ev.detail.value;
  }

  private _handleSelectedAction(action: BrokenLinkAction) {
    const selected = new Set(this._selected);
    showBrokenLinksDialog(this, {
      insteon: this.insteon,
      action,
      links: this._insteonBrokenLinks(this._broken_links).filter((row) => selected.has(row.id)),
      finished: () => {
        this._table?.clearSelection();
        this._getBrokenLinks();
      },
    });
  }

  private _selectionButton(action: BrokenLinkAction, icon: string): TemplateResult {
    const label = this.insteon.localize(`utils.broken_links.batch.${action}.action`);
    if (this.narrow) {
      return html`<ha-icon-button
        .label=${label}
        .path=${icon}
        @click=${() => this._handleSelectedAction(action)}
      ></ha-icon-button>`;
    }
    return html`<ha-button
      appearance="plain"
      size="small"
      variant=${action === "delete" ? "danger" : "brand"}
      @click=${() => this._handleSelectedAction(action)}
    >
      ${label}
    </ha-button>`;
  }

  protected render(): TemplateResult | void {
    return html`
      <hass-tabs-subpage-data-table
        .hass=${this.hass}
        .data=${this._insteonBrokenLinks(this._broken_links)}
        .columns=${this._columns()}
        .localizeFunc=${this.hass.localize}
        .mainPage=${false}
        .hasFab=${false}
        .tabs=${[
          {
            name: this.insteon.localize("utils.broken_links.caption"),
            path: `/insteon`,
          },
        ]}
        .noDataText=${this._any_aldb_status_loading
          ? this.insteon.localize("utils.aldb_loading_long")
          : undefined}
        backPath="/insteon/utils"
        selectable
        .selected=${this._selected.length}
        @selection-changed=${this._handleSelectionChanged}
      >
        ${this._selected.length
          ? html`<div slot="selection-bar">
              ${this._selectionButton("create", mdiLinkPlus)}
              ${this._selectionButton("delete", mdiDeleteOutline)}
            </div>`
          : nothing}
      </hass-tabs-subpage-data-table>
    `;
  }

  private _handleMessage(message: any): void {
    if (message.type === "status") {
      this._any_aldb_status_loading = message.is_loading;
      if (!this._any_aldb_status_loading) {
        this._getBrokenLinks();
      }
    }
  }

  private _unsubscribe(): void {
    if (this._refreshDevicesTimeoutHandle) {
      clearTimeout(this._refreshDevicesTimeoutHandle);
    }
    if (this._subscribed) {
      this._subscribed.then((unsub) => unsub());
      this._subscribed = undefined;
    }
  }

  private _subscribe(): void {
    if (!this.hass) {
      return;
    }
    this._subscribed = this.hass.connection.subscribeMessage(
      (message) => this._handleMessage(message),
      {
        type: "insteon/aldb/notify_all",
      },
    );
    this._refreshDevicesTimeoutHandle = window.setTimeout(() => this._unsubscribe(), 1200000);
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "broken-links-panel": BrokenLinksPanel;
  }
}
