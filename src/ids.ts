export function nextAvailableId(prefix: string, ids: string[], startAt = 1): string {
  const used = new Set(
    ids
      .filter(id => id.startsWith(prefix))
      .map(id => Number(id.slice(prefix.length)))
      .filter(Number.isSafeInteger)
  );
  let number = startAt;
  while (used.has(number)) number += 1;
  return `${prefix}${String(number).padStart(3, "0")}`;
}
