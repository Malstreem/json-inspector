/**
 * Share dialog: creates encrypted or self-contained links, and deletes earlier shares.
 */

import { createEncryptedShare, deleteShare, type ShareLifetime } from '../files/api-client';
import { forgetShare, listOwnedShares, rememberShare, type OwnedShare } from '../files/share-history';
import { createEncryptedShareUrl, createShareUrl } from '../files/url-share';

export interface ShareDialogElements {
  dialog: HTMLDialogElement;
  modeUpload: HTMLInputElement;
  modeLink: HTMLInputElement;
  expirySelect: HTMLSelectElement;
  btnCreate: HTMLButtonElement;
  btnCopy: HTMLButtonElement;
  resultRow: HTMLElement;
  resultInput: HTMLInputElement;
  statusEl: HTMLElement;
  ownedSection: HTMLElement;
  ownedList: HTMLElement;
}

export class ShareDialogView {
  private readonly elements: ShareDialogElements;
  private readonly getCurrentJson: () => string;
  private isBusy = false;

  constructor(elements: ShareDialogElements, getCurrentJson: () => string) {
    this.elements = elements;
    this.getCurrentJson = getCurrentJson;

    const { dialog, modeUpload, modeLink, btnCreate, btnCopy } = elements;

    for (const mode of [modeUpload, modeLink]) {
      mode.addEventListener('change', () => this.reset());
    }
    btnCreate.addEventListener('click', () => void this.createLink());
    btnCopy.addEventListener('click', () => void this.copyLink());
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) dialog.close();
    });
  }

  show(): void {
    this.reset();
    this.renderOwnedShares();
    this.elements.dialog.showModal();
  }

  private reset(): void {
    this.elements.resultRow.hidden = true;
    this.elements.resultInput.value = '';
    this.elements.expirySelect.disabled = this.elements.modeLink.checked;
    this.setStatus('', false);
  }

  private setStatus(message: string, isError: boolean): void {
    this.elements.statusEl.textContent = message;
    this.elements.statusEl.classList.toggle('is-error', isError);
  }

  private async createLink(): Promise<void> {
    if (this.isBusy) return;
    this.reset();

    const shouldUpload = this.elements.modeUpload.checked;
    const json = this.getCurrentJson();
    try {
      JSON.parse(json);
    } catch {
      this.setStatus('Fix JSON syntax errors before sharing.', true);
      return;
    }

    this.setBusy(true);
    try {
      const url = shouldUpload ? await this.uploadEncrypted(json) : this.createLinkOnly(json);
      this.elements.resultInput.value = url;
      this.elements.resultRow.hidden = false;
      await this.copyLink();
    } catch (err) {
      // fetch() reports an unreachable server as a TypeError
      const message =
        err instanceof TypeError
          ? 'Could not reach the server. For small documents, keep the data in the link instead.'
          : err instanceof Error
            ? err.message
            : 'Could not create a link.';
      this.setStatus(message, true);
    } finally {
      this.setBusy(false);
    }
  }

  private setBusy(isBusy: boolean): void {
    const { btnCreate, modeUpload, modeLink } = this.elements;
    this.isBusy = isBusy;
    btnCreate.disabled = modeUpload.disabled = modeLink.disabled = isBusy;
    if (isBusy) this.setStatus('Creating link…', false);
  }

  private async uploadEncrypted(json: string): Promise<string> {
    const lifetime = this.elements.expirySelect.value as ShareLifetime;
    const { id, key, deleteToken, expiresAt } = await createEncryptedShare(json, lifetime);
    rememberShare({ id, deleteToken, expiresAt, createdAt: new Date().toISOString() });
    this.renderOwnedShares();
    return createEncryptedShareUrl(id, key);
  }

  private createLinkOnly(json: string): string {
    const { url, isTooLarge } = createShareUrl(json);
    if (isTooLarge) {
      throw new Error('Document is too large to fit in a link (limit 64 KB). Use an encrypted upload.');
    }
    return url;
  }

  private async copyLink(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.elements.resultInput.value);
      this.setStatus('Link copied to clipboard.', false);
    } catch {
      this.elements.resultInput.select();
      this.setStatus('Link created. Copy it from the box above.', false);
    }
  }

  private renderOwnedShares(): void {
    const shares = listOwnedShares();
    this.elements.ownedSection.hidden = shares.length === 0;
    this.elements.ownedList.replaceChildren(...shares.map((share) => this.createOwnedRow(share)));
  }

  private createOwnedRow(share: OwnedShare): HTMLElement {
    const format = (date: string) =>
      new Date(date).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

    const row = document.createElement('li');
    const label = document.createElement('span');
    label.textContent = `${share.id} · created ${format(share.createdAt)} · expires ${format(share.expiresAt)}`;

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'text-btn';
    button.textContent = 'Delete';
    button.setAttribute('aria-label', `Delete share ${share.id}`);
    button.addEventListener('click', () => void this.deleteOwned(share, button));

    row.append(label, button);
    return row;
  }

  private async deleteOwned(share: OwnedShare, button: HTMLButtonElement): Promise<void> {
    button.disabled = true;
    try {
      await deleteShare(share.id, share.deleteToken);
      forgetShare(share.id);
      this.reset();
      this.renderOwnedShares();
      this.setStatus(`Deleted share ${share.id}. Its link no longer works.`, false);
    } catch (err) {
      button.disabled = false;
      const message = err instanceof Error && !(err instanceof TypeError) ? err.message : 'Could not reach the server.';
      this.setStatus(message, true);
    }
  }
}
