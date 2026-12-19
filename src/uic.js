// Numero de wagon : 11 chiffres + 1 cle de controle (modulo 10, poids 2-1-2-1...)
export const clean = s => String(s ?? '').replace(/\D/g, '')
const LOADABLE_WAGON_PREFIXES = new Set(['466', '467', '478', '477', '487', '486'])
export const LOADABLE_WAGON_ERROR =
  'Wagon non autorisé au chargement : séries acceptées 466x, 467x, 478x, 477x, 487x et 486x.'
export const isLoadableWagonType = raw =>
  LOADABLE_WAGON_PREFIXES.has(clean(raw).slice(0, 3))
export const isLoadableWagon = raw => {
  const digits = clean(raw)
  return digits.length === 12 && isLoadableWagonType(digits.slice(4, 8))
}

export function checkDigit(d11) {
  let s = 0
  for (let i = 0; i < 11; i++) {
    const p = Number(d11[i]) * (i % 2 === 0 ? 2 : 1)
    s += p > 9 ? p - 9 : p
  }
  return (10 - (s % 10)) % 10
}

export function validate(raw) {
  const d = clean(raw)
  if (d.length !== 12) return { ok: false, digits: d, msg: `12 chiffres requis (11 + 1 cle), ${d.length} saisis` }
  const k = checkDigit(d)
  if (k !== Number(d[11])) return { ok: false, digits: d, msg: `Cle invalide : attendue ${k}, saisie ${d[11]}` }
  return { ok: true, digits: d }
}

export const fmt = d => d.length === 12 ? `${d.slice(0, 2)} ${d.slice(2, 4)} ${d.slice(4, 8)} ${d.slice(8, 11)}-${d[11]}` : d
