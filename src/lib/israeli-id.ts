/** Israeli ID (teudat zehut) check digit, as older systems added it after 8 typed digits. */

function digitSum(digits: string) {
  let total = 0
  for (let i = 0; i < digits.length; i++) {
    const value = Number(digits[i]) * (i % 2 === 0 ? 1 : 2)
    total += Math.floor(value / 10) + (value % 10)
  }
  return total
}

/** The full 9-digit ID for an ID typed without its check digit (5-8 digits), or null. */
export function completeIsraeliId(value: string | null | undefined): string | null {
  const typed = (value ?? "").trim()
  if (!/^\d{5,8}$/.test(typed)) return null
  const eight = typed.padStart(8, "0")
  return eight + String((10 - (digitSum(eight) % 10)) % 10)
}

/** True for a 9-digit ID whose check digit is wrong. Other values are not judged. */
export function hasInvalidIsraeliIdCheckDigit(value: string | null | undefined): boolean {
  const typed = (value ?? "").trim()
  return /^\d{9}$/.test(typed) && digitSum(typed) % 10 !== 0
}
