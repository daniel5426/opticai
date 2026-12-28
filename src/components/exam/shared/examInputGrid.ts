/**
 * [smallest width, share of the free width] per field. The smallest width shows the field's longest value whole,
 * beside its arrow, unit or buttons; the share is next to 1 for an ordinary number.
 */
const FIELD_TRACKS: Record<string, [minimum: string, share: number]> = {
  sph: ["4.5rem", 1], // "Balance"
  cyl: ["3.5rem", 1.15], // "-10.25"
  ax: ["2.5rem", 0.8], // "180"
  pris: ["3.25rem", 1], // "10.00"
  pr_h: ["3.25rem", 1],
  pr_v: ["3.25rem", 1],
  base: ["4rem", 1], // "DOWN"
  base_h: ["4rem", 1],
  base_v: ["4rem", 1],
  ad: ["3.25rem", 1.05], // "+3.50"
  reflex: ["5rem", 1], // "Scissors"
  type: ["4rem", 1.8], // free text: a lens type or model name
  model: ["5rem", 3],
};

/** As wide as the longest value, "6/7.5+2" with the +/- buttons. A wide card gives the rest to the other fields. */
export const VA_TRACK = "4.5rem";

/** Keep headers and eye rows aligned while sizing each field to its content. */
export function getExamInputGridTemplate(
  columns: readonly { key: string; suffix?: string }[],
  hideEyeLabels: boolean,
): string {
  const tracks = columns.map(({ key, suffix }) => {
    if (key === "va") return VA_TRACK;
    const [minimum, share] = FIELD_TRACKS[key] ?? (suffix ? ["3.5rem", 1.2] : ["3rem", 1]);
    return `minmax(${minimum}, ${share}fr)`;
  });
  return [...(hideEyeLabels ? [] : ["20px"]), ...tracks].join(" ");
}

/** The exam cards laid out by getExamInputGridTemplate. They are never narrower than their fields. */
export const EXAM_INPUT_GRID_CARDS: ReadonlySet<string> = new Set([
  "old-refraction", "old-refraction-extension", "retinoscop", "retinoscop-dilation", "subjective",
  "final-subjective", "final-prescription", "compact-prescription", "contact-lens-exam",
]);
