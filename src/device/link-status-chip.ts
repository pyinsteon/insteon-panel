import type { CSSResultGroup, TemplateResult } from "lit";
import { css, html, LitElement } from "lit";
import { customElement, property } from "lit/decorators";

export const linkStatusKind = (status: string): "ok" | "warn" | "bad" => {
  if (status === "loaded") {
    return "ok";
  }
  if (status === "loading" || status === "partial") {
    return "warn";
  }
  return "bad";
};

export const chipStyles = css`
  .chip {
    border-radius: 999px;
    padding: 3px 12px;
    font-size: 13px;
    line-height: 1.4;
    background-color: var(--secondary-background-color);
    color: var(--secondary-text-color);
    border: 1px solid var(--divider-color);
  }

  .chip.ok {
    background-color: var(--ha-color-fill-success-quiet-resting);
    color: var(--ha-color-on-success-normal);
    border-color: var(--ha-color-border-success-normal);
  }

  .chip.warn {
    background-color: var(--ha-color-fill-warning-quiet-resting);
    color: var(--ha-color-on-warning-normal);
    border-color: var(--ha-color-border-warning-normal);
  }

  .chip.bad {
    background-color: var(--ha-color-fill-danger-quiet-resting);
    color: var(--ha-color-on-danger-normal);
    border-color: var(--ha-color-border-danger-normal);
  }
`;

// Data table cells render outside the panel's shadow root, so the chip has to
// bring its own styles.
@customElement("insteon-link-status-chip")
export class InsteonLinkStatusChip extends LitElement {
  @property() public status?: string;

  @property() public label = "";

  protected render(): TemplateResult {
    const kind = this.status && this.status !== "unknown" ? linkStatusKind(this.status) : "";
    return html`<span class="chip ${kind}">${this.label}</span>`;
  }

  static get styles(): CSSResultGroup {
    return [
      chipStyles,
      css`
        :host {
          display: block;
        }

        .chip {
          display: inline-block;
          vertical-align: middle;
          white-space: nowrap;
        }
      `,
    ];
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "insteon-link-status-chip": InsteonLinkStatusChip;
  }
}
