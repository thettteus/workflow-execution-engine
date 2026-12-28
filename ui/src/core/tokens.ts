const rounded = new Intl.NumberFormat('en', { maximumSignificantDigits: 2 })

/** About how many tokens a text takes: four characters each, which is close for
 *  English and low for other languages and for code. */
export const aboutTokens = (characters: number) =>
  `about ${rounded.format(Math.ceil(characters / 4))} tokens`
