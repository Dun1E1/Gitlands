/** Last pointer position over the map (for the hover tooltip). */
type L = () => void;
export const pointer = {
  x: 0,
  y: 0,
  inside: false,
  listeners: new Set<L>(),
  set(x: number, y: number, inside: boolean) {
    this.x = x;
    this.y = y;
    this.inside = inside;
    this.listeners.forEach((l) => l());
  },
  on(l: L) {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  },
};
