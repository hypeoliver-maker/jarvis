// Grid placement of the zones, transcribed from the wireframe.
// lg+: 12 columns x 4 rows, [grid-area: row-start / col-start / row-end / col-end].
//
//   row 1   | 1 (full width: clock, status, mail, and the macro/crash alert ticker)
//   row 2   | 2 (cols 1-4) | 3 (cols 5-8)  | 4 (cols 9-12)
//   row 3   | left column: 6 portfolios + 11 commodities (cols 1-3, rows 3-4) | 5 (cols 4-9) | 7 (cols 10-12)
//   row 4   |                                                                | 8 (4-6) | 9 (7-9) | 10 (10-12)
//
// Below lg the zones stack in numeric order (two columns from md) with fixed heights; on lg+
// the heights come from the grid rows, so the min-heights are reset with lg:min-h-0.
export const AREA = {
  z1: 'md:col-span-2 lg:[grid-area:1/1/2/13]',
  z2: 'min-h-[230px] md:col-span-2 lg:min-h-0 lg:[grid-area:2/1/3/5]',
  z3: 'min-h-[230px] md:col-span-2 lg:min-h-0 lg:[grid-area:2/5/3/9]',
  z4: 'md:col-span-2 lg:min-h-0 lg:[grid-area:2/9/3/13]',
  z5: 'h-[380px] md:col-span-2 lg:h-auto lg:[grid-area:3/4/4/10]',
  // the left column (portfolios + commodities) is one grid cell spanning both lower rows
  z6: 'md:col-span-2 lg:[grid-area:3/1/5/4]',
  z7: 'h-[400px] md:col-span-2 lg:h-auto lg:[grid-area:3/10/4/13]',
  z8: 'min-h-[240px] lg:min-h-0 lg:[grid-area:4/4/5/7]',
  z9: 'min-h-[240px] lg:min-h-0 lg:[grid-area:4/7/5/10]',
  z10: 'h-[440px] md:col-span-2 lg:h-auto lg:min-h-0 lg:[grid-area:4/10/5/13]',
}
