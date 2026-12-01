export function scrollToVisibleElement(candidateIds: string[]): boolean {
  if (typeof document === 'undefined') return false;
  for (const id of candidateIds) {
    if (!id) continue;
    const el = document.getElementById(id);
    if (!el) continue;
    // Check if element or ancestors are actually visible (not hidden via display:none)
    const rect = el.getBoundingClientRect();
    const isVisible = el.offsetParent !== null || rect.width > 0 || rect.height > 0;
    if (isVisible) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
      return true;
    }
  }
  return false;
}
