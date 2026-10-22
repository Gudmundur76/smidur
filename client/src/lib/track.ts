/** Product-funnel events for the privacy-friendly Manus/Umami analytics script. No prompts, emails or ids are ever sent. */
type UmamiWindow = Window & { umami?: { track?: (name: string, data?: Record<string, string | number>) => void } };
export function track(name: string, data?: Record<string, string | number>) {
  try { (window as UmamiWindow).umami?.track?.(name, data); } catch { /* analytics must never break the app */ }
}
