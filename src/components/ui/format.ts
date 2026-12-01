/** "1 move", "2 moves", "0 moves". `pluralForm` for irregular words ("1 entry" / "2 entries"). */
export function plural(n: number, singular: string, pluralForm = `${singular}s`): string {
  return `${n} ${n === 1 ? singular : pluralForm}`;
}
