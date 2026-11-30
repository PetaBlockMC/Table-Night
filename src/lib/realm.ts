import { daysInMonth } from '../../shared/dates'
/** The painted map, in its own pixels. Each month is one stretch of the road. */
export const MAP_W = 1376,
  MAP_H = 768
type P = [number, number]
const ROAD: P[][] = [
  [
    [48, 4],
    [85, 38],
    [140, 55],
    [180, 92],
    [215, 124],
    [270, 130],
    [340, 112],
    [405, 101],
  ],
  [
    [430, 104],
    [520, 140],
    [590, 157],
    [680, 147],
    [790, 152],
    [880, 162],
    [945, 160],
  ],
  [
    [945, 160],
    [1010, 172],
    [1070, 198],
    [1098, 235],
    [1094, 262],
  ],
  [
    [1094, 262],
    [1040, 287],
    [985, 318],
    [935, 355],
  ],
  [
    [935, 355],
    [890, 374],
    [830, 378],
    [760, 360],
    [700, 348],
    [640, 349],
    [580, 362],
  ],
  [
    [580, 362],
    [520, 368],
    [460, 370],
    [410, 385],
    [370, 408],
    [310, 432],
  ],
  [
    [310, 432],
    [255, 458],
    [228, 500],
    [235, 558],
    [265, 595],
    [310, 608],
    [355, 595],
  ],
  [
    [355, 595],
    [400, 563],
    [470, 546],
    [525, 548],
    [590, 554],
  ],
  [
    [590, 554],
    [655, 578],
    [720, 592],
    [775, 602],
  ],
  [
    [775, 602],
    [820, 615],
    [880, 622],
    [930, 613],
    [980, 598],
  ],
  [
    [980, 598],
    [1020, 600],
    [1065, 609],
    [1120, 612],
  ],
  [
    [1120, 612],
    [1160, 622],
    [1205, 650],
    [1240, 690],
  ],
]
/** Where each month's name and mist sit. */
export const PLACES: P[] = [
  [262, 72],
  [722, 92],
  [1135, 130],
  [1000, 290],
  [690, 305],
  [350, 325],
  [318, 530],
  [490, 555],
  [690, 655],
  [885, 500],
  [1085, 520],
  [1215, 650],
]
function along(points: P[], t: number): P {
  const lens = points.slice(1).map((p, i) => Math.hypot(p[0] - points[i]![0], p[1] - points[i]![1]))
  let left = t * lens.reduce((a, b) => a + b, 0)
  for (let i = 0; i < lens.length; i++) {
    const a = points[i]!,
      b = points[i + 1]!
    if (left <= lens[i]! || i === lens.length - 1) {
      const f = Math.min(1, left / lens[i]!)
      return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]
    }
    left -= lens[i]!
  }
  return points[0]!
}
/** The spot on the road for a date. */
export function onRoad(date: string): P {
  const m = Number(date.slice(5, 7)) - 1
  return along(ROAD[m]!, (Number(date.slice(8)) - 0.5) / daysInMonth(Number(date.slice(0, 4)), m))
}
/** The road already walked, as SVG points. */
export function walked(date: string): string {
  const m = Number(date.slice(5, 7)) - 1,
    [x, y] = onRoad(date)
  const f = (Number(date.slice(8)) - 0.5) / daysInMonth(Number(date.slice(0, 4)), m)
  const part = Array.from({ length: 13 }, (_, i) => along(ROAD[m]!, (f * i) / 12))
  return [...ROAD.slice(0, m).flat(), ...part, [x, y]].map((p) => p.map(Math.round).join(',')).join(' ')
}
const art = import.meta.glob<string>('../art/m*.webp', { eager: true, query: '?url', import: 'default' })
/** The oil painting for a month, 0 to 11. */
export const monthArt = (m: number) => art[`../art/m${m + 1}.webp`]!
