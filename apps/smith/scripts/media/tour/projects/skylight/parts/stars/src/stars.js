export const CONSTELLATIONS = [
  {
    name: "Orion",
    stars: [
      ["Betelgeuse", -0.1, 0.63, 3],
      ["Bellatrix", 0.01, 0.645, 2],
      ["Alnitak", -0.065, 0.535, 2],
      ["Alnilam", -0.045, 0.543, 2],
      ["Mintaka", -0.025, 0.551, 2],
      ["Saiph", -0.08, 0.435, 2],
      ["Rigel", 0.025, 0.45, 3],
    ],
    lines: [
      [0, 1],
      [0, 2],
      [1, 4],
      [2, 3],
      [3, 4],
      [2, 5],
      [4, 6],
      [5, 6],
    ],
  },
  {
    name: "Cassiopeia",
    stars: [
      ["Caph", 0.4, 0.86, 2],
      ["Schedar", 0.45, 0.785, 3],
      ["Navi", 0.51, 0.835, 2],
      ["Ruchbah", 0.565, 0.775, 2],
      ["Segin", 0.62, 0.82, 1],
    ],
    lines: [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 4],
    ],
  },
  {
    name: "Ursa Major",
    stars: [
      ["Dubhe", -1.3, 0.79, 3],
      ["Merak", -1.31, 0.7, 2],
      ["Phecda", -1.2, 0.67, 2],
      ["Megrez", -1.17, 0.74, 1],
      ["Alioth", -1.08, 0.755, 2],
      ["Mizar", -1.0, 0.77, 2],
      ["Alkaid", -0.9, 0.725, 2],
    ],
    lines: [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 0],
      [3, 4],
      [4, 5],
      [5, 6],
    ],
  },
]

export function placeStar([name, x, y, size], turn, width, height) {
  return {
    name,
    size,
    left: width / 2 + (x - turn) * height,
    top: (1 - y) * height,
  }
}

export function brightest(constellation) {
  return constellation.stars.reduce((best, star) =>
    star[3] > best[3] ? star : best
  )[0]
}
