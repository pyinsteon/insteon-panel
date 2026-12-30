import { fireEvent } from "@ha/common/dom/fire_event";
import type { BrokenLink } from "../data/config";
import type { Insteon } from "../data/insteon";
import type { BrokenLinkAction } from "./broken-link-batch";

export interface BrokenLinksDialogParams {
  insteon: Insteon;
  action: BrokenLinkAction;
  links: BrokenLink[];
  finished: () => void;
}

export const loadBrokenLinksDialog = () =>
  import(/* webpackChunkName: "dialog-broken-links" */ "./dialog-broken-links");

export const showBrokenLinksDialog = (
  element: HTMLElement,
  dialogParams: BrokenLinksDialogParams,
): void => {
  fireEvent(element, "show-dialog", {
    dialogTag: "dialog-broken-links",
    dialogImport: loadBrokenLinksDialog,
    dialogParams,
  });
};
