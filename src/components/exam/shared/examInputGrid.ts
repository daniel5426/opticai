/** Shares of the free width by what a field has to show, next to 1 for an ordinary number. */
const FIELD_WEIGHTS: Record<string, number> = {
  cyl: 1.15, // two digits and a sign: "-10.25"
  ad: 1.05,
};

/** As wide as the longest value, "6/7.5+2" with the +/- buttons. A wide card gives the rest to the other fields. */
export const VA_TRACK = "minmax(3.75rem, 5.25rem)";

/** Keep headers and eye rows aligned while sizing each field to its content. */
export function getExamInputGridTemplate(
  columns: readonly { key: string; suffix?: string }[],
  hideEyeLabels: boolean,
): string {
  const tracks = columns.map(({ key, suffix }) => {
    // Fits "Scissors" beside the list arrow.
    if (key === "reflex") return "minmax(5rem, 1fr)";
    // At most three digits, which must stay readable when a crowded card has no free width.
    if (key === "ax") return "minmax(2.5rem, 0.8fr)";
    if (key === "va") return VA_TRACK;
    // Free text: a lens type or model name.
    if (key === "type") return "minmax(3.5rem, 1.8fr)";
    if (key === "model") return "minmax(3.5rem, 3fr)";
    if (suffix) return "minmax(3.5rem, 1.2fr)";
    return `${FIELD_WEIGHTS[key] ?? 1}fr`;
  });
  return [...(hideEyeLabels ? [] : ["20px"]), ...tracks].join(" ");
}
