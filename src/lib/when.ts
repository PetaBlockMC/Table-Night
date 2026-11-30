/** A stored UTC time as a short local date. */
export const when = (s: string) =>
  new Date(s.replace(' ', 'T') + 'Z').toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })
