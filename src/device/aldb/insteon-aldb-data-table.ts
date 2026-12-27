import type { TemplateResult } from "lit";
import { css, html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators";
import memoizeOne from "memoize-one";
import "@ha/components/ha-spinner";
import "@ha/components/search-input";
import "@ha/components/data-table/ha-data-table";
import type {
  DataTableColumnContainer,
  DataTableColumnData,
  DataTableRowData,
} from "@ha/components/data-table/ha-data-table";
import type { Insteon, InsteonDevice } from "../../data/insteon";
import type { ALDBRecord } from "../../data/device";
import type { HomeAssistant } from "@ha/types";
import { computeRTLDirection } from "@ha/common/util/compute_rtl";
import { toAddressId } from "../../tools/address-utils";
import type { LinkLevel } from "./link-level";
import { canHaveLevels, linkLevel } from "./link-level";

export interface RecordRowData extends ALDBRecord {
  name: string;
  mode: string;
  // Percent to sort by; left out when the link has no level, so it sorts last
  level?: number;
  level_text?: string;
  ramp_rate_text?: string;
}

// Inline, because the cells are rendered inside the data table, out of reach of our styles
const ELLIPSIS = "overflow: hidden; text-overflow: ellipsis;";

const FAN_PERCENT = { off: 0, low: 25, medium: 75, high: 100 };

@customElement("insteon-aldb-data-table")
export class InsteonALDBDataTable extends LitElement {
  @property({ attribute: false }) public hass!: HomeAssistant;

  @property({ attribute: false }) public insteon!: Insteon;

  @property({ type: Boolean }) public narrow = false;

  @property({ attribute: false }) public device?: InsteonDevice;

  @property({ attribute: false }) public records: ALDBRecord[] = [];

  @property({ type: Boolean }) public isLoading = false;

  @property({ type: Boolean }) public showWait = false;

  @state() private _search = "";

  private _records = memoizeOne(
    (records: ALDBRecord[], device?: InsteonDevice): DataTableRowData[] =>
      (records ?? []).map(
        (record): RecordRowData => ({
          ...record,
          name: record.target_name || record.target,
          mode: this.insteon.localize(
            record.is_controller ? "aldb.mode.controller" : "aldb.mode.responder",
          ),
          ...this._levelData(linkLevel(record, device)),
        }),
      ),
  );

  private _levelData(link?: LinkLevel): Partial<RecordRowData> {
    if (!link) {
      return {};
    }
    if (link.kind === "dimmer") {
      return {
        level: link.percent,
        level_text: `${link.percent}%`,
        ramp_rate_text:
          link.seconds === undefined
            ? undefined
            : this.insteon.localize("scenes.scene.devices.seconds", { seconds: link.seconds }),
      };
    }
    const state = link.kind === "fan" ? link.speed : link.on ? "on" : "off";
    return {
      level: link.kind === "fan" ? FAN_PERCENT[link.speed] : link.on ? 100 : 0,
      level_text: this.insteon.localize("scenes.scene.devices.states." + state),
    };
  }

  private _rampRate(text: string): TemplateResult {
    const label = this.insteon.localize("scenes.scene.devices.ramp_rate");
    return html`
      <div class="secondary" role="img" title=${label} aria-label="${label}: ${text}">${text}</div>
    `;
  }

  private _levelColumn(minWidth: string): DataTableColumnData {
    return {
      title: this.insteon.localize("scenes.scene.devices.on_level"),
      template: (record) => html`
        <div class="primary">${record.level_text ?? nothing}</div>
        ${record.ramp_rate_text ? this._rampRate(record.ramp_rate_text) : nothing}
      `,
      sortable: true,
      minWidth,
    };
  }

  private _columns = memoizeOne(
    (narrow: boolean, levels: boolean): DataTableColumnContainer =>
      narrow
        ? {
            name: {
              title: this.insteon.localize("aldb.fields.target_device"),
              template: (record) => html`
                <div class="primary" style=${ELLIPSIS}>${record.name}</div>
                <div class="secondary" style=${ELLIPSIS}>${this._narrowDetails(record)}</div>
              `,
              sortable: true,
              filterable: true,
              flex: 2,
              minWidth: "36%",
            },
            target: {
              title: this.insteon.localize("aldb.fields.target"),
              filterable: true,
              hidden: true,
            },
            group: {
              title: this.insteon.localize("aldb.fields.group"),
              sortable: true,
              filterable: true,
              minWidth: "18%",
            },
            mode: {
              title: this.insteon.localize("aldb.fields.mode"),
              sortable: true,
              filterable: true,
              minWidth: "26%",
            },
            ...(levels ? { level: this._levelColumn("20%") } : {}),
          }
        : {
            mem_addr: {
              title: this.insteon.localize("aldb.fields.id"),
              template: (record) => {
                if (record.mem_addr < 0) {
                  return html`New`;
                }
                return html`${record.mem_addr}`;
              },
              sortable: true,
              direction: "desc",
              minWidth: "11%",
            },
            in_use: {
              title: this.insteon.localize("aldb.fields.in_use"),
              template: (record) => {
                if (record.in_use) {
                  return html`${this.hass.localize("ui.common.yes")}`;
                }
                return html`${this.hass.localize("ui.common.no")}`;
              },
              sortable: true,
              minWidth: "10%",
            },
            dirty: {
              title: this.insteon.localize("aldb.fields.modified"),
              template: (record) => {
                if (record.dirty) {
                  return html`${this.hass.localize("ui.common.yes")}`;
                }
                return html`${this.hass.localize("ui.common.no")}`;
              },
              sortable: true,
              minWidth: "10%",
            },
            target: {
              title: this.insteon.localize("aldb.fields.target"),
              sortable: true,
              filterable: true,
              minWidth: "15%",
            },
            target_name: {
              title: this.insteon.localize("aldb.fields.target_device"),
              sortable: true,
              filterable: true,
              flex: 2,
              minWidth: "17%",
            },
            group: {
              title: this.insteon.localize("aldb.fields.group"),
              sortable: true,
              filterable: true,
              minWidth: "8%",
            },
            mode: {
              title: this.insteon.localize("aldb.fields.mode"),
              sortable: true,
              filterable: true,
              minWidth: "15%",
            },
            ...(levels ? { level: this._levelColumn("11%") } : {}),
          },
  );

  // The address, plus the two states that the wide table has columns for
  private _narrowDetails(record: DataTableRowData): string {
    return [
      record.name === record.target ? "" : record.target,
      record.in_use ? "" : this.insteon.localize("aldb.not_in_use"),
      record.dirty ? this.insteon.localize("aldb.fields.modified") : "",
    ]
      .filter(Boolean)
      .join(" · ");
  }

  // The table only finds addresses with dots. Add them just for addresses that are
  // in the table, so that a word like "facade" still searches the names.
  private _tableFilter = memoizeOne((search: string, records?: ALDBRecord[]): string => {
    const addresses = new Map((records ?? []).map(({ target }) => [toAddressId(target), target]));
    return search
      .split(" ")
      .map((word) => addresses.get(word.toLowerCase()) ?? word)
      .join(" ");
  });

  private _handleSearch(ev: CustomEvent): void {
    this._search = ev.detail.value;
  }

  private _noDataText(loading: boolean): string {
    // With records at hand, an empty table means that the search found nothing
    if (loading || this.records?.length) {
      return "";
    }
    return this.insteon.localize("aldb.no_data");
  }

  protected render(): TemplateResult {
    if (this.showWait) {
      return html` <ha-spinner active alt="Loading"></ha-spinner> `;
    }
    return html`
      <ha-data-table
        has-fab
        .hass=${this.hass}
        .columns=${this._columns(this.narrow, canHaveLevels(this.device))}
        .data=${this._records(this.records, this.device)}
        .id=${"mem_addr"}
        .dir=${computeRTLDirection(this.hass)}
        .filter=${this._tableFilter(this._search, this.records)}
        .noDataText="${this._noDataText(this.isLoading)}"
      >
        <div slot="header" class="search">
          <search-input
            .hass=${this.hass}
            .filter=${this._search}
            .label=${this.hass.localize("ui.components.data-table.search")}
            @value-changed=${this._handleSearch}
          ></search-input>
        </div>
        <ha-spinner active alt="Loading"></ha-spinner>
      </ha-data-table>
    `;
  }

  static styles = css`
    .search {
      border-bottom: 1px solid var(--divider-color);
    }
    search-input {
      display: block;
      --mdc-text-field-fill-color: var(--sidebar-background-color);
      --mdc-text-field-idle-line-color: transparent;
    }
  `;
}

declare global {
  interface HTMLElementTagNameMap {
    "insteon-aldb-data-table": InsteonALDBDataTable;
  }
}
