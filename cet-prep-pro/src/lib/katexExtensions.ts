import katex from 'katex'

const previousKaTeX = Reflect.get(globalThis, 'katex') as typeof katex | undefined
Reflect.set(globalThis, 'katex', katex)
await import('katex/contrib/mhchem/mhchem.js')

if (previousKaTeX) {
  Reflect.set(globalThis, 'katex', previousKaTeX)
} else {
  Reflect.deleteProperty(globalThis, 'katex')
}
