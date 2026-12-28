import type { CSSResultGroup, TemplateResult } from "lit";
import { css, html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators";
import { fireEvent } from "@ha/common/dom/fire_event";
import "@ha/components/ha-alert";
import "@ha/components/ha-button";
import "@ha/components/ha-dialog-footer";
import "@ha/components/ha-spinner";
import "@ha/components/ha-wa-dialog";
import type { HomeAssistant } from "@ha/types";
import { hasModemLinkGaps, modemLinkGaps } from "../config/modem-links";
import type { AldbNotification, ALDBRecord } from "../data/device";
import { fetchInsteonALDB, fetchInsteonDevice, subscribeAldbLoading } from "../data/device";
import type { Insteon, InsteonDevice } from "../data/insteon";
import { modemAddress } from "./registry-lookup";
import { modemLinkNeeds } from "./reporting-groups";
import type { InsteonWakeDeviceDialogParams } from "./show-dialog-insteon-wake-device";
import { allWritten, wakeKind } from "./wake-device";

type WakeStatus =
  | "starting"
  | "waiting"
  | "working"
  | "done"
  | "incomplete"
  | "background"
  | "error";

// Home Assistant can report the end of one step just before the next one starts
const SETTLE_TIME = 1000;

@customElement("dialog-insteon-wake-device")
class DialogInsteonWakeDevice extends LitElement {
  @property({ attribute: false }) public hass!: HomeAssistant;

  @property({ attribute: false }) public insteon!: Insteon;

  @state() private _params?: InsteonWakeDeviceDialogParams;

  @state() private _open = false;

  @state() private _device?: InsteonDevice;

  @state() private _status: WakeStatus = "starting";

  private _changes: ALDBRecord[] = [];

  private _linksLoaded = false;

  private _sent = false;

  private _started = 0;

  private _finished = 0;

  private _settleTimeout?: number;

  private _unsubscribe?: Promise<() => Promise<void>>;

  public async showDialog(params: InsteonWakeDeviceDialogParams): Promise<void> {
    this._stopFollowing();
    this.hass = params.hass;
    this.insteon = params.insteon;
    this._params = params;
    this._open = true;
    this._device = undefined;
    this._status = "starting";
    this._changes = [];
    this._linksLoaded = false;
    this._sent = false;
    this._started = 0;
    this._finished = 0;
    // Without the modem's address there is no way to tell whether the default links are there
    const followed =
      !params.action.endsWith("_properties") &&
      (params.action !== "add_default_links" || this._modemAddress(params) !== undefined);
    try {
      const device = await fetchInsteonDevice(params.hass, params.deviceId);
      if (this._isCurrent(params)) {
        this._device = device;
        this._linksLoaded = device.aldb_status === "loaded";
      }
      if (followed && this._isCurrent(params)) {
        this._unsubscribe = subscribeAldbLoading(params.hass, device.address, (message) =>
          this._handleMessage(params, message),
        );
        await this._unsubscribe;
        const records = await fetchInsteonALDB(params.hass, device.address);
        if (this._isCurrent(params)) {
          this._changes = records.filter((record) => record.dirty);
        }
      }
      if (this._isCurrent(params)) {
        this._sent = true;
      }
      // Also after closing: the user has already confirmed the action
      await params.start();
    } catch (_err) {
      params.failed?.();
      if (this._isCurrent(params)) {
        this._stopFollowing();
        this._status = "error";
      }
      return;
    }
    if (this._isCurrent(params) && this._status === "starting") {
      this._status = followed ? "waiting" : "background";
    }
  }

  public closeDialog(): boolean {
    this._open = false;
    this._stopFollowing();
    return true;
  }

  // The confirmation before this takes the focus with it when it closes, so autofocus is too early
  private _focusContent(): void {
    this.renderRoot.querySelector<HTMLElement>(".content")?.focus();
  }

  private _dialogClosed(): void {
    this.closeDialog();
    this._params = undefined;
    fireEvent(this, "dialog-closed", { dialog: this.localName });
  }

  private _isCurrent(params: InsteonWakeDeviceDialogParams): boolean {
    return this._open && this._params === params;
  }

  public disconnectedCallback(): void {
    super.disconnectedCallback();
    this._stopFollowing();
  }

  protected render(): TemplateResult | typeof nothing {
    if (!this._params) {
      return nothing;
    }
    const action = this._params.action;
    const localize = this.insteon.localize;
    const pending = !["done", "incomplete", "error"].includes(this._status);
    const wake =
      (pending && this._status !== "working") ||
      (this._status === "incomplete" && action === "load");
    return html`
      <ha-wa-dialog
        .hass=${this.hass}
        .open=${this._open}
        header-title=${this._device
          ? localize("device.wake.title", { name: this._device.name })
          : localize("device.wake.title_loading")}
        @after-show=${this._focusContent}
        @closed=${this._dialogClosed}
      >
        <div class="content" role="group" tabindex="-1" aria-labelledby="content">
          <div id="content" role="status">
            ${this._device && wake
              ? html`<p>${localize("device.wake.how." + wakeKind(this._device))}</p>`
              : nothing}
            <div class="status">${this._renderStatus()}</div>
          </div>
        </div>
        ${pending
          ? html`
              ${action === "write" || action === "write_properties"
                ? html`<p class="secondary">${localize("device.wake.unsaved")}</p>`
                : nothing}
              <p class="secondary">${localize("device.wake.close")}</p>
            `
          : nothing}
        <ha-dialog-footer slot="footer">
          <ha-button slot="primaryAction" @click=${this.closeDialog}>
            ${localize("common.close")}
          </ha-button>
        </ha-dialog-footer>
      </ha-wa-dialog>
    `;
  }

  private _renderStatus(): TemplateResult {
    const localize = this.insteon.localize;
    const action = this._params!.action;
    switch (this._status) {
      case "done":
        return html`<ha-alert alert-type="success"
          >${localize("device.wake.done." + action)}</ha-alert
        >`;
      case "incomplete":
        return html`<ha-alert alert-type="warning"
          >${localize("device.wake.incomplete." + action)}</ha-alert
        >`;
      case "background":
        return html`<ha-alert alert-type="info"
          >${localize("device.wake.background." + action)}</ha-alert
        >`;
      case "error":
        return html`<ha-alert alert-type="error">${localize("device.wake.error")}</ha-alert>`;
      default:
        return html`<div class="progress">
          <ha-spinner size="small"></ha-spinner>
          <span>${localize("device.wake.status." + this._status)}</span>
        </div>`;
    }
  }

  private _handleMessage(params: InsteonWakeDeviceDialogParams, message: AldbNotification): void {
    if (!this._isCurrent(params) || this._status === "done" || message.type === "unsubscribed") {
      return;
    }
    clearTimeout(this._settleTimeout);
    if (message.type === "status_changed") {
      if (message.is_loading) {
        this._finished = 0;
        this._started += this._sent ? 1 : 0;
      } else if (this._started) {
        this._finished += 1;
      } else {
        // An earlier request ended, not this one
        this._updateLinksLoaded(params);
      }
    }
    this._status = "working";
    if (this._finished) {
      this._settleTimeout = window.setTimeout(() => this._checkResult(params), SETTLE_TIME);
    }
  }

  private async _updateLinksLoaded(params: InsteonWakeDeviceDialogParams): Promise<void> {
    const device = await fetchInsteonDevice(params.hass, params.deviceId).catch(() => undefined);
    if (this._isCurrent(params) && device && device.aldb_status !== "loading") {
      this._linksLoaded = device.aldb_status === "loaded";
    }
  }

  private async _checkResult(params: InsteonWakeDeviceDialogParams): Promise<void> {
    const finished = this._finished;
    let done = false;
    try {
      const device = await fetchInsteonDevice(params.hass, params.deviceId);
      const records = await fetchInsteonALDB(params.hass, device.address);
      done = device.aldb_status === "loaded" && this._isDone(params, device, records);
    } catch (_err) {
      // The result is unknown, so don't report success
    }
    if (this._isCurrent(params) && this._finished === finished) {
      // Links that were not loaded are read first, and only then the default links are written
      if (
        !done &&
        params.action === "add_default_links" &&
        !this._linksLoaded &&
        this._started === 1
      ) {
        return;
      }
      this._status = done ? "done" : "incomplete";
      if (done) {
        this._stopFollowing();
      }
    }
  }

  private _modemAddress({ deviceId, hass }: InsteonWakeDeviceDialogParams): string | undefined {
    const devices = hass.devices ?? {};
    return modemAddress(devices, devices[deviceId]);
  }

  private _isDone(
    params: InsteonWakeDeviceDialogParams,
    device: InsteonDevice,
    records: ALDBRecord[],
  ): boolean {
    if (params.action === "write") {
      return allWritten(this._changes, records);
    }
    if (params.action === "add_default_links") {
      const modem = this._modemAddress(params);
      return (
        modem !== undefined &&
        !hasModemLinkGaps(modemLinkGaps(records, modemLinkNeeds(device), modem))
      );
    }
    // After a failed reload the old links are restored, which is reported as a second end
    return this._finished === 1;
  }

  private _stopFollowing(): void {
    clearTimeout(this._settleTimeout);
    this._unsubscribe?.then((unsub) => unsub()).catch(() => undefined);
    this._unsubscribe = undefined;
  }

  static get styles(): CSSResultGroup {
    return css`
      p {
        margin: 0;
      }
      .content:focus {
        outline: none;
      }
      .status {
        margin: 16px 0;
      }
      .progress {
        display: flex;
        align-items: center;
        gap: 16px;
      }
      .secondary {
        color: var(--secondary-text-color);
      }
      .secondary + .secondary {
        margin-top: 8px;
      }
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "dialog-insteon-wake-device": DialogInsteonWakeDevice;
  }
}
