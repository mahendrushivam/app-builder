// Fixed categorical order — validated for CVD + contrast against this app's
// dark surfaces by the dataviz skill's palette validator. Never cycle or
// reorder these; a chart with more series than slots folds extras into
// "Other" rather than generating a new hue.
export const CATEGORICAL = [
  '#3987e5', // 1 blue
  '#d95926', // 2 orange
  '#199e70', // 3 aqua
  '#c98500', // 4 yellow
  '#d55181', // 5 magenta
  '#008300', // 6 green
  '#9085e9', // 7 violet
  '#e66767', // 8 red
] as const

// Single-hue sequential ramp (blue), for ordinal/magnitude encodings such as
// funnel stages. Lightest step nearest the surface kept >= step 200 so it
// still clears a 2:1 contrast floor on our dark panel surface.
export const SEQUENTIAL_BLUE = ['#9ec5f4', '#5598e7', '#256abf', '#104281'] as const

export const CHART_INK = {
  primary: '#e8e9ec',
  secondary: '#8b92a3',
  grid: '#2a2f3a',
  surface: '#1d212c',
} as const
