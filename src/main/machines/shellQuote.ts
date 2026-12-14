/** POSIX single-quotes each argument (`'` becomes `'\''`) and joins them with spaces. */
export function shellQuote(args: string[]): string {
  return args.map((arg) => `'${arg.replace(/'/g, `'\\''`)}'`).join(' ')
}
