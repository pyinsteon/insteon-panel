import type { CSSResultGroup, TemplateResult } from "lit";
import { css, html, LitElement } from "lit";
import { customElement, property, state } from "lit/decorators";
import { createCloseHeading } from "@ha/components/ha-dialog";
import "@ha/components/ha-button";
import { haStyleDialog } from "@ha/resources/styles";
import type { HomeAssistant } from "@ha/types";
import type { Insteon, InsteonX10Device } from "../data/insteon";
import { X10DeviceSchema } from "../data/config";
import { addX10Device } from "../data/device";
import type { HaFormDataContainer } from "@ha/components/ha-form/types";
import "@ha/components/ha-form/ha-form";
import "@ha/components/ha-alert";
import type { insteonDeviceAddX10DialogParams } from "./show-dialog-device-add-x10";

@customElement("dialog-device-add-x10")
class DialogInsteonDeviceAddX10 extends LitElement {
  @property({ attribute: false }) public hass?: HomeAssistant;

  @property({ attribute: false }) public insteon?: Insteon;

  @property({ type: Boolean }) public isWide?: boolean;

  @property({ type: Boolean }) public narrow?: boolean;

  @state() private _title?: string;

  @state() private _callback?: () => Promise<void>;

  @state() private _error: string | undefined = undefined;

  @state() private _formData?: InsteonX10Device;

  @state() private _opened = false;

  public async showDialog(params: insteonDeviceAddX10DialogParams): Promise<void> {
    this.hass = params.hass;
    this.insteon = params.insteon;
    this._callback = params.callback;
    this._title = params.title;
    this._error = undefined;
    this._opened = true;
  }

  protected render(): TemplateResult {
    if (!this._opened) {
      return html``;
    }
    const schema = X10DeviceSchema(this._formData?.platform);
    return html`
      <ha-dialog
        open
        @closed="${this._close}"
        .heading=${createCloseHeading(this.hass!, this._title!)}
      >
        ${this._error ? html`<ha-alert alert-type="error">${this._error}</ha-alert>` : ""}
        <div class="form">
          <ha-form
            .data=${this._haFormData()}
            .schema=${schema}
            @value-changed=${this._valueChanged}
            .computeLabel=${this._computeLabel(this.insteon?.localize)}
          ></ha-form>
        </div>
        <ha-button @click=${this._dismiss} slot="primaryAction" appearance="plain">
          ${this.insteon!.localize("common.cancel")}
        </ha-button>
        <ha-button @click=${this._submit} slot="primaryAction">
          ${this.insteon!.localize("common.ok")}
        </ha-button>
      </ha-dialog>
    `;
  }

  private _haFormData(): HaFormDataContainer {
    return { ...this._formData } as HaFormDataContainer;
  }

  private _dismiss(): void {
    this._close();
  }

  private _computeLabel(localize) {
    // Returns a callback for ha-form to calculate labels per schema object
    return (schema) => localize("device.add_x10.fields." + schema.name) || schema.name;
  }

  private async _submit(): Promise<void> {
    const x10_device: InsteonX10Device = {
      ...this._formData!,
    };
    if (x10_device.dim_steps === null) {
      x10_device.dim_steps = 0;
    }
    // ha-form returns the unit code as text, but Home Assistant only accepts a number.
    x10_device.unitcode = Number(x10_device.unitcode) as InsteonX10Device["unitcode"];
    try {
      await addX10Device(this.hass!, x10_device);
      this._close();
      await this._callback!();
    } catch (err: any) {
      this._error = this.insteon!.localize(
        err?.code === "duplicate"
          ? "device.add_x10.error.duplicate_device"
          : "device.add_x10.error.not_added",
      );
    }
  }

  private _close(): void {
    this._opened = false;
    this._error = undefined;
    this._formData = undefined;
  }

  private _valueChanged(ev: CustomEvent) {
    this._formData = ev.detail.value;
    if (this._formData?.platform === "light") {
      // The number field also accepts decimals
      this._formData.dim_steps = Math.trunc(this._formData.dim_steps ?? 0);
      if (!this._formData.dim_steps) {
        this._formData.dim_steps = 22;
      }
    } else {
      this._formData!.dim_steps = 0;
    }
    if (this._formData?.dim_steps && [0, 1].includes(this._formData!.dim_steps)) {
      this._formData.dim_steps = 1;
    }
  }

  static get styles(): CSSResultGroup[] {
    return [
      haStyleDialog,
      css`
        table {
          width: 100%;
        }
        ha-combo-box {
          width: 20px;
        }
        .title {
          width: 200px;
        }
      `,
    ];
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "dialog-device-add-x10": DialogInsteonDeviceAddX10;
  }
}
