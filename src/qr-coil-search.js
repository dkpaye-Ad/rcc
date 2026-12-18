export function findQrCoilMatches(scan, lists) {
  const query = String(scan || '').trim().toLocaleUpperCase('fr-FR')
  if (!query) return []

  const matches = new Map()
  lists.forEach(list => {
    const listName = `${list.shipName}${list.lotSuffix ? ` — ${list.lotSuffix}` : ''}`
    ;(list.coils || []).forEach(coil => {
      const id = String(coil?.id || '').trim()
      if (!id || !query.includes(id.toLocaleUpperCase('fr-FR'))) return
      const match = matches.get(id) || { ...coil, id, listNames: [] }
      if (!match.listNames.includes(listName)) match.listNames.push(listName)
      matches.set(id, match)
    })
  })

  return [...matches.values()].sort((left, right) => left.id.localeCompare(right.id))
}
