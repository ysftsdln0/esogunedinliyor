/** Gönderimi engelleyen ve nedenini söyleyen uyarının odaklanabilir öğesi. */
export interface BlockedSubmitNotice {
  focus: (options?: FocusOptions) => void;
  scrollIntoView?: (options?: ScrollIntoViewOptions) => void;
}

/**
 * `aria-disabled` gönder düğmesinin bekçisi. Düğme odaklanabilir kalır (nedeni
 * `aria-describedby` ile okunur); gönderim engelliyse ne düğmeye basmak ne de formda
 * Enter göndermez: olay durdurulur ve odak nedeni yazan uyarıya (`tabIndex={-1}`)
 * taşınır. Engel yoksa olay olduğu gibi `onSubmit`'e geçer. Asıl emniyet ağı yine
 * `validateUploadForm`'dur.
 */
export function guardBlockedSubmit<E extends { preventDefault: () => void }>(
  event: E,
  blocked: boolean,
  notice: BlockedSubmitNotice | null,
  onSubmit: (event: E) => void,
): void {
  if (!blocked) {
    onSubmit(event);
    return;
  }
  event.preventDefault();
  if (notice === null) return;
  notice.scrollIntoView?.({ block: "center", behavior: "smooth" });
  notice.focus({ preventScroll: true });
}
