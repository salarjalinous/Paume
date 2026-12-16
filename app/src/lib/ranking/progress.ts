/**
 * The line above a head-to-head question. "About" because insertion can stop early, but
 * never "Question 1 of about 1", and never a count already passed ("Question 3 of about 2").
 */
export function questionLine(asked: number, about: number): string {
  const n = asked + 1;
  if (about <= 1 && asked === 0) return 'One quick question';
  if (n > about) return `Question ${n}`;
  return `Question ${n} of about ${about}`;
}
