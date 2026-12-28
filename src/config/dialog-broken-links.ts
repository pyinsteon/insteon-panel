import type { CSSResultGroup, TemplateResult } from "lit";
import { css, html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators";
import { fireEvent } from "@ha/common/dom/fire_event";
import "@ha/components/ha-alert";
import "@ha/components/ha-button";
import "@ha/components/ha-dialog";
import "@ha/components/ha-spinner";
import type { HassDialog } from "@ha/dialogs/make-dialog-manager";
import { haStyleDialog } from "@ha/resources/styles";
import type { HomeAssistant } from "@ha/types";
import type { DeviceChanges, DeviceResult, SkipReason } from "./broken-link-batch";
import { changeDevice, checkDevice, isModemAccess, planChanges } from "./broken-link-batch";
import type { BrokenLinksDialogParams } from "./show-dialog-broken-links";

interface SkippedDevice {
  device: DeviceChanges;
  reason: SkipReason;
}

@customElement("dialog-broken-links")
export class DialogBrokenLinks extends LitElement implements HassDialog<BrokenLinksDialogParams> {
  @property({ attribute: false }) public hass!: HomeAssistant;

  @state() private _params?: BrokenLinksDialogParams;

  @state() private _phase: "checking" | "confirm" | "running" | "done" = "checking";

  @state() private _devices: DeviceChanges[] = [];

  @state() private _skipped: SkippedDevice[] = [];

  @state() private _results: DeviceResult[] = [];

  @state() private _stopped = false;

  public async showDialog(params: BrokenLinksDialogParams): Promise<void> {
    if (this._phase === "running") {
      return;
    }
    this._params = params;
    this._phase = "checking";
    this._devices = [];
    this._skipped = [];
    this._results = [];
    this._stopped = false;
    const kept = params.links.filter(
      (link) => params.action === "delete" && isModemAccess(this.hass, link),
    );
    const planned = planChanges(
      params.links.filter((link) => !kept.includes(link)),
      params.action,
    );
    const reasons = await Promise.all(planned.map((device) => checkDevice(this.hass, device)));
    if (this._params !== params) {
      return;
    }
    this._devices = planned.filter((_device, index) => !reasons[index]);
    this._skipped = [
      ...planned.flatMap((device, index) => {
        const reason = reasons[index];
        return reason ? [{ device, reason }] : [];
      }),
      ...planChanges(kept, params.action).map(
        (device): SkippedDevice => ({ device, reason: "modem_link" }),
      ),
    ];
    this._phase = "confirm";
  }

  public closeDialog(): boolean {
    if (this._phase === "running") {
      return false;
    }
    if (this._params) {
      this._params = undefined;
      fireEvent(this, "dialog-closed", { dialog: this.localName });
    }
    return true;
  }

  public disconnectedCallback(): void {
    super.disconnectedCallback();
    // Nobody can see or stop the run any more, so don't start another device.
    this._stopped = true;
  }

  private async _run() {
    if (this._phase !== "confirm") {
      return;
    }
    const { finished } = this._params!;
    this._phase = "running";
    for (const device of this._devices) {
      if (this._stopped) {
        break;
      }
      // eslint-disable-next-line no-await-in-loop
      const result = await changeDevice(this.hass, device);
      this._results = [...this._results, result];
      if (result.outcome === "still_loading") {
        break;
      }
    }
    this._phase = "done";
    finished();
    if (!this.isConnected) {
      this.closeDialog();
    }
  }

  private _stop() {
    this._stopped = true;
  }

  private _localize(key: string, replace?: Record<string, unknown>): string {
    return this._params!.insteon.localize("utils.broken_links.batch." + key, replace);
  }

  private _linkCount(devices: DeviceChanges[]): number {
    return devices.reduce((sum, device) => sum + device.records.length, 0);
  }

  protected render(): TemplateResult | typeof nothing {
    if (!this._params) {
      return nothing;
    }
    const running = this._phase === "running";
    return html`
      <ha-dialog
        open
        .scrimClickAction=${running ? "" : "close"}
        .escapeKeyAction=${running ? "" : "close"}
        @closed=${this.closeDialog}
        .heading=${this._heading()}
      >
        ${this._content()} ${this._buttons()}
      </ha-dialog>
    `;
  }

  private _heading(): string {
    if (this._phase === "done") {
      return this._localize("results");
    }
    return this._localize(this._params!.action + ".action");
  }

  private _content(): TemplateResult {
    if (this._phase === "checking") {
      return html`<div class="progress" role="status">
        <ha-spinner></ha-spinner>
        <span>${this._localize("checking")}</span>
      </div>`;
    }
    if (this._phase === "confirm") {
      return this._confirmation();
    }
    const current = Math.min(this._results.length, this._devices.length - 1);
    return html`
      ${this._phase === "running"
        ? html`<div class="progress" role="status">
            <ha-spinner></ha-spinner>
            <span>
              ${this._localize("progress", {
                name: this._devices[current].name,
                current: current + 1,
                total: this._devices.length,
              })}
            </span>
          </div>`
        : nothing}
      ${this._devices.map((device, index) => this._deviceResult(device, this._results[index]))}
      ${this._skipped.map(({ device, reason }) => this._deviceResult(device, { outcome: reason }))}
    `;
  }

  private _confirmation(): TemplateResult {
    const { action } = this._params!;
    return html`
      ${this._devices.length
        ? html`<p>
              ${this._localize(action + ".confirm", {
                links: this._linkCount(this._devices),
                devices: this._devices.length,
              })}
            </p>
            <ul>
              ${this._devices.map(
                (device) =>
                  html`<li>
                    ${device.name}: ${this._localize("links", { count: device.records.length })}
                  </li>`,
              )}
            </ul>
            <p class="secondary">${this._localize(action + ".detail")}</p>`
        : html`<p>${this._localize("nothing")}</p>`}
      ${this._skipped.length
        ? html`<p>${this._localize("skipped")}</p>
            ${this._skipped.map(({ device, reason }) =>
              this._deviceResult(device, { outcome: reason }),
            )}`
        : nothing}
    `;
  }

  private _deviceResult(device: DeviceChanges, result?: DeviceResult): TemplateResult {
    if (!result) {
      const waiting = this._phase === "running" && !this._stopped;
      const isCurrent = this._phase === "running" && device === this._devices[this._results.length];
      return isCurrent
        ? html``
        : html`<ha-alert alert-type="info" .title=${device.name}>
            ${this._localize(waiting ? "waiting" : "result.not_started")}
          </ha-alert>`;
    }
    if (result.outcome === "written") {
      return html`<ha-alert alert-type="success" .title=${device.name}>
        ${this._localize("result." + this._params!.action, { count: result.written })}
      </ha-alert>`;
    }
    const failed = result.outcome === "failed" || result.outcome === "failed_pending";
    return html`<ha-alert alert-type=${failed ? "error" : "warning"} .title=${device.name}>
      ${this._localize("result." + result.outcome, {
        written: failed ? result.written : 0,
        total: device.records.length,
      })}
    </ha-alert>`;
  }

  private _buttons(): TemplateResult {
    if (this._phase === "running") {
      return html`<ha-button
        slot="primaryAction"
        appearance="plain"
        .disabled=${this._stopped}
        @click=${this._stop}
      >
        ${this._localize(this._stopped ? "stopping" : "stop")}
      </ha-button>`;
    }
    const canRun = this._phase === "confirm" && this._devices.length > 0;
    const { action, insteon } = this._params!;
    return html`
      <ha-button slot="secondaryAction" appearance="plain" @click=${this.closeDialog}>
        ${insteon.localize(this._phase === "done" ? "common.close" : "common.cancel")}
      </ha-button>
      ${canRun
        ? html`<ha-button
            slot="primaryAction"
            variant=${action === "delete" ? "danger" : "brand"}
            @click=${this._run}
          >
            ${this._localize(action + ".submit")}
          </ha-button>`
        : nothing}
    `;
  }

  static get styles(): CSSResultGroup[] {
    return [
      haStyleDialog,
      css`
        .progress {
          display: flex;
          align-items: center;
          gap: 16px;
          margin-bottom: 16px;
        }

        ha-alert {
          display: block;
          margin-bottom: 8px;
        }

        p {
          margin: 0 0 8px;
        }

        ul {
          margin: 0 0 8px;
          padding-inline-start: 24px;
        }

        .secondary {
          color: var(--secondary-text-color);
        }
      `,
    ];
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "dialog-broken-links": DialogBrokenLinks;
  }
}
