/** The height under a sloping awning at depth `z`. */
export const underSlope = (o: { wallY: number; lipY: number; out: number }) => (z: number, drop = 0.03) => o.wallY + ((o.lipY - o.wallY) * z) / o.out - drop
